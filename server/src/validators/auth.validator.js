const { body } = require("express-validator");

const registerValidationRules = [
  body("name")
    .trim()
    .notEmpty()
    .withMessage("Name is required")
    .isLength({ min: 2, max: 100 })
    .withMessage("Name must be between 2 and 100 characters"),

  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Please provide a valid email address")
    .normalizeEmail({ gmail_remove_dots: false }),

  body("password")
    .notEmpty()
    .withMessage("Password is required")
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters long")
    .matches(/^(?=.*[A-Za-z])(?=.*\d)/)
    .withMessage("Password must contain at least one letter and one number"),

  body("phone")
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isMobilePhone("any")
    .withMessage("Please provide a valid phone number"),
];

const loginValidationRules = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Please provide a valid email address")
    .normalizeEmail({ gmail_remove_dots: false }),

  body("password")
    .notEmpty()
    .withMessage("Password is required"),
];

const refreshValidationRules = [
  body("refreshToken")
    .notEmpty()
    .withMessage("Refresh token is required"),
];

const logoutValidationRules = [
  body("refreshToken")
    .optional()
    .notEmpty()
    .withMessage("Refresh token cannot be empty if provided"),
];

const emailRule = () =>
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Please provide a valid email address")
    .normalizeEmail({ gmail_remove_dots: false });

const forgotPasswordValidationRules = [emailRule()];

const resetPasswordValidationRules = [
  emailRule(),

  body("code")
    .isString()
    .withMessage("Code must be text")
    .trim()
    .matches(/^\d{6}$/)
    .withMessage("Code must be 6 digits"),

  body("password")
    .isString()
    .withMessage("Password is required")
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters long")
    .matches(/^(?=.*[A-Za-z])(?=.*\d)/)
    .withMessage("Password must contain at least one letter and one number"),
];

const updateProfileValidationRules = [
  body("name")
    .optional()
    .isString()
    .withMessage("Name is required")
    .bail()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage("Name must be between 2 and 100 characters"),

  body("phone")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .withMessage("Please provide a valid phone number")
    .bail()
    .trim()
    .isMobilePhone("any")
    .withMessage("Please provide a valid phone number"),
];

const deleteAccountValidationRules = [
  body("password").isString().withMessage("Password is required").bail().notEmpty().withMessage("Password is required"),
];

module.exports = {
  updateProfileValidationRules,
  deleteAccountValidationRules,
  forgotPasswordValidationRules,
  resetPasswordValidationRules,
  registerValidationRules,
  loginValidationRules,
  refreshValidationRules,
  logoutValidationRules,
};
