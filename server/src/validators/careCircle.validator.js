const { body, param } = require("express-validator");
const { BLOOD_GROUPS, GENDERS, ASSIGNABLE_MEMBER_ROLES } = require("../constants/roles");

const createCareCircleValidationRules = [
  // Circle details
  body("name")
    .trim()
    .notEmpty()
    .withMessage("Care Circle name is required")
    .isLength({ min: 2, max: 100 })
    .withMessage("Care Circle name must be between 2 and 100 characters"),

  // Recipient details
  body("recipient")
    .notEmpty()
    .withMessage("Care recipient details are required")
    .isObject()
    .withMessage("Care recipient details must be an object"),

  body("recipient.fullName")
    .trim()
    .notEmpty()
    .withMessage("Care recipient full name is required")
    .isLength({ min: 2, max: 100 })
    .withMessage("Care recipient full name must be between 2 and 100 characters"),

  body("recipient.dateOfBirth")
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .toDate()
    .withMessage("Date of birth must be a valid ISO8601 date"),

  body("recipient.gender")
    .optional({ nullable: true, checkFalsy: true })
    .isIn(GENDERS)
    .withMessage(`Gender must be one of: ${GENDERS.join(", ")}`),

  body("recipient.bloodGroup")
    .optional({ nullable: true, checkFalsy: true })
    .isIn(BLOOD_GROUPS)
    .withMessage(`Blood group must be one of: ${BLOOD_GROUPS.join(", ")}`),

  body("recipient.knownConditions")
    .optional({ nullable: true })
    .isArray()
    .withMessage("Known conditions must be an array of strings"),

  body("recipient.knownConditions.*")
    .optional()
    .isString()
    .trim()
    .withMessage("Each known condition must be a string"),

  body("recipient.allergies")
    .optional({ nullable: true })
    .isArray()
    .withMessage("Allergies must be an array of strings"),

  body("recipient.allergies.*")
    .optional()
    .isString()
    .trim()
    .withMessage("Each allergy must be a string"),

  body("recipient.emergencyContact")
    .optional({ nullable: true })
    .isObject()
    .withMessage("Emergency contact must be an object"),

  body("recipient.emergencyContact.name")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .withMessage("Emergency contact name must be a string"),

  body("recipient.emergencyContact.relationship")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .withMessage("Emergency contact relationship must be a string"),

  body("recipient.emergencyContact.phone")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .withMessage("Emergency contact phone must be a string"),

  body("recipient.profilePhoto")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .withMessage("Profile photo must be a valid URL string"),
];

const circleIdParamValidationRules = [
  param("circleId")
    .isMongoId()
    .withMessage("Invalid Care Circle ID format"),
];

/**
 * PATCH /api/care-circles/:circleId
 * Every field is optional; only the fields sent are changed.
 * Send null (or "") for an optional field to clear it.
 */
const optionalTrimmedString = (path, label, max = 100) =>
  body(path)
    .optional({ nullable: true })
    .isString()
    .withMessage(`${label} must be a string`)
    .bail()
    .trim()
    .isLength({ max })
    .withMessage(`${label} cannot exceed ${max} characters`);

const updateCareCircleValidationRules = [
  body().custom((value) => {
    const hasName = value && value.name !== undefined;
    const hasRecipient = value && value.recipient !== undefined;
    if (!hasName && !hasRecipient) {
      throw new Error("Nothing to update. Send name and/or recipient.");
    }
    return true;
  }),

  body("name")
    .optional()
    .isString()
    .withMessage("Care Circle name must be a string")
    .bail()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage("Care Circle name must be between 2 and 100 characters"),

  body("recipient")
    .optional()
    .isObject()
    .withMessage("Care recipient details must be an object"),

  body("recipient.fullName")
    .optional()
    .isString()
    .withMessage("Care recipient full name must be a string")
    .bail()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage("Care recipient full name must be between 2 and 100 characters"),

  body("recipient.dateOfBirth")
    .optional({ nullable: true, checkFalsy: true })
    .isISO8601()
    .withMessage("Date of birth must be a valid ISO8601 date")
    .bail()
    .custom((value) => {
      if (new Date(value).getTime() > Date.now()) {
        throw new Error("Date of birth cannot be in the future");
      }
      return true;
    }),

  body("recipient.gender")
    .optional({ nullable: true, checkFalsy: true })
    .isIn(GENDERS)
    .withMessage(`Gender must be one of: ${GENDERS.join(", ")}`),

  body("recipient.bloodGroup")
    .optional({ nullable: true, checkFalsy: true })
    .isIn(BLOOD_GROUPS)
    .withMessage(`Blood group must be one of: ${BLOOD_GROUPS.join(", ")}`),

  body("recipient.knownConditions")
    .optional({ nullable: true })
    .isArray({ max: 50 })
    .withMessage("Known conditions must be an array of at most 50 strings"),

  body("recipient.knownConditions.*")
    .isString()
    .withMessage("Each known condition must be a string")
    .bail()
    .trim()
    .isLength({ max: 100 })
    .withMessage("Each known condition cannot exceed 100 characters"),

  body("recipient.allergies")
    .optional({ nullable: true })
    .isArray({ max: 50 })
    .withMessage("Allergies must be an array of at most 50 strings"),

  body("recipient.allergies.*")
    .isString()
    .withMessage("Each allergy must be a string")
    .bail()
    .trim()
    .isLength({ max: 100 })
    .withMessage("Each allergy cannot exceed 100 characters"),

  body("recipient.emergencyContact")
    .optional({ nullable: true })
    .isObject()
    .withMessage("Emergency contact must be an object"),

  optionalTrimmedString("recipient.emergencyContact.name", "Emergency contact name"),
  optionalTrimmedString("recipient.emergencyContact.relationship", "Emergency contact relationship", 50),
  optionalTrimmedString("recipient.emergencyContact.phone", "Emergency contact phone", 20),
];

const memberIdParamValidationRules = [
  param("memberId")
    .isMongoId()
    .withMessage("Invalid member ID format"),
];

const updateMemberRoleValidationRules = [
  body("role")
    .notEmpty()
    .withMessage("Role is required")
    .bail()
    .isIn(ASSIGNABLE_MEMBER_ROLES)
    .withMessage(`Role must be one of: ${ASSIGNABLE_MEMBER_ROLES.join(", ")}`),
];

module.exports = {
  createCareCircleValidationRules,
  circleIdParamValidationRules,
  updateCareCircleValidationRules,
  memberIdParamValidationRules,
  updateMemberRoleValidationRules,
};
