const RoutineEntry = require("../models/RoutineEntry");
const RoutinePlan = require("../models/RoutinePlan");
const { CARETAKER_ROLES } = require("../constants/roles");
const { claimEdit } = require("../utils/changes.util");
const { createOnce, timeFromPhone } = require("../utils/phoneEntry.util");

/** Meals, water, sleep, toilet and walking: marked with one tap by anybody in the family. */

const { ROUTINE, ONCE_A_DAY } = RoutineEntry;
const { PLAN_TIMES } = RoutinePlan;

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });
const notFound = (res) => refuse(res, 404, "ROUTINE_NOT_FOUND", "This entry was deleted.");
const filterOf = (req) => ({ _id: req.params.entryId, careCircle: req.careCircle._id });
const mayChange = (req, entry) => CARETAKER_ROLES.includes(req.circleMembership.role) || String(entry.createdBy) === String(req.userId);

const show = (entry) => ({
  id: String(entry._id),
  kind: entry.kind,
  what: entry.what,
  how: entry.how,
  at: entry.at,
  date: entry.date,
  by: entry.createdBy ? { id: String(entry.createdBy._id ?? entry.createdBy), name: entry.createdBy.name } : null,
});
const answer = async (res, status, entry) => {
  await entry.populate("createdBy", "name");
  return res.status(status).json({ success: true, data: { entry: show(entry) } });
};

const showPlan = (plan) => ({
  times: Object.fromEntries(PLAN_TIMES.map((key) => [key, plan?.times?.[key] ?? null])),
  waterEvery: plan?.waterEvery ?? 0,
  toiletEvery: plan?.toiletEvery ?? 0,
  waterGoal: plan?.waterGoal ?? 0,
  editVersion: plan?.editVersion ?? 0,
});

/** GET /?date=YYYY-MM-DD  One day, oldest first, with the reminder plan. */
const getDay = async (req, res, next) => {
  try {
    const careCircle = req.careCircle._id;
    const { date } = req.query;
    const [entries, sleepBefore, plan] = await Promise.all([
      RoutineEntry.find({ careCircle, date }).sort({ at: 1, _id: 1 }).populate("createdBy", "name").lean(),
      // Went to sleep yesterday, woke up today
      RoutineEntry.findOne({ careCircle, kind: "SLEEP", date: { $lt: date } }).sort({ date: -1, at: -1 }).populate("createdBy", "name").lean(),
      RoutinePlan.findOne({ careCircle }).lean(),
    ]);
    return res.json({
      success: true,
      data: { date, entries: entries.map(show), sleepBefore: sleepBefore ? show(sleepBefore) : null, plan: showPlan(plan) },
    });
  } catch (error) {
    return next(error);
  }
};

const createEntry = async (req, res, next) => {
  try {
    const { id, kind, what = null, how = null, at, date } = req.body;
    const careCircle = req.careCircle._id;
    if (ONCE_A_DAY.includes(what)) {
      // Two people marked the same lunch: one is enough
      const same = await RoutineEntry.findOne({ careCircle, date, what });
      if (same) {
        res.locals.nothingNew = true;
        return await answer(res, 200, same);
      }
    }
    const { doc, isNew } = await createOnce(
      RoutineEntry,
      id,
      { careCircle, kind, what, how, at: timeFromPhone(at), date, createdBy: req.userId },
      "createdBy"
    );
    if (!isNew) res.locals.nothingNew = true;
    return await answer(res, 201, doc);
  } catch (error) {
    return next(error);
  }
};

/** PATCH /:entryId  Body: { how?, at? } */
const updateEntry = async (req, res, next) => {
  try {
    const entry = await RoutineEntry.findOne(filterOf(req));
    if (!entry) return notFound(res);
    if (!mayChange(req, entry)) return refuse(res, 403, "FORBIDDEN", "Only a caretaker or the person who marked this can change it.");
    const { how, at } = req.body;
    if (how != null && !ROUTINE[entry.kind].how.includes(how)) return refuse(res, 400, "VALIDATION_ERROR", "how does not fit this kind");
    if (how !== undefined) entry.how = how;
    if (at) entry.at = timeFromPhone(at);
    await entry.save();
    return await answer(res, 200, entry);
  } catch (error) {
    return next(error);
  }
};

const deleteEntry = async (req, res, next) => {
  try {
    const entry = await RoutineEntry.findOne(filterOf(req));
    if (!entry) return notFound(res);
    if (!mayChange(req, entry)) return refuse(res, 403, "FORBIDDEN", "Only a caretaker or the person who marked this can delete it.");
    await entry.deleteOne();
    return res.json({ success: true, message: "Entry deleted." });
  } catch (error) {
    return next(error);
  }
};

/** PUT /plan  The whole plan. */
const savePlan = async (req, res, next) => {
  try {
    const careCircle = req.careCircle._id;
    const { times, waterEvery, toiletEvery, waterGoal, editVersion } = req.body;
    const find = () => RoutinePlan.findOneAndUpdate({ careCircle }, { $setOnInsert: { careCircle } }, { upsert: true, returnDocument: "after" });
    // Two first saves at once can both try to create the record: the second try finds it.
    const plan = await find().catch((error) => (error.code === 11000 ? find() : Promise.reject(error)));
    await claimEdit(plan, editVersion);
    plan.set({ times: Object.fromEntries(PLAN_TIMES.map((key) => [key, times[key] ?? null])), waterEvery, toiletEvery, waterGoal });
    await plan.save();
    return res.json({ success: true, data: { plan: showPlan(plan) } });
  } catch (error) {
    return next(error);
  }
};

module.exports = { getDay, createEntry, updateEntry, deleteEntry, savePlan };
