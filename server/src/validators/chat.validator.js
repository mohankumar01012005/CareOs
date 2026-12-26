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
  body("file").optional().isBoolean({ strict: true }).withMessage("file must be true or false"),
  body("id").if(body("file").equals("true")).exists().withMessage("id is needed to send a file"),
  body("text")
    .if((value, { req }) => req.body.file !== true || value !== undefined)
    .isString()
    .withMessage("Write a message")
    .bail()
    .trim()
    .isLength({ min: 1, max: MAX_CHAT_TEXT })
    .withMessage(`A message has 1 to ${MAX_CHAT_TEXT} characters`),
];

const startUploadRules = [
  ...chatWithRules,
  body("id").exists().withMessage("id is needed"),
  ...phoneEntryRules(),
  body("kind").isIn(["PHOTO", "VIDEO", "DOCUMENT", "VOICE"]).withMessage("kind must be PHOTO, VIDEO, DOCUMENT or VOICE"),
  body("name").isString().bail().trim().isLength({ min: 1, max: 300 }).withMessage("The file needs a name"),
  body("size").isInt({ min: 1 }).withMessage("The file is empty").toInt(),
  body("preview").optional({ nullable: true }).isString().bail().isLength({ max: 200000 }).withMessage("The picture of the video is too big"),
  body("durationSeconds").optional({ nullable: true }).isFloat({ min: 0, max: 36000 }).withMessage("durationSeconds must be a number").toFloat(),
];

const fileLinkRules = [
  ...chatWithRules,
  param("messageId").isMongoId().withMessage("messageId must be the id of a message"),
  query("preview").optional().isIn(["1"]).withMessage("preview must be 1"),
];

const markReadRules = [
  ...chatWithRules,
  body("lastId").isMongoId().withMessage("lastId must be the id of a message"),
];

module.exports = { startUploadRules, fileLinkRules, chatWithRules, listMessagesRules, sendMessageRules, markReadRules };
