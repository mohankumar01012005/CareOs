const { body } = require("express-validator");
const { phoneEntryRules } = require("../utils/phoneEntry.util");
const { FEELINGS } = require("../models/CheckIn");

const checkInRules = [...phoneEntryRules("at"), body("feeling").isIn(FEELINGS).withMessage(`feeling must be one of: ${FEELINGS.join(", ")}`)];

// The alert has to come on the same day, at an hour when somebody can call.
const planRules = [
  body("on").isBoolean({ strict: true }).withMessage("on must be true or false"),
  body("time").matches(/^(0[6-9]|1\d):[0-5]\d$/).withMessage("time must be HH:MM from 06:00 to 19:59"),
  body("editVersion").optional().isInt({ min: 0 }),
];

module.exports = { checkInRules, planRules };
