const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { verifyAccessToken } = require("../utils/token.util");

/** Open apps ask for news every 15 seconds; saving "last active" every few minutes is enough. */
const ACTIVE_STEP = 5 * 60 * 1000;

const noteActive = async (user) => {
  const now = new Date();
  if (user.lastActiveAt && now - user.lastActiveAt < ACTIVE_STEP) return;
  user.lastActiveAt = now;
  try {
    // Straight to the database: no validation, and "updatedAt" stays the time of the last real change.
    await User.updateOne({ _id: user._id }, { $set: { lastActiveAt: now } }, { timestamps: false });
  } catch (error) {
    console.error("Last active not saved:", error.name); // never a reason to refuse the request
  }
};

/**
 * Authentication Middleware
 * Validates the Bearer Access Token on protected routes, verifies user status,
 * and attaches the authenticated user record to req.user.
 */
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authorization token required. Format: Bearer <token>",
        code: "AUTH_TOKEN_MISSING",
      });
    }

    const token = authHeader.split(" ")[1];

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        return res.status(401).json({
          success: false,
          message: "Access token has expired. Please refresh your session.",
          code: "AUTH_TOKEN_EXPIRED",
        });
      }
      return res.status(401).json({
        success: false,
        message: "Invalid access token.",
        code: "AUTH_TOKEN_INVALID",
      });
    }

    // Verify token type is strictly 'access'
    if (decoded.type !== "access") {
      return res.status(401).json({
        success: false,
        message: "Invalid token type provided.",
        code: "AUTH_TOKEN_INVALID",
      });
    }

    // Retrieve active user record
    const user = await User.findById(decoded.sub);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User associated with this token no longer exists.",
        code: "USER_NOT_FOUND",
      });
    }

    if (user.accountStatus !== "active") {
      return res.status(403).json({
        success: false,
        message: `Account is ${user.accountStatus}. Access denied.`,
        code: "ACCOUNT_INACTIVE",
      });
    }

    // Password was reset after this token was issued. "Expired" makes the app try a refresh, which
    // fails because the old sessions are gone, so the app goes to the login screen.
    if (user.passwordChangedAt && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      return res.status(401).json({
        success: false,
        message: "Access token has expired. Please refresh your session.",
        code: "AUTH_TOKEN_EXPIRED",
      });
    }

    req.user = user;
    req.userId = user._id;
    await noteActive(user);

    next();
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal authentication error",
      code: "INTERNAL_ERROR",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

module.exports = { authenticate };
