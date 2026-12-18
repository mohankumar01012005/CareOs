const express = require("express");
const router = express.Router();

const authController = require("../controllers/auth.controller");
const accountController = require("../controllers/account.controller");
const { authenticate } = require("../middleware/auth.middleware");
const validate = require("../middleware/validate.middleware");
const {
  registerValidationRules,
  loginValidationRules,
  refreshValidationRules,
  logoutValidationRules,
  forgotPasswordValidationRules,
  resetPasswordValidationRules,
  updateProfileValidationRules,
  deleteAccountValidationRules,
} = require("../validators/auth.validator");

/**
 * @route   POST /api/auth/register
 * @desc    Main Caretaker self-registration
 * @access  Public
 */
router.post(
  "/register",
  registerValidationRules,
  validate,
  authController.register
);

/**
 * @route   POST /api/auth/login
 * @desc    Log in user with email and password
 * @access  Public
 */
router.post(
  "/login",
  loginValidationRules,
  validate,
  authController.login
);

/**
 * @route   POST /api/auth/refresh
 * @desc    Refresh access token using a valid refresh token (with token rotation)
 * @access  Public
 */
router.post(
  "/refresh",
  refreshValidationRules,
  validate,
  authController.refresh
);

/**
 * @route   POST /api/auth/logout
 * @desc    Invalidate refresh token session
 * @access  Public / Authenticated
 */
router.post(
  "/logout",
  logoutValidationRules,
  validate,
  authController.logout
);

/**
 * @route   POST /api/auth/forgot-password
 * @desc    Email a 6-digit code for setting a new password
 * @access  Public
 */
router.post(
  "/forgot-password",
  forgotPasswordValidationRules,
  validate,
  authController.forgotPassword
);

/**
 * @route   POST /api/auth/reset-password
 * @desc    Set a new password with the emailed code, log out other devices and log in
 * @access  Public
 */
router.post(
  "/reset-password",
  resetPasswordValidationRules,
  validate,
  authController.resetPassword
);

/**
 * @route   GET /api/auth/me
 * @desc    Get currently authenticated user identity
 * @access  Private (Requires Bearer Access Token)
 */
router.get("/me", authenticate, authController.getMe);

/**
 * @route   PATCH /api/auth/me
 * @desc    Change my name and/or phone ({ name?, phone? }; phone "" or null clears it)
 * @access  Private
 */
router.patch("/me", authenticate, updateProfileValidationRules, validate, accountController.updateProfile);

/**
 * @route   DELETE /api/auth/me
 * @desc    Delete my account ({ password }). Main caretakers of shared families must hand over first.
 * @access  Private
 */
router.delete("/me", authenticate, deleteAccountValidationRules, validate, accountController.deleteAccount);

module.exports = router;
