const { body, param } = require("express-validator");
const { phoneEntryRules } = require("../utils/phoneEntry.util");
const { CARRY_KEYS, VISIT_STATUSES, VISIT_ANSWERS } = require("../models/DoctorVisit");

const MAX_ITEMS = 30;

const visitIdRules = [param("visitId").isMongoId().withMessage("Invalid visit ID format")];

const text = (field, max) =>
  body(field).optional({ nullable: true }).isString().trim().isLength({ max }).withMessage(`${field} can have up to ${max} characters`);

const realDate = (value) => {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(value)) {
    throw new Error("date must be a real day, YYYY-MM-DD");
  }
  return true;
};
const doctorName = () => body("doctorName").isString().trim().isLength({ min: 2, max: 100 }).withMessage("Doctor or hospital name must be 2 to 100 characters");

const shared = [
  text("place", 150),
  text("phone", 20),
  text("reason", 300),
  text("doctorSaid", 2000),
  body("time").optional({ nullable: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage("time must be HH:MM"),
  body("companion").optional({ nullable: true }).isMongoId().withMessage("companion must be a member"),
  body("doctor").optional({ nullable: true }).isMongoId().withMessage("doctor must be a doctor of this family"),
  body("carry").optional().isArray({ max: MAX_ITEMS }).withMessage(`carry can have up to ${MAX_ITEMS} things`),
  body("carry.*").isObject().withMessage("Each thing to carry must be an object"),
  body("carry.*._id").optional().isMongoId(),
  body("carry.*.key").optional({ nullable: true }).isIn(CARRY_KEYS),
  body("carry.*.text").optional({ nullable: true }).isString().trim().isLength({ min: 1, max: 100 }),
  body("carry.*.done").optional().isBoolean().toBoolean(),
  body("carry").optional().custom((list) => {
    if (Array.isArray(list) && list.some((c) => !c?.key && !c?.text)) throw new Error("Each thing to carry needs a key or a text");
    return true;
  }),
  body("questions").optional().isArray({ max: MAX_ITEMS }).withMessage(`There can be up to ${MAX_ITEMS} questions`),
  body("questions.*").isObject().withMessage("Each question must be an object"),
  body("questions.*._id").optional().isMongoId(),
  body("questions.*.text").isString().trim().isLength({ min: 2, max: 300 }).withMessage("A question must be 2 to 300 characters"),
  body("questions.*.done").optional().isBoolean().toBoolean(),
];

const createVisitRules = [
  ...phoneEntryRules(),
  doctorName(),
  body("date").custom(realDate),
  ...shared,
];
const updateVisitRules = [
  doctorName().optional(),
  body("date").optional().custom(realDate),
  ...shared,
  body("status").optional().isIn(VISIT_STATUSES).withMessage(`status must be one of: ${VISIT_STATUSES.join(", ")}`),
  body("editVersion").optional().isInt({ min: 0 }),
];
const tickRules = [param("itemId").isMongoId().withMessage("Invalid item ID format"), body("done").isBoolean({ strict: true }).withMessage("done must be true or false")];
const answerRules = [
  body("answer").isIn(VISIT_ANSWERS).withMessage(`answer must be one of: ${VISIT_ANSWERS.join(", ")}`),
  text("note", 500),
  body("date")
    .if(body("answer").equals("RESCHEDULE"))
    .custom(realDate),
  body("time").optional({ nullable: true }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage("time must be HH:MM"),
  body("editVersion").optional().isInt({ min: 0 }),
];
const questionRules = [...phoneEntryRules(), body("text").isString().trim().isLength({ min: 2, max: 300 }).withMessage("A question must be 2 to 300 characters")];

module.exports = { MAX_ITEMS, visitIdRules, createVisitRules, updateVisitRules, answerRules, tickRules, questionRules };
