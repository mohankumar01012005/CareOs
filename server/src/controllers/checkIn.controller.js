const CareCircleMember = require("../models/CareCircleMember");
const CheckIn = require("../models/CheckIn");
const CheckInPlan = require("../models/CheckInPlan");
const { CAREOS_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");
const { claimEdit } = require("../utils/changes.util");
const { istDate } = require("../utils/clock.util");
const { notifyCheckIn } = require("../utils/notify.util");
const { createOnce, timeFromPhone } = require("../utils/phoneEntry.util");

/** "I am OK today": the patient tells the family with one tap. jobs/checkIns.js notices when they did not. */

const DAY = 24 * 60 * 60_000;
const SHOW_DAYS = 7;
/** The same request again this soon is a second tap, not a second request. */
const SAME_AGAIN_MS = 10 * 60_000;
/** Sent much later, because the phone had no internet: kept in the list, but no longer news. */
const NEWS_FOR_MS = 12 * 60 * 60_000;

const show = (entry) => ({ id: String(entry._id), feeling: entry.feeling, at: entry.at, date: entry.date });
const showPlan = (plan) => ({ on: plan?.on ?? false, time: plan?.time ?? "10:00", editVersion: plan?.editVersion ?? 0 });

/** GET /  The last 7 days, newest first. `hasPatient`: somebody can tap the button at all. */
const getCheckIns = async (req, res, next) => {
  try {
    const careCircle = req.careCircle._id;
    const [entries, plan, patient] = await Promise.all([
      CheckIn.find({ careCircle, date: { $gt: istDate(Date.now() - SHOW_DAYS * DAY) } }).sort({ at: -1, _id: -1 }).limit(100).lean(),
      CheckInPlan.findOne({ careCircle }).lean(),
      CareCircleMember.exists({ careCircle, role: CAREOS_ROLES.CARE_RECEIVER, membershipStatus: MEMBERSHIP_STATUS.ACTIVE }),
    ]);
    return res.json({ success: true, data: { today: istDate(), entries: entries.map(show), plan: showPlan(plan), hasPatient: !!patient } });
  } catch (error) {
    return next(error);
  }
};

/** POST /  Body: { id?, feeling, at? }. Only the patient. */
const createCheckIn = async (req, res, next) => {
  try {
    const careCircle = req.careCircle._id;
    const { id, feeling } = req.body;
    const at = timeFromPhone(req.body.at);
    const date = istDate(at);

    const last = await CheckIn.findOne({ careCircle, date }).sort({ at: -1, _id: -1 });
    if (last?.feeling === feeling && (feeling === "OK" || at - last.at < SAME_AGAIN_MS)) {
      res.locals.nothingNew = true;
      return res.json({ success: true, data: { entry: show(last) } });
    }

    const { doc, isNew } = await createOnce(CheckIn, id, { careCircle, feeling, at, date, createdBy: req.userId }, "createdBy");
    if (!isNew) {
      res.locals.nothingNew = true;
      return res.json({ success: true, data: { entry: show(doc) } });
    }
    // The first tap ever turns the morning alert on. Turned off by somebody: stays off.
    const start = () => CheckInPlan.updateOne({ careCircle }, { $setOnInsert: { on: true, since: new Date() } }, { upsert: true });
    await start().catch((error) => (error.code === 11000 ? null : Promise.reject(error)));
    if (Date.now() - at < NEWS_FOR_MS) await notifyCheckIn({ careCircle: req.careCircle, actor: req.user, feeling });
    return res.status(201).json({ success: true, data: { entry: show(doc) } });
  } catch (error) {
    return next(error);
  }
};

/** PUT /plan  Body: { on, time, editVersion? } */
const savePlan = async (req, res, next) => {
  try {
    const careCircle = req.careCircle._id;
    const { on, time, editVersion } = req.body;
    const find = () => CheckInPlan.findOneAndUpdate({ careCircle }, { $setOnInsert: { careCircle } }, { upsert: true, returnDocument: "after" });
    // Two first saves at once can both try to create the record: the second try finds it.
    const plan = await find().catch((error) => (error.code === 11000 ? find() : Promise.reject(error)));
    await claimEdit(plan, editVersion);
    if (on !== plan.on || time !== plan.time) plan.since = new Date();
    plan.set({ on, time });
    await plan.save();
    return res.json({ success: true, data: { plan: showPlan(plan) } });
  } catch (error) {
    return next(error);
  }
};

module.exports = { getCheckIns, createCheckIn, savePlan };
