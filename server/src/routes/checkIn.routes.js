const express = require("express");
const checkIn = require("../controllers/checkIn.controller");
const { CAREOS_ROLES } = require("../constants/roles");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership, requireCircleRole } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");
const { checkInRules, planRules } = require("../validators/checkIn.validator");

/** /api/care-circles/:circleId/checkin — every member sees it; only the patient taps. */
const router = express.Router({ mergeParams: true });
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

const { CARE_RECEIVER, MAIN_CARETAKER, SUB_CARETAKER } = CAREOS_ROLES;

router.get("/", checkIn.getCheckIns);
router.post("/", requireCircleRole([CARE_RECEIVER]), checkInRules, validate, checkIn.createCheckIn);
router.put("/plan", requireCircleRole([MAIN_CARETAKER, SUB_CARETAKER, CARE_RECEIVER]), planRules, validate, checkIn.savePlan);

module.exports = router;
