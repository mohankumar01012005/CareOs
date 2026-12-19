const CareCircleMember = require("../models/CareCircleMember");
const ReminderSms = require("../models/ReminderSms");
const { CAREOS_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");
const { isReminderSmsConfigured, sendMissedDoseReminder } = require("./sms.util");

/**
 * SMS follow-up for a medicine that is still not marked some time after the app's alert.
 * Only to people who turned it on, and only to a number they proved is theirs: it is about someone's health.
 */

const DAY = 24 * 60 * 60 * 1000;
/** Nobody should get flooded, however many patients and medicine times they have. */
const PER_PERSON_A_DAY = 6;

/** Returns how many texts were sent. Safe to repeat: each person gets one text per `key`. */
const remindBySms = async ({ careCircle, key, time }) => {
  if (!isReminderSmsConfigured()) return 0;
  await ReminderSms.init(); // the unique index prevents repeated texts

  const members = await CareCircleMember.find({
    careCircle: careCircle._id,
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    role: { $nin: [CAREOS_ROLES.CARE_RECEIVER, CAREOS_ROLES.PAID_DOCTOR] },
  }).populate("user", "loginPhone smsReminders accountStatus");
  const people = members.map((m) => m.user).filter((u) => u?.smsReminders && u.loginPhone && u.accountStatus === "active");

  const patient = careCircle.careRecipient?.fullName || careCircle.name;
  let sent = 0;
  for (const user of people) {
    const since = { sentAt: { $gt: new Date(Date.now() - DAY) } };
    if ((await ReminderSms.countDocuments(since)) >= (Number(process.env.SMS_REMINDER_DAILY_LIMIT) || 300)) {
      console.error("SMS_REMINDER_DAILY_LIMIT reached: no more reminder texts today.");
      break;
    }
    if ((await ReminderSms.countDocuments({ ...since, user: user._id })) >= PER_PERSON_A_DAY) continue;

    // Write it down first: two runs at the same time must not both send.
    const record = await ReminderSms.create({ key: `${key}|${user._id}`, user: user._id }).catch((error) => {
      if (error.code === 11000) return null;
      throw error;
    });
    if (!record) continue;
    try {
      await sendMissedDoseReminder({ phone: user.loginPhone, patient, time });
      sent += 1;
    } catch {
      await ReminderSms.deleteOne({ _id: record._id }); // the next run tries again
    }
  }
  return sent;
};

module.exports = { remindBySms };
