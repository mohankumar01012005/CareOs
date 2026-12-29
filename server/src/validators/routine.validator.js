const { body, param, query } = require("express-validator");
const { phoneEntryRules } = require("../utils/phoneEntry.util");
const { ROUTINE } = require("../models/RoutineEntry");
const { PLAN_TIMES } = require("../models/RoutinePlan");
const { WITH_MODES } = require("../utils/withPatient.util");
const { pastDay } = require("./expense.validator");

const entryIdRules = [param("entryId").isMongoId().withMessage("Invalid entry ID format")];
const dayRules = [query("date").matches(/^\d{4}-\d{2}-\d{2}$/).withMessage("date must be YYYY-MM-DD")];

const createEntryRules = [
  ...phoneEntryRules("at"),
  body("kind").isIn(Object.keys(ROUTINE)).withMessage(`kind must be one of: ${Object.keys(ROUTINE).join(", ")}`).bail(),
  body("what").custom((what, { req }) => {
    const allowed = ROUTINE[req.body.kind]?.what ?? [];
    if (allowed.length ? !allowed.includes(what) : what != null) throw new Error("what does not fit this kind");
    return true;
  }),
  body("how").custom((how, { req }) => {
    if (how != null && !ROUTINE[req.body.kind]?.how.includes(how)) throw new Error("how does not fit this kind");
    return true;
  }),
  body("date").custom(pastDay),
];
// Whether `how` fits the saved kind is checked in the controller.
const updateEntryRules = [
  body("how").optional({ nullable: true }).isString().withMessage("how must be text"),
  body("at").optional().isISO8601().withMessage("at must be a valid ISO 8601 date"),
];

const every = (field) => body(field).isInt({ min: 0, max: 12 }).withMessage(`${field} must be hours from 0 to 12`).toInt();
const planRules = [
  body("times").isObject().withMessage("times must be an object"),
  ...PLAN_TIMES.map((key) =>
    body(`times.${key}`).optional({ nullable: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage(`${key} must be HH:MM`)
  ),
  every("waterEvery"),
  every("toiletEvery"),
  body("waterGoal").isInt({ min: 0, max: 30 }).withMessage("waterGoal must be from 0 to 30").toInt(),
  body("editVersion").optional().isInt({ min: 0 }),
];

const withPatientRules = [
  param("memberId").isMongoId().withMessage("Invalid member ID format"),
  body("mode").isIn(WITH_MODES).withMessage(`mode must be one of: ${WITH_MODES.join(", ")}`),
];

module.exports = { withPatientRules, entryIdRules, dayRules, createEntryRules, updateEntryRules, planRules };
