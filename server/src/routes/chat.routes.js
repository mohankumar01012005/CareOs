const express = require("express");
const router = express.Router({ mergeParams: true });

const { listChats, listMessages, sendMessage, markRead } = require("../controllers/chat.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");
const { listMessagesRules, sendMessageRules, markReadRules } = require("../validators/chat.validator");

/** /api/care-circles/:circleId/chat — every active member. `:with` is "all" or the user id of one person. */
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

router.get("/", listChats);
router.get("/:with/messages", listMessagesRules, validate, listMessages);
router.post("/:with/messages", sendMessageRules, validate, sendMessage);
router.post("/:with/read", markReadRules, validate, markRead);

module.exports = router;
