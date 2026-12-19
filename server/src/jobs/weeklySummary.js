require("../models/CareRecipient"); // used by populate()
const CareCircleMember = require("../models/CareCircleMember");
const CareNote = require("../models/CareNote");
const CareTask = require("../models/CareTask");
const DoseLog = require("../models/DoseLog");
const Medication = require("../models/Medication");
const Notification = require("../models/Notification");
const User = require("../models/User");
const VitalReading = require("../models/VitalReading");
const WeeklyEmail = require("../models/WeeklyEmail");
const { CAREOS_ROLES, CIRCLE_STATUS, DOSE_STATUS, MEDICATION_STATUS, MEMBERSHIP_STATUS, TASK_STATUS } = require("../constants/roles");
const { isEmailConfigured, sendWeeklySummary } = require("../utils/email.util");
const { webUrl } = require("../utils/webUrl.util");
const { offToken } = require("../utils/weeklyEmail.util");

/**
 * Sunday's email to the people who turned it on: how the last 7 days went, for each of their patients.
 * Only numbers. Medicine names, readings and notes stay in the app, because an inbox is easy to read over a shoulder.
 * Started several times on Sunday (see vercel.json): each run sends what the earlier ones did not get to.
 */

const DAY = 24 * 60 * 60 * 1000;
/** India has no daylight saving. */
const IST_OFFSET = 330 * 60 * 1000;
/** The job is stopped after 60 seconds, so no new email is started after this. */
const TIME_LIMIT = 45 * 1000;

const istDate = (moment) => new Date(moment + IST_OFFSET).toISOString().slice(0, 10);

/** The numbers of one patient, or null for a week in which nothing happened. */
const weekOf = async (careCircle, userId, now) => {
  const circle = { careCircle: careCircle._id };
  const since = new Date(now - 7 * DAY);
  const dates = { $gte: istDate(now - 6 * DAY), $lte: istDate(now) };
  const [given, skipped, late, tasks, readings, notNormal, notes, urgent, medicines] = await Promise.all([
    DoseLog.countDocuments({ ...circle, scheduledDate: dates, status: DOSE_STATUS.TAKEN }),
    DoseLog.countDocuments({ ...circle, scheduledDate: dates, status: DOSE_STATUS.SKIPPED }),
    // One alert per medicine time that was still not marked an hour later.
    Notification.countDocuments({ ...circle, user: userId, type: "DOSE_MISSED", createdAt: { $gte: since } }),
    CareTask.countDocuments({ ...circle, status: TASK_STATUS.COMPLETED, completedAt: { $gte: since } }),
    VitalReading.countDocuments({ ...circle, recordedAt: { $gte: since } }),
    VitalReading.countDocuments({ ...circle, recordedAt: { $gte: since }, isAbnormal: true }),
    CareNote.countDocuments({ ...circle, isArchived: false, createdAt: { $gte: since } }),
    CareNote.countDocuments({ ...circle, isArchived: false, createdAt: { $gte: since }, urgency: "URGENT" }),
    Medication.find({ ...circle, status: MEDICATION_STATUS.ACTIVE }).select("stock").lean(),
  ]);
  if (!given && !skipped && !late && !tasks && !readings && !notes) return null;
  const low = medicines.filter(
    ({ stock }) => stock?.tracked && stock.currentQuantity != null && stock.currentQuantity <= (stock.lowStockThreshold ?? 0)
  ).length;
  return { patient: careCircle.careRecipient?.fullName || careCircle.name, given, skipped, late, tasks, readings, notNormal, notes, urgent, low };
};

const runWeeklySummary = async (now = Date.now()) => {
  const result = { emails: 0, people: 0 };
  const base = webUrl();
  if (!isEmailConfigured() || !base) return result;
  await WeeklyEmail.init(); // the unique index prevents repeated emails
  const started = Date.now();
  const week = istDate(now);

  const people = await User.find({ weeklyEmail: true, accountStatus: "active" }).select("name email").sort({ _id: 1 });
  result.people = people.length;
  const done = new Set((await WeeklyEmail.find({ key: { $in: people.map((u) => `${week}|${u._id}`) } }).select("key").lean()).map((r) => r.key));

  for (const user of people) {
    const key = `${week}|${user._id}`;
    if (done.has(key) || !user.toJSON().email) continue;
    if (Date.now() - started > TIME_LIMIT) break;
    if ((await WeeklyEmail.countDocuments({ sentAt: { $gt: new Date(Date.now() - DAY) } })) >= (Number(process.env.WEEKLY_EMAIL_LIMIT) || 200)) {
      console.error("WEEKLY_EMAIL_LIMIT reached: no more weekly emails today.");
      break;
    }
    // Write it down first: two runs at the same time must not both send.
    const record = await WeeklyEmail.create({ key, user: user._id }).catch((error) => {
      if (error.code === 11000) return null;
      throw error;
    });
    if (!record) continue;
    try {
      const memberships = await CareCircleMember.find({
        user: user._id,
        membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
        role: { $nin: [CAREOS_ROLES.CARE_RECEIVER, CAREOS_ROLES.PAID_DOCTOR] },
      }).populate({ path: "careCircle", match: { status: CIRCLE_STATUS.ACTIVE }, populate: { path: "careRecipient", select: "fullName" } });
      const weeks = [];
      for (const { careCircle } of memberships) {
        const numbers = careCircle && (await weekOf(careCircle, user._id, now));
        if (numbers) weeks.push(numbers);
      }
      if (!weeks.length) {
        await WeeklyEmail.deleteOne({ _id: record._id }); // nothing sent, so it does not count for the limit
        continue;
      }
      await sendWeeklySummary({
        to: user.email,
        name: user.name,
        weeks,
        openUrl: base,
        offUrl: `${base}/api/auth/weekly-email/off?u=${user._id}&t=${offToken(user._id)}`,
        logoUrl: `${base}/email-logo.png`,
      });
      result.emails += 1;
    } catch (error) {
      await WeeklyEmail.deleteOne({ _id: record._id }); // the next run tries again
      console.error("Weekly email failed:", error.code || error.name);
    }
  }
  return result;
};

module.exports = { runWeeklySummary };
