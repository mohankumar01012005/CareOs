const express = require("express");
const { body, param, query } = require("express-validator");
const calls = require("../controllers/call.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");

const router = express.Router({ mergeParams: true });

const startRules = [
  body("with")
    .custom((value) => value === "all" || /^[0-9a-f]{24}$/.test(value))
    .withMessage("Choose everyone (all) or one person"),
  body("video").optional().isBoolean({ strict: true }).withMessage("video must be true or false"),
];
const callRules = [param("callId").isMongoId().withMessage("Invalid call ID"), validate, calls.findCall];

// Everybody in the family group may call, like in the chat.
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

router.post("/", startRules, validate, calls.needsCalls, calls.startCall);
router.get("/", query("before").optional().isMongoId().withMessage("before must be the id of a call"), validate, calls.listCalls);
router.get("/open", calls.listOpen);
router.get("/:callId", callRules, calls.getCall);
router.post("/:callId/answer", callRules, calls.needsCalls, calls.answerCall);
router.post("/:callId/decline", callRules, calls.declineCall);
router.post("/:callId/leave", callRules, calls.leaveCall);
router.post("/:callId/alive", callRules, calls.stillHere);

module.exports = router;
