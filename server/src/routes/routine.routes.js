const express = require("express");
const routine = require("../controllers/routine.controller");
const { CAREOS_ROLES } = require("../constants/roles");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership, requireCircleRole } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");
const { entryIdRules, dayRules, createEntryRules, updateEntryRules, planRules, withPatientRules } = require("../validators/routine.validator");

/** /api/care-circles/:circleId/routine — every member sees it; who is with the patient marks. */
const router = express.Router({ mergeParams: true });
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

const PLANNERS = [CAREOS_ROLES.MAIN_CARETAKER, CAREOS_ROLES.SUB_CARETAKER, CAREOS_ROLES.PAID_DOCTOR, CAREOS_ROLES.CARE_RECEIVER];

router.get("/", dayRules, validate, routine.getDay);
router.post("/", createEntryRules, validate, routine.createEntry);
router.put("/plan", requireCircleRole(PLANNERS), planRules, validate, routine.savePlan);
const { CARE_RECEIVER, PAID_DOCTOR, ...OTHERS } = CAREOS_ROLES;
router.post("/ask", requireCircleRole(Object.values(OTHERS)), routine.askWithPatient);
router.put("/with-patient/:memberId", withPatientRules, validate, routine.setWithPatient);
router.patch("/:entryId", entryIdRules, updateEntryRules, validate, routine.updateEntry);
router.delete("/:entryId", entryIdRules, validate, routine.deleteEntry);

module.exports = router;
