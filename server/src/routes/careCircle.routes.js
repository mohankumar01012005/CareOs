const express = require("express");
const router = express.Router();

const multer = require("multer");
const careCircleController = require("../controllers/careCircle.controller");
const { MAX_PHOTO_BYTES } = require("../controllers/profilePhoto.controller");
const { savePatientPhoto, removePatientPhoto } = require("../controllers/patientPhoto.controller");
const { searchCircle } = require("../controllers/search.controller");
const invitationController = require("../controllers/invitation.controller");
const medicationRoutes = require("./medication.routes");
const careTaskRoutes = require("./careTask.routes");
const careNoteRoutes = require("./careNote.routes");
const careDocumentRoutes = require("./careDocument.routes");
const healthTrackerRoutes = require("./healthTracker.routes");
const sosRoutes = require("./sos.routes");
const chatRoutes = require("./chat.routes");
const { authenticate } = require("../middleware/auth.middleware");
const {
  verifyCircleMembership,
  requireCircleRole,
  requireMainCaretaker,
} = require("../middleware/circleAuth.middleware");
const validate = require("../middleware/validate.middleware");
const {
  createCareCircleValidationRules,
  circleIdParamValidationRules,
  updateCareCircleValidationRules,
  memberIdParamValidationRules,
  updateMemberRoleValidationRules,
} = require("../validators/careCircle.validator");
const { getChanges, trackChanges } = require("../utils/changes.util");
const { PATIENT_EDITOR_ROLES, CAREOS_ROLES } = require("../constants/roles");
const {
  createInvitationValidationRules,
  invitationIdParamValidationRules,
} = require("../validators/invitation.validator");

/**
 * @route   POST /api/care-circles
 * @desc    Create a new Care Circle, Care Recipient, and assign creator as MAIN_CARETAKER
 * @access  Private (Authenticated User)
 */
router.post(
  "/",
  authenticate,
  createCareCircleValidationRules,
  validate,
  careCircleController.createCareCircle
);

/**
 * @route   GET /api/care-circles
 * @desc    Get all Care Circles where the authenticated user is an active member
 * @access  Private (Authenticated User)
 */
router.get("/", authenticate, careCircleController.getUserCareCircles);

router.use("/:circleId", trackChanges);

/**
 * @route   GET /api/care-circles/:circleId/changes
 * @desc    How many times each section changed. Open apps check this and reload only what changed
 * @access  Private (Circle Member Only)
 */
router.get("/:circleId/changes", authenticate, circleIdParamValidationRules, validate, verifyCircleMembership, getChanges);

/**
 * @route   GET /api/care-circles/:circleId/search?q=
 * @desc    One search over notes, medicines and documents
 * @access  Private (Circle Member Only)
 */
router.get("/:circleId/search", authenticate, circleIdParamValidationRules, validate, verifyCircleMembership, searchCircle);

/**
 * @route   GET /api/care-circles/:circleId
 * @desc    Get details of a specific Care Circle including care recipient & member list
 * @access  Private (Circle Member Only)
 */
router.get(
  "/:circleId",
  authenticate,
  circleIdParamValidationRules,
  validate,
  verifyCircleMembership,
  careCircleController.getCareCircleDetails
);

/**
 * @route   PATCH /api/care-circles/:circleId
 * @desc    Update the circle name and/or the care recipient (patient) details, incl. emergency contact
 * @access  Private (Main Caretaker, Sub Caretaker or the patient)
 */
router.patch(
  "/:circleId",
  authenticate,
  circleIdParamValidationRules,
  updateCareCircleValidationRules,
  validate,
  verifyCircleMembership,
  requireCircleRole(PATIENT_EDITOR_ROLES),
  careCircleController.updateCareCircle
);

/**
 * @route   POST | DELETE /api/care-circles/:circleId/patient-photo
 * @desc    The patient's profile photo (multipart: file, at most 300 KB), or remove it
 * @access  Private (Main Caretaker or the patient)
 */
const PATIENT_PHOTO_ROLES = [CAREOS_ROLES.MAIN_CARETAKER, CAREOS_ROLES.CARE_RECEIVER];
const patientPhotoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
router.post(
  "/:circleId/patient-photo",
  authenticate,
  circleIdParamValidationRules,
  validate,
  requireCircleRole(PATIENT_PHOTO_ROLES),
  patientPhotoUpload.single("file"),
  savePatientPhoto
);
router.delete(
  "/:circleId/patient-photo",
  authenticate,
  circleIdParamValidationRules,
  validate,
  requireCircleRole(PATIENT_PHOTO_ROLES),
  removePatientPhoto
);

/**
 * @route   PATCH /api/care-circles/:circleId/members/:memberId
 * @desc    Change a member's role (cannot target yourself or the Main Caretaker)
 * @access  Private (Main Caretaker Only)
 */
router.patch(
  "/:circleId/members/:memberId",
  authenticate,
  circleIdParamValidationRules,
  memberIdParamValidationRules,
  updateMemberRoleValidationRules,
  validate,
  verifyCircleMembership,
  requireMainCaretaker,
  careCircleController.updateMemberRole
);

/**
 * @route   POST /api/care-circles/:circleId/members/:memberId/make-main
 * @desc    Hand over: this member becomes Main Caretaker, the caller becomes Second caretaker
 * @access  Private (Main Caretaker Only)
 */
router.post(
  "/:circleId/members/:memberId/make-main",
  authenticate,
  circleIdParamValidationRules,
  memberIdParamValidationRules,
  validate,
  verifyCircleMembership,
  requireMainCaretaker,
  careCircleController.makeMainCaretaker
);

/**
 * @route   DELETE /api/care-circles/:circleId/members/:memberId
 * @desc    Remove a member (soft: membership becomes INACTIVE; can be re-invited)
 * @access  Private (Main Caretaker Only)
 */
router.delete(
  "/:circleId/members/:memberId",
  authenticate,
  circleIdParamValidationRules,
  memberIdParamValidationRules,
  validate,
  verifyCircleMembership,
  requireMainCaretaker,
  careCircleController.removeMember
);

/**
 * @route   POST /api/care-circles/:circleId/invitations
 * @desc    Create a single-use, role-specific invitation for a Care Circle
 * @access  Private (Main Caretaker Only)
 */
router.post(
  "/:circleId/invitations",
  authenticate,
  circleIdParamValidationRules,
  createInvitationValidationRules,
  validate,
  verifyCircleMembership,
  requireMainCaretaker,
  invitationController.createInvitation
);

/**
 * @route   GET /api/care-circles/:circleId/invitations
 * @desc    List all invitations for a Care Circle
 * @access  Private (Main Caretaker Only)
 */
router.get(
  "/:circleId/invitations",
  authenticate,
  circleIdParamValidationRules,
  validate,
  verifyCircleMembership,
  requireMainCaretaker,
  invitationController.getCircleInvitations
);

/**
 * @route   DELETE /api/care-circles/:circleId/invitations/:invitationId
 * @desc    Revoke a pending Care Circle invitation
 * @access  Private (Main Caretaker Only)
 */
router.delete(
  "/:circleId/invitations/:invitationId",
  authenticate,
  circleIdParamValidationRules,
  invitationIdParamValidationRules,
  validate,
  verifyCircleMembership,
  requireMainCaretaker,
  invitationController.revokeInvitation
);

/**
 * Mount Circle-Scoped Medication & Dose Tracking Routes
 * Base path: /api/care-circles/:circleId/medications
 */
router.use("/:circleId/medications", medicationRoutes);

/**
 * Mount Circle-Scoped Care Task Coordination Routes
 * Base path: /api/care-circles/:circleId/tasks
 */
router.use("/:circleId/tasks", careTaskRoutes);

/**
 * Mount Circle-Scoped Care Notes & Shift Handover Routes
 * Base path: /api/care-circles/:circleId/notes
 */
router.use("/:circleId/notes", careNoteRoutes);

/**
 * Mount Circle-Scoped Document Vault Routes
 * Base path: /api/care-circles/:circleId/documents
 */
router.use("/:circleId/documents", careDocumentRoutes);

/**
 * Mount Circle-Scoped Health & Symptom Tracker Routes
 * Base path: /api/care-circles/:circleId/health
 */
router.use("/:circleId/health", healthTrackerRoutes);

router.use("/:circleId/visits", require("./doctorVisit.routes"));
router.use("/:circleId/expenses", require("./expense.routes"));
router.use("/:circleId/routine", require("./routine.routes"));
router.use("/:circleId/checkin", require("./checkIn.routes"));
router.use("/:circleId/emergency-card", require("./emergencyCard.routes").cardRoutes);

// Ask the family for help (see sos.controller.js)
router.use("/:circleId/sos", sosRoutes);
router.use("/:circleId/chat", chatRoutes);
router.use("/:circleId/calls", require("./call.routes"));

module.exports = router;




