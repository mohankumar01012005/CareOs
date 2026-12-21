const CareCircle = require("../models/CareCircle");
require("../models/CareRecipient"); // used by populate()
const DoctorVisit = require("../models/DoctorVisit");
const Notification = require("../models/Notification");
const { CIRCLE_STATUS } = require("../constants/roles");
const { notifyVisitSoon } = require("../utils/notify.util");

/** Reminds the family of a doctor visit: the evening before, and again in the morning. */

const IST_OFFSET = 330 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const NOON = "12:00";

const runDoctorVisits = async (now = Date.now()) => {
  await Notification.init(); // its unique index prevents repeated reminders
  const indian = (moment) => new Date(moment + IST_OFFSET).toISOString();
  const clock = indian(now).slice(11, 16);
  const when = clock < NOON ? "TODAY" : "TOMORROW";
  const date = indian(when === "TODAY" ? now : now + DAY).slice(0, 10);

  const result = { visits: 0, people: 0 };
  const visits = await DoctorVisit.find({ status: "PLANNED", date }).lean();
  for (const visit of visits) {
    if (when === "TODAY" && visit.time && visit.time <= clock) continue; // already there
    try {
      const careCircle = await CareCircle.findOne({ _id: visit.careCircle, status: CIRCLE_STATUS.ACTIVE }).populate("careRecipient");
      if (!careCircle) continue;
      const people = await notifyVisitSoon({ careCircle, visit, when });
      if (people) result.visits += 1;
      result.people += people;
    } catch (error) {
      console.error("Doctor visit reminder failed:", error.name);
    }
  }
  return result;
};

module.exports = { runDoctorVisits };
