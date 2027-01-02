const { body } = require("express-validator");
const { normalizeIndianMobile } = require("../utils/sms.util");

/** Date of the Terms & Privacy text the person agreed to. Optional: older apps do not send it. */
const termsVersionRule = () =>
  body("termsVersion")
    .optional()
    .isString()
    .withMessage("Terms version must be text")
    .bail()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage("Terms version must be a date like 2026-12-18");

const registerValidationRules = [
  termsVersionRule(),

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
  body("weeklyEmail").optional().isBoolean({ strict: true }).withMessage("weeklyEmail must be true or false"),
  body("smsReminders").optional().isBoolean({ strict: true }).withMessage("smsReminders must be true or false"),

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

const codeRule = (chain = body("code")) =>
  chain.isString().withMessage("Code must be text").trim().matches(/^\d{6}$/).withMessage("Code must be 6 digits");

/** Indian mobile number in any usual form; becomes +91XXXXXXXXXX. */
const indianMobileRule = (chain = body("phone")) =>
  chain
    .custom((value) => Boolean(normalizeIndianMobile(value)))
    .withMessage("Please provide a valid Indian mobile number")
    .customSanitizer((value) => normalizeIndianMobile(value) ?? value);

const phoneValidationRules = [indianMobileRule()];
const phoneCodeValidationRules = [indianMobileRule(), codeRule()];

const phoneRegisterValidationRules = [
  termsVersionRule(),
  body("signupToken").isString().withMessage("Please verify your number again"),
  body("name")
    .isString()
    .withMessage("Name is required")
    .bail()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage("Name must be between 2 and 100 characters"),
];

// Google and Facebook login
const socialTicketRules = [
  body("ticket").isString().withMessage("Please log in again"),
  body("secret").isString().withMessage("Please log in again"),
];

const socialRegisterValidationRules = [
  ...socialTicketRules,
  termsVersionRule(),
  body("name")
    .isString()
    .withMessage("Name is required")
    .bail()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage("Name must be between 2 and 100 characters"),
];

const socialLinkValidationRules = [
  ...socialTicketRules,
  body("password").isString().withMessage("Password is required").bail().notEmpty().withMessage("Password is required"),
];

// An account without a password confirms with a code sent to its phone, or by logging in at Google or Facebook again.
const deleteAccountValidationRules = [
  codeRule(body("code").if(body("code").exists())),
  body("googleTicket").optional().isString().withMessage("Please log in with Google again"),
  body("googleSecret").if(body("googleTicket").exists()).isString().withMessage("Please log in with Google again"),
  body("facebookTicket").optional().isString().withMessage("Please log in with Facebook again"),
  body("facebookSecret").if(body("facebookTicket").exists()).isString().withMessage("Please log in with Facebook again"),
  body("password").if(body("code").not().exists()).if(body("googleTicket").not().exists()).if(body("facebookTicket").not().exists()).isString().withMessage("Password is required").bail().notEmpty().withMessage("Password is required"),
];

module.exports = {
  socialTicketRules,
  socialRegisterValidationRules,
  socialLinkValidationRules,
  indianMobileRule,
  phoneValidationRules,
  phoneCodeValidationRules,
  phoneRegisterValidationRules,
  termsVersionRule,
  updateProfileValidationRules,
  deleteAccountValidationRules,
  forgotPasswordValidationRules,
  resetPasswordValidationRules,
  registerValidationRules,
  loginValidationRules,
  refreshValidationRules,
  logoutValidationRules,
};
