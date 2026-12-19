const express = require("express");
const { body, param } = require("express-validator");
const sos = require("../controllers/sos.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");

const router = express.Router({ mergeParams: true });

const locationRules = [
  body("location.latitude").if(body("location").exists({ values: "null" })).isFloat({ min: -90, max: 90 }),
  body("location.longitude").if(body("location").exists({ values: "null" })).isFloat({ min: -180, max: 180 }),
  body("location.accuracy").optional({ values: "null" }).isFloat({ min: 0 }),
];
const idRule = param("sosId").isMongoId().withMessage("Invalid SOS ID");

// Every member may ask for help, also the patient.
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

router.post("/", locationRules, validate, sos.sendSos);
router.get("/", sos.getOpenSos);
router.get("/:sosId", idRule, validate, sos.getSos);
router.patch("/:sosId/location", idRule, body("location").isObject(), locationRules, validate, sos.updateLocation);
router.post("/:sosId/helping", idRule, validate, sos.helping);
router.post("/:sosId/resolve", idRule, validate, sos.resolveSos);

module.exports = router;
