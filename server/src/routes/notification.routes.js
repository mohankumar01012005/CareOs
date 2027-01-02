const express = require("express");
const router = express.Router();

const controller = require("../controllers/notification.controller");
const { readSlip, markReceived, replyFromPhone, seenByReply, findReceivers, sendMessage } = require("../controllers/chat.controller");
const { callFromPhone } = require("../controllers/call.controller");
const { verifyCircleMembership } = require("../middleware/circleAuth.middleware");
const { replyRules } = require("../validators/chat.validator");
const { authenticate } = require("../middleware/auth.middleware");
const validate = require("../middleware/validate.middleware");
const {
  markReadRules,
  registerDeviceRules,
  removeDeviceRules,
} = require("../validators/notification.validator");

// Before the login check: the phone calls these by itself while the app is closed. The push brings the permission.
router.post("/received", readSlip, markReceived);
router.post("/reply", readSlip, replyRules, validate, replyFromPhone, verifyCircleMembership, findReceivers, seenByReply, sendMessage);

router.post("/call", callFromPhone);

router.use(authenticate);

router.get("/", controller.getNotifications);
router.patch("/read", markReadRules, validate, controller.markRead);
router.post("/devices", registerDeviceRules, validate, controller.registerDevice);
router.delete("/devices", removeDeviceRules, validate, controller.removeDevice);

module.exports = router;
