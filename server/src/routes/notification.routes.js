const express = require("express");
const router = express.Router();

const controller = require("../controllers/notification.controller");
const { markReceived } = require("../controllers/chat.controller");
const { authenticate } = require("../middleware/auth.middleware");
const validate = require("../middleware/validate.middleware");
const {
  markReadRules,
  registerDeviceRules,
  removeDeviceRules,
} = require("../validators/notification.validator");

// Before the login check: the phone calls this by itself while the app is closed.
router.post("/received", markReceived);

router.use(authenticate);

router.get("/", controller.getNotifications);
router.patch("/read", markReadRules, validate, controller.markRead);
router.post("/devices", registerDeviceRules, validate, controller.registerDevice);
router.delete("/devices", removeDeviceRules, validate, controller.removeDevice);

module.exports = router;
