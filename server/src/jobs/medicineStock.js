const CareCircle = require("../models/CareCircle");
require("../models/CareRecipient"); // used by populate()
const Medication = require("../models/Medication");
const Notification = require("../models/Notification");
const { CIRCLE_STATUS, MEDICATION_STATUS } = require("../constants/roles");
const { notifyLowStock } = require("../utils/notify.util");

/**
 * Tells the family when a medicine is finishing, and once more when it has finished.
 * One message for all medicines of a patient. Buying more (or correcting the number) starts it again.
 * Runs in the morning and the evening (see vercel.json); at most one message a day.
 */

/** Enough time to reach a shop in the next town. The app uses the same number (lowStockMedicines). */
const LOW_DAYS = 5;
const FAMILIES_AT_ONCE = 10;
const LEVEL = { OK: 0, LOW: 1, OUT: 2 };
const IST_OFFSET = 330 * 60 * 1000;

/** How many are used in a day on average. 0 for medicines taken only when needed. */
const usedPerDay = ({ schedule = [], frequency }) => {
  const each = schedule.filter((s) => s.slot !== "as_needed").reduce((sum, s) => sum + (s.doseQuantity || 1), 0);
  if (frequency === "as_needed") return 0;
  if (frequency === "every_other_day") return each / 2;
  if (frequency === "weekly") return each / 7;
  return each;
};

const stockLevel = (medication) => {
  const left = medication.stock?.currentQuantity ?? 0;
  const perDay = usedPerDay(medication);
  // Not enough for the next dose counts as finished.
  const nextDose = Math.min(...(medication.schedule || []).map((s) => s.doseQuantity || 1), Infinity);
  if (left <= 0 || (perDay > 0 && left < nextDose)) return "OUT";
  if (perDay > 0) return left / perDay <= LOW_DAYS ? "LOW" : "OK";
  return left <= (medication.stock?.lowStockThreshold ?? 0) ? "LOW" : "OK";
};

const runMedicineStock = async (now = Date.now()) => {
  await Notification.init(); // its unique index prevents repeated messages
  const today = new Date(now + IST_OFFSET).toISOString().slice(0, 10);

  const medications = await Medication.find({
    status: MEDICATION_STATUS.ACTIVE,
    "stock.tracked": true,
    $or: [{ endDate: null }, { endDate: { $gte: new Date(now) } }],
  })
    .select("careCircle name dosage schedule frequency stock stockLevel")
    .lean();

  const families = new Map();
  for (const medication of medications) {
    const level = stockLevel(medication);
    const before = medication.stockLevel ?? null;
    if (level === before) continue;
    const family = families.get(String(medication.careCircle)) || { circleId: medication.careCircle, tell: [], changed: [] };
    family.changed.push({ id: medication._id, level });
    // "0 left" on a medicine we never saw any of only means nobody entered a number.
    const neverCounted = before === null && medication.stock.currentQuantity <= 0;
    if (!neverCounted && LEVEL[level] > LEVEL[before ?? "OK"]) family.tell.push({ ...medication, level });
    families.set(String(medication.careCircle), family);
  }

  const result = { alerts: 0, people: 0 };
  const waiting = [...families.values()];
  while (waiting.length) {
    await Promise.all(
      waiting.splice(0, FAMILIES_AT_ONCE).map(async ({ circleId, tell, changed }) => {
        try {
          if (tell.length) {
            const careCircle = await CareCircle.findOne({ _id: circleId, status: CIRCLE_STATUS.ACTIVE }).populate("careRecipient");
            if (!careCircle) return;
            const people = await notifyLowStock({ careCircle, key: `stock|${circleId}|${today}`, medicines: tell });
            if (people) result.alerts += 1;
            result.people += people;
          }
          // Only after the message is saved: if that failed, the next run tries again.
          for (const { id, level } of changed) await Medication.updateOne({ _id: id }, { $set: { stockLevel: level } }, { timestamps: false });
        } catch (error) {
          console.error("Medicine stock alert failed:", error.name);
        }
      })
    );
  }
  return result;
};

module.exports = { runMedicineStock, stockLevel, LOW_DAYS };
