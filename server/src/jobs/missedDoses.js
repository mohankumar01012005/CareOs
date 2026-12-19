const CareCircle = require("../models/CareCircle");
require("../models/CareRecipient"); // used by populate()
const DoseLog = require("../models/DoseLog");
const Medication = require("../models/Medication");
const Notification = require("../models/Notification");
const { CIRCLE_STATUS, MEDICATION_STATUS } = require("../constants/roles");
const { notifyDoseMissed } = require("../utils/notify.util");
const { remindBySms } = require("../utils/reminderSms.util");

/**
 * Finds medicines that nobody marked as given or skipped, and tells the family once per medicine time.
 * Still not marked half an hour later: an SMS to the people who turned that on.
 * Runs every 15 minutes (see vercel.json).
 */

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** Families often mark a dose a bit late. */
const LATE_AFTER = 60 * MINUTE;
/** The app's alert comes first. A text costs money and is only for what it did not solve. */
const SMS_AFTER = 90 * MINUTE;
/** Older than this (for example after the server was down) is no longer useful. */
const TOO_OLD_AFTER = 4 * 60 * MINUTE;
/** A family that stopped marking doses would otherwise get a false alert at every medicine time. */
const USES_MARKING_DAYS = 7;
/** Medicine times are Indian times. India has no daylight saving. */
const IST_OFFSET = 330 * MINUTE;
/** Same times as the schedule screen, for a medicine without an exact time. */
const SLOT_TIMES = { morning: "08:00", afternoon: "14:00", evening: "18:00", night: "20:30" };
/** Not taken every day, and we do not store which days, so "missed" cannot be known. */
const NOT_DAILY = ["every_other_day", "weekly", "as_needed"];
const FAMILIES_AT_ONCE = 10;

const istDate = (moment) => new Date(new Date(moment).getTime() + IST_OFFSET).toISOString().slice(0, 10);

/** Every dose of this medicine that is late now. */
const lateDoses = (medication, now) => {
  const late = [];
  // Yesterday too: a late evening dose becomes late after midnight.
  for (const date of [istDate(now - DAY), istDate(now)]) {
    if (medication.startDate && date < istDate(medication.startDate)) continue;
    if (medication.endDate && date > istDate(medication.endDate)) continue;

    for (const { slot, time: exactTime } of medication.schedule || []) {
      const match = /^(\d{1,2}):(\d{2})/.exec(exactTime || SLOT_TIMES[slot] || "");
      if (slot === "as_needed" || !match) continue;
      const time = `${match[1].padStart(2, "0")}:${match[2]}`;
      const dueAt = Date.parse(`${date}T${time}:00+05:30`);
      const lateBy = now - dueAt;
      if (!(lateBy >= LATE_AFTER && lateBy < TOO_OLD_AFTER)) continue;
      // Added today after this time had already passed.
      if (medication.createdAt && medication.createdAt.getTime() > dueAt) continue;
      late.push({ medication, date, slot, time, lateBy });
    }
  }
  return late;
};

/** "Amlodipine 5mg" — without repeating the dose when the name already has it ("Metformin 500mg"). */
const medicineLabel = ({ name, dosage }) => {
  const dose = (dosage || "").trim();
  return dose && !name.toLowerCase().includes(dose.toLowerCase()) ? `${name} ${dose}` : name;
};

const runMissedDoses = async (now = Date.now()) => {
  // The unique index is what prevents repeated alerts, so it must exist before the first one.
  await Notification.init();

  const markingCircles = await DoseLog.distinct("careCircle", {
    createdAt: { $gte: new Date(now - USES_MARKING_DAYS * DAY) },
  });
  const medications = await Medication.find({
    careCircle: { $in: markingCircles },
    status: MEDICATION_STATUS.ACTIVE,
    frequency: { $nin: NOT_DAILY },
  })
    .select("careCircle name dosage schedule startDate endDate createdAt")
    .lean();

  const late = medications.flatMap((medication) => lateDoses(medication, now));
  if (!late.length) return { alerts: 0, people: 0, texts: 0 };

  const logs = await DoseLog.find({
    medication: { $in: late.map((d) => d.medication._id) },
    scheduledDate: { $in: [...new Set(late.map((d) => d.date))] },
  })
    .select("medication scheduledDate slot")
    .lean();
  const marked = new Set(logs.map((l) => `${l.medication}|${l.scheduledDate}|${l.slot}`));

  // One alert for all medicines of the same patient and time.
  const groups = new Map();
  for (const { medication, date, slot, time, lateBy } of late) {
    if (marked.has(`${medication._id}|${date}|${slot}`)) continue;
    const key = `dose|${medication.careCircle}|${date}|${time}`;
    const group = groups.get(key) || { key, circleId: medication.careCircle, time, lateBy, medicines: [] };
    group.medicines.push(medicineLabel(medication));
    groups.set(key, group);
  }

  const result = { alerts: 0, people: 0, texts: 0 };
  const waiting = [...groups.values()];
  while (waiting.length) {
    await Promise.all(
      waiting.splice(0, FAMILIES_AT_ONCE).map(async ({ circleId, lateBy, ...group }) => {
        try {
          const careCircle = await CareCircle.findOne({ _id: circleId, status: CIRCLE_STATUS.ACTIVE }).populate("careRecipient");
          if (!careCircle) return;
          const people = await notifyDoseMissed({ careCircle, ...group });
          if (people) result.alerts += 1;
          result.people += people;
          if (lateBy >= SMS_AFTER) result.texts += await remindBySms({ careCircle, key: group.key, time: group.time });
        } catch (error) {
          // One family's problem must not stop the others; the next run tries again.
          console.error("Missed dose alert failed:", error.name);
        }
      })
    );
  }
  return result;
};

module.exports = { runMissedDoses };
