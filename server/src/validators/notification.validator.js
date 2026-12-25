const { body } = require("express-validator");
const { LANGUAGES } = require("../models/PushDevice");

const tokenRule = () =>
  body("token")
    .isString()
    .matches(/^Expo(nent)?PushToken\[[\w-]{1,200}\]$/)
    .withMessage("A valid Expo push token is required");

const markReadRules = [
  body("ids").optional().isArray({ max: 100 }).withMessage("ids must be a list of up to 100 items"),
  body("ids.*").isMongoId().withMessage("Invalid notification id"),
];

const registerDeviceRules = [
  tokenRule(),
  body("language").isIn(LANGUAGES).withMessage(`language must be one of: ${LANGUAGES.join(", ")}`),
];

const removeDeviceRules = [tokenRule()];

module.exports = { markReadRules, registerDeviceRules, removeDeviceRules };
