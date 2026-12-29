const { body, param, query } = require("express-validator");
const { phoneEntryRules } = require("../utils/phoneEntry.util");
const { EVERYONE, MAX_CHAT_TEXT, REACTIONS, SHARED } = require("../models/ChatMessage");

const isChat = (value) => value === EVERYONE || /^[0-9a-f]{24}$/.test(value);
const chatWithRules = [param("with").custom(isChat).withMessage("Choose everyone (all) or one person")];
const messageRules = [...chatWithRules, param("messageId").isMongoId().withMessage("messageId must be the id of a message")];

const listMessagesRules = [
  ...chatWithRules,
  query("before").optional().isMongoId().withMessage("before must be the id of a message"),
  query("files").optional().isIn(["1"]).withMessage("files must be 1"),
];

const sendMessageRules = [
  ...chatWithRules,
  ...phoneEntryRules(),
  body("file").optional().isBoolean({ strict: true }).withMessage("file must be true or false"),
  body("id").if(body("file").equals("true")).exists().withMessage("id is needed to send a file"),
  body("replyTo").optional().isMongoId().withMessage("replyTo must be the id of a message"),
  body("forward").optional().isObject().withMessage("forward must have from and messageId"),
  body("forward.from").if(body("forward").exists()).custom(isChat).withMessage("forward.from must be a chat"),
  body("forward.messageId").if(body("forward").exists()).isMongoId().withMessage("forward.messageId must be the id of a message"),
  body("share")
    .optional()
    .isObject()
    .withMessage("share must have kind and id")
    .bail()
    .custom((value, { req }) => !req.body.file && !req.body.forward)
    .withMessage("Send share without file and forward"),
  body("share.kind").if(body("share").exists()).isIn(Object.keys(SHARED)).withMessage(`share.kind must be one of ${Object.keys(SHARED).join(", ")}`),
  body("share.id").if(body("share").exists()).isMongoId().withMessage("share.id must be the id of what is shared"),
  body("text")
    .if((value, { req }) => (req.body.file !== true && !req.body.forward) || value !== undefined)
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

const changeMessageRules = [
  ...messageRules,
  body(["starred", "pinned"]).optional().isBoolean({ strict: true }).withMessage("starred and pinned must be true or false"),
  body("reaction").optional().custom((value) => value === null || REACTIONS.includes(value)).withMessage(`reaction must be null or one of ${REACTIONS.join(" ")}`),
  body()
    .custom((value) => ["starred", "pinned", "reaction"].some((key) => value?.[key] !== undefined))
    .withMessage("Send starred, pinned or reaction"),
];

const deleteMessageRules = [...messageRules, query("for").isIn(["me", "everyone"]).withMessage("for must be me or everyone")];

const fileLinkRules = [
  ...messageRules,
  query("preview").optional().isIn(["1"]).withMessage("preview must be 1"),
];

const markReadRules = [
  ...chatWithRules,
  body("lastId").isMongoId().withMessage("lastId must be the id of a message"),
];

/** An answer from a notification. */
const replyRules = [
  ...phoneEntryRules(),
  body("text").isString().withMessage("Write a message").bail().trim().isLength({ min: 1, max: MAX_CHAT_TEXT }).withMessage(`A message has 1 to ${MAX_CHAT_TEXT} characters`),
];

module.exports = {
  replyRules,
  startUploadRules,
  fileLinkRules,
  listMessagesRules,
  sendMessageRules,
  messageRules,
  changeMessageRules,
  deleteMessageRules,
  markReadRules,
};
