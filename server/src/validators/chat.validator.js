const { body, param, query } = require("express-validator");
const { phoneEntryRules } = require("../utils/phoneEntry.util");
const { EVERYONE, MAX_CHAT_TEXT } = require("../models/ChatMessage");

const chatWithRules = [
  param("with")
    .custom((value) => value === EVERYONE || /^[0-9a-f]{24}$/.test(value))
    .withMessage("Choose everyone (all) or one person"),
];

const listMessagesRules = [
  ...chatWithRules,
  query("before").optional().isMongoId().withMessage("before must be the id of a message"),
];

const sendMessageRules = [
  ...chatWithRules,
  ...phoneEntryRules(),
  body("text")
    .isString()
    .withMessage("Write a message")
    .bail()
    .trim()
    .isLength({ min: 1, max: MAX_CHAT_TEXT })
    .withMessage(`A message has 1 to ${MAX_CHAT_TEXT} characters`),
];

const markReadRules = [
  ...chatWithRules,
  body("lastId").isMongoId().withMessage("lastId must be the id of a message"),
];

module.exports = { chatWithRules, listMessagesRules, sendMessageRules, markReadRules };
