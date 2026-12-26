const express = require("express");
const router = express.Router({ mergeParams: true });

const {
  listChats,
  listStarred,
  listMessages,
  findReceivers,
  sendMessage,
  changeMessage,
  deleteMessage,
  messageInfo,
  markRead,
  startUpload,
  getFileLink,
} = require("../controllers/chat.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");
const {
  startUploadRules,
  fileLinkRules,
  listMessagesRules,
  sendMessageRules,
  messageRules,
  changeMessageRules,
  deleteMessageRules,
  markReadRules,
} = require("../validators/chat.validator");

/** /api/care-circles/:circleId/chat — every active member. `:with` is "all" or the user id of one person. */
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

router.get("/", listChats);
router.get("/starred", listStarred);
router.get("/:with/messages", listMessagesRules, validate, listMessages);
router.post("/:with/messages", sendMessageRules, validate, findReceivers, sendMessage);
router.patch("/:with/messages/:messageId", changeMessageRules, validate, changeMessage);
router.delete("/:with/messages/:messageId", deleteMessageRules, validate, deleteMessage);
router.get("/:with/messages/:messageId/info", messageRules, validate, messageInfo);
router.post("/:with/files", startUploadRules, validate, findReceivers, startUpload);
router.get("/:with/files/:messageId", fileLinkRules, validate, getFileLink);
router.post("/:with/read", markReadRules, validate, markRead);

module.exports = router;
