const mongoose = require("mongoose");
const CareCircleMember = require("../models/CareCircleMember");
const CareDocument = require("../models/CareDocument");
const DoctorVisit = require("../models/DoctorVisit");
const { CAREOS_ROLES, CARETAKER_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");
const { claimEdit } = require("../utils/changes.util");
const { createOnce } = require("../utils/phoneEntry.util");
const { MAX_ITEMS } = require("../validators/doctorVisit.validator");

/** Doctor visits: plan (date, what to carry, what to ask), then what the doctor said. */

const { MAIN_CARETAKER, SUB_CARETAKER, FAMILY_MEMBER, PAID_CARETAKER, PAID_DOCTOR } = CAREOS_ROLES;
/** Plan, change or cancel a visit. */
const VISIT_PLANNER_ROLES = [MAIN_CARETAKER, SUB_CARETAKER, FAMILY_MEMBER];
/** Tick things off, add a question, and write down what the doctor said: whoever goes along. */
const VISIT_HELPER_ROLES = [...VISIT_PLANNER_ROLES, PAID_CARETAKER, PAID_DOCTOR];

const FIELDS = ["doctorName", "place", "phone", "date", "time", "reason", "companion", "carry", "questions", "status", "doctorSaid"];
/** What a helper may change after the visit. */
const RESULT_FIELDS = ["status", "doctorSaid"];
const LIST_MAX = 100;

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });
const notFound = (res) => refuse(res, 404, "VISIT_NOT_FOUND", "This visit was deleted.");
const filterOf = (req) => ({ _id: req.params.visitId, careCircle: req.careCircle._id });
const PEOPLE = [
  { path: "companion", select: "name profilePhoto" },
  { path: "createdBy", select: "name" },
  { path: "questions.addedBy", select: "name" },
];
const answer = async (res, status, visit) => {
  await visit.populate(PEOPLE);
  return res.status(status).json({ success: true, data: { visit } });
};

/** The fields that were sent. Empty texts become null. */
const pick = (body, names) => Object.fromEntries(names.filter((f) => body[f] !== undefined).map((f) => [f, body[f] === "" ? null : body[f]]));

const companionOk = async (req) =>
  !req.body.companion ||
  Boolean(await CareCircleMember.exists({ careCircle: req.careCircle._id, user: req.body.companion, membershipStatus: MEMBERSHIP_STATUS.ACTIVE }));
const notMember = (res) => refuse(res, 400, "ASSIGNEE_NOT_MEMBER", "This person is not a member of this family.");

/** Keeps who asked a question; a person cannot put a question in someone else's name. */
const withAuthors = (questions, before, userId) =>
  questions.map(({ _id, text, done }) => ({
    ...(_id && { _id }),
    text,
    done,
    addedBy: before.find((q) => String(q._id) === String(_id))?.addedBy ?? userId,
  }));

const createVisit = async (req, res, next) => {
  try {
    if (!(await companionOk(req))) return notMember(res);
    const fields = { ...pick(req.body, FIELDS), status: "PLANNED", careCircle: req.careCircle._id, createdBy: req.userId };
    fields.questions = withAuthors(fields.questions || [], [], req.userId);
    const { doc } = await createOnce(DoctorVisit, req.body.id, fields, "createdBy");
    return await answer(res, 201, doc);
  } catch (error) {
    return next(error);
  }
};

const listVisits = async (req, res, next) => {
  try {
    const visits = await DoctorVisit.find({ careCircle: req.careCircle._id }).sort({ date: -1, time: -1 }).limit(LIST_MAX).populate(PEOPLE);
    return res.json({ success: true, data: { visits } });
  } catch (error) {
    return next(error);
  }
};

const getVisit = async (req, res, next) => {
  try {
    const visit = await DoctorVisit.findOne(filterOf(req));
    return visit ? await answer(res, 200, visit) : notFound(res);
  } catch (error) {
    return next(error);
  }
};

const updateVisit = async (req, res, next) => {
  try {
    const planner = VISIT_PLANNER_ROLES.includes(req.circleMembership.role);
    const fields = pick(req.body, FIELDS);
    if (!planner && Object.keys(fields).some((f) => !RESULT_FIELDS.includes(f))) {
      return refuse(res, 403, "FORBIDDEN", "Only the family can change the plan of a visit.");
    }
    if (!planner && fields.status === "CANCELLED") return refuse(res, 403, "FORBIDDEN", "Only the family can cancel a visit.");
    if (!(await companionOk(req))) return notMember(res);

    const visit = await DoctorVisit.findOne(filterOf(req));
    if (!visit) return notFound(res);
    if (fields.questions) fields.questions = withAuthors(fields.questions, visit.questions, req.userId);
    visit.set(fields);
    await visit.validate();
    await claimEdit(visit, req.body.editVersion);
    await visit.save();
    return await answer(res, 200, visit);
  } catch (error) {
    return next(error);
  }
};

/** PATCH …/items/:itemId  Body: { done }. Only this one tick changes, so two people can tick at the same time. */
const tickItem = async (req, res, next) => {
  try {
    const { itemId } = req.params;
    for (const list of ["carry", "questions"]) {
      const visit = await DoctorVisit.findOneAndUpdate(
        { ...filterOf(req), [`${list}._id`]: itemId },
        { $set: { [`${list}.$.done`]: req.body.done } },
        { returnDocument: "after" }
      );
      if (visit) return await answer(res, 200, visit);
    }
    return notFound(res);
  } catch (error) {
    return next(error);
  }
};

/** POST …/questions  Body: { text, id? } */
const addQuestion = async (req, res, next) => {
  try {
    const _id = new mongoose.Types.ObjectId(req.body.id || undefined);
    const visit = await DoctorVisit.findOneAndUpdate(
      { ...filterOf(req), "questions._id": { $ne: _id }, [`questions.${MAX_ITEMS - 1}`]: { $exists: false } },
      { $push: { questions: { _id, text: req.body.text, addedBy: req.userId } } },
      { returnDocument: "after" }
    );
    if (visit) return await answer(res, 201, visit);
    const current = await DoctorVisit.findOne(filterOf(req));
    if (!current) return notFound(res);
    if (current.questions.id(_id)) return await answer(res, 200, current); // sent twice
    return refuse(res, 409, "TOO_MANY_QUESTIONS", `There can be up to ${MAX_ITEMS} questions.`);
  } catch (error) {
    return next(error);
  }
};

const deleteVisit = async (req, res, next) => {
  try {
    const visit = await DoctorVisit.findOne(filterOf(req));
    if (!visit) return notFound(res);
    if (!CARETAKER_ROLES.includes(req.circleMembership.role) && String(visit.createdBy) !== String(req.userId)) {
      return refuse(res, 403, "FORBIDDEN", "Only a caretaker or the person who added the visit can delete it.");
    }
    await visit.deleteOne();
    // The papers stay in Documents.
    await CareDocument.updateMany({ visit: visit._id }, { $set: { visit: null } });
    return res.json({ success: true, message: "Visit deleted." });
  } catch (error) {
    return next(error);
  }
};

module.exports = { VISIT_PLANNER_ROLES, VISIT_HELPER_ROLES, createVisit, listVisits, getVisit, updateVisit, tickItem, addQuestion, deleteVisit };
