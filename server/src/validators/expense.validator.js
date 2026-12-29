const { body, param, query } = require("express-validator");
const { phoneEntryRules } = require("../utils/phoneEntry.util");
const { EXPENSE_CATEGORIES, MAX_AMOUNT } = require("../models/Expense");

const MAX_PEOPLE = 30;

const expenseIdRules = [param("expenseId").isMongoId().withMessage("Invalid expense ID format")];
const listRules = [query("month").matches(/^\d{4}-(0[1-9]|1[0-2])$/).withMessage("month must be YYYY-MM")];

/** A real day, not in the future (one day more, for people whose clock is ahead of India). */
const pastDay = (value) => {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(value)) {
    throw new Error("date must be a real day, YYYY-MM-DD");
  }
  if (date.getTime() > Date.now() + 330 * 60 * 1000 + 86400000) throw new Error("date cannot be in the future");
  return true;
};

const amount = () => body("amount").isInt({ min: 1, max: MAX_AMOUNT }).withMessage("amount must be a whole number of paise").toInt();
const category = () => body("category").isIn(EXPENSE_CATEGORIES).withMessage(`category must be one of: ${EXPENSE_CATEGORIES.join(", ")}`);
const paidBy = () => body("paidBy").isMongoId().withMessage("paidBy must be a member");
const split = () =>
  body("splitBetween")
    .isArray({ min: 1, max: MAX_PEOPLE })
    .withMessage("splitBetween needs at least one person")
    .bail()
    .custom((people) => {
      if (!people.every((p) => typeof p === "string" && /^[0-9a-f]{24}$/i.test(p))) throw new Error("splitBetween must be members");
      if (new Set(people.map((p) => p.toLowerCase())).size !== people.length) throw new Error("splitBetween has somebody twice");
      return true;
    });
/** Own parts instead of equal ones. That they add up to the amount is checked in the controller. */
const shares = () =>
  body("shares")
    .optional({ nullable: true })
    .isArray({ min: 1, max: MAX_PEOPLE })
    .withMessage("shares needs at least one person")
    .bail()
    .custom((list) => {
      if (!list.every((s) => /^[0-9a-f]{24}$/i.test(typeof s?.user === "string" ? s.user : "") && Number.isInteger(s.amount) && s.amount > 0)) {
        throw new Error("shares needs a member and a whole number of paise for each part");
      }
      if (new Set(list.map((s) => s.user.toLowerCase())).size !== list.length) throw new Error("shares has somebody twice");
      return true;
    });
const day = () => body("date").custom(pastDay);
const note = () => body("note").optional({ nullable: true }).isString().trim().isLength({ max: 200 }).withMessage("note can have up to 200 characters");

const createExpenseRules = [...phoneEntryRules(), amount(), category(), paidBy(), split().optional(), shares(), day(), note()];
const updateExpenseRules = [
  amount().optional(),
  category().optional(),
  paidBy().optional(),
  split().optional(),
  shares(),
  day().optional(),
  note(),
  body("editVersion").optional().isInt({ min: 0 }),
];
const paymentRules = [
  ...phoneEntryRules(),
  amount(),
  body("from").isMongoId().withMessage("from must be a member"),
  body("to")
    .isMongoId()
    .withMessage("to must be a member")
    .custom((to, { req }) => {
      if (String(to) === String(req.body.from)) throw new Error("from and to must be two people");
      return true;
    }),
  day(),
];

module.exports = { pastDay, expenseIdRules, listRules, createExpenseRules, updateExpenseRules, paymentRules };
