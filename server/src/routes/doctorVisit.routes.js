const express = require("express");
const visits = require("../controllers/doctorVisit.controller");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership, requireCircleRole } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");
const { visitIdRules, createVisitRules, updateVisitRules, answerRules, tickRules, questionRules } = require("../validators/doctorVisit.validator");

/** /api/care-circles/:circleId/visits — every member can read; see the controller for who may change what. */
const router = express.Router({ mergeParams: true });
router.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);

const planners = requireCircleRole(visits.VISIT_PLANNER_ROLES);
const helpers = requireCircleRole(visits.VISIT_HELPER_ROLES);

router.get("/", visits.listVisits);
router.post("/", planners, createVisitRules, validate, visits.createVisit);
router.get("/:visitId", visitIdRules, validate, visits.getVisit);
router.patch("/:visitId", helpers, visitIdRules, updateVisitRules, validate, visits.updateVisit);
// The visit's own doctor accepts, moves or cancels it (checked in the controller).
router.post("/:visitId/answer", visitIdRules, answerRules, validate, visits.answerVisit);
router.delete("/:visitId", helpers, visitIdRules, validate, visits.deleteVisit);
router.post("/:visitId/questions", helpers, visitIdRules, questionRules, validate, visits.addQuestion);
router.patch("/:visitId/items/:itemId", helpers, visitIdRules, tickRules, validate, visits.tickItem);

module.exports = router;
