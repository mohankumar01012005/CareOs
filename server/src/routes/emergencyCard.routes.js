const express = require("express");
const card = require("../controllers/emergencyCard.controller");
const { CAREOS_ROLES } = require("../constants/roles");
const { authenticate } = require("../middleware/auth.middleware");
const { verifyCircleMembership, requireCircleRole } = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const { circleIdParamValidationRules } = require("../validators/careCircle.validator");

/** /api/care-circles/:circleId/emergency-card — everybody in the family sees it; only the patient makes, renews and turns it off. */
const cardRoutes = express.Router({ mergeParams: true });
cardRoutes.use(authenticate, circleIdParamValidationRules, validate, verifyCircleMembership);
cardRoutes.get("/", card.getCard);
cardRoutes.use(requireCircleRole([CAREOS_ROLES.CARE_RECEIVER]));
cardRoutes.post("/", card.createCard);
cardRoutes.post("/new", card.renewCard);
cardRoutes.delete("/", card.deleteCard);

/** /api/emergency/:token — whoever scanned the code, no login. */
const publicRoutes = express.Router();
publicRoutes.get("/:token", card.openCard, card.showEmergencyPage);
publicRoutes.get("/:token/documents/:docId", card.openCard, card.openEmergencyDocument);

module.exports = { cardRoutes, publicRoutes };
