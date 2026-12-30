const CareCircle = require("../models/CareCircle");
require("../models/CareRecipient"); // used by populate()
const CareCircleMember = require("../models/CareCircleMember");
const CheckIn = require("../models/CheckIn");
const CheckInPlan = require("../models/CheckInPlan");
const Notification = require("../models/Notification");
const { CAREOS_ROLES, CIRCLE_STATUS, MEMBERSHIP_STATUS } = require("../constants/roles");
const { istDate } = require("../utils/clock.util");
const { notifyCheckInMissed, remindCheckIn } = require("../utils/notify.util");

/**
 * "I am OK today" was not tapped: reminds the patient one hour before the family's time, and tells the family
 * when that time has passed. Any message of the patient counts, not only "I am OK". Runs every 15 minutes
 * together with the missed doses (see vercel.json).
 */

const HOUR = 60 * 60_000;
const REMIND_BEFORE = HOUR;
/** Older than this (for example after the server was down) is no longer useful. */
const TOO_OLD_AFTER = 4 * HOUR;
const FAMILIES_AT_ONCE = 10;

const runCheckIns = async (now = Date.now()) => {
  const result = { reminders: 0, alerts: 0, people: 0 };
  // The unique index is what prevents repeated alerts, so it must exist before the first one.
  await Notification.init();

  const date = istDate(now);
  const due = (await CheckInPlan.find({ on: true }).lean())
    .map((plan) => ({ ...plan, dueAt: Date.parse(`${date}T${plan.time}:00+05:30`) }))
    .filter(({ dueAt, since }) => now >= dueAt - REMIND_BEFORE && now < dueAt + TOO_OLD_AFTER && since.getTime() <= dueAt);
  if (!due.length) return result;

  const ids = due.map((plan) => plan.careCircle);
  const [heard, patients] = await Promise.all([
    CheckIn.distinct("careCircle", { careCircle: { $in: ids }, date }),
    // Nobody to tap the button any more, for example after they left the group
    CareCircleMember.distinct("careCircle", { careCircle: { $in: ids }, role: CAREOS_ROLES.CARE_RECEIVER, membershipStatus: MEMBERSHIP_STATUS.ACTIVE }),
  ]);
  const has = (list, id) => list.some((other) => other.equals(id));
  const waiting = due.filter(({ careCircle }) => !has(heard, careCircle) && has(patients, careCircle));

  while (waiting.length) {
    await Promise.all(
      waiting.splice(0, FAMILIES_AT_ONCE).map(async ({ careCircle: circleId, time, dueAt }) => {
        try {
          const careCircle = await CareCircle.findOne({ _id: circleId, status: CIRCLE_STATUS.ACTIVE }).populate("careRecipient");
          if (!careCircle) return;
          const event = { careCircle, date, time };
          if (now < dueAt) {
            result.reminders += await remindCheckIn(event);
            return;
          }
          const people = await notifyCheckInMissed(event);
          if (people) result.alerts += 1;
          result.people += people;
        } catch (error) {
          // One family's problem must not stop the others; the next run tries again.
          console.error("Check-in alert failed:", error.name);
        }
      })
    );
  }
  return result;
};

module.exports = { runCheckIns };
