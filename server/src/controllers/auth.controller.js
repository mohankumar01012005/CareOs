const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const RefreshToken = require("../models/RefreshToken");
const PasswordReset = require("../models/PasswordReset");
const PushDevice = require("../models/PushDevice");
const { assertEmailConfigured, sendPasswordResetCode } = require("../utils/email.util");
const {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  getRefreshTokenExpiryDate,
  hashResetCode,
  ACCESS_TOKEN_EXPIRES_IN,
} = require("../utils/token.util");

/**
 * Register a new user (Main Caretaker self-registration)
 * POST /api/auth/register
 */
const register = async (req, res, next) => {
  try {
    const { name, email, password, phone, profilePhoto } = req.body;
    const normalizedEmail = email ? email.trim().toLowerCase() : "";

    // Check for existing user account
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "An account with this email address already exists.",
        code: "USER_ALREADY_EXISTS",
      });
    }

    // Hash password with bcryptjs (12 salt rounds)
    const salt = await bcrypt.genSalt(12);
    const passwordHash = await bcrypt.hash(password, salt);

    // Create user entity (strictly ignoring client-supplied roles)
    const newUser = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      phone: phone ? phone.trim() : null,
      passwordHash,
      profilePhoto: profilePhoto || null,
      accountStatus: "active",
      lastLoginAt: new Date(),
    });

    // Generate tokens
    const accessToken = generateAccessToken(newUser);
    const refreshToken = generateRefreshToken(newUser);

    // Persist refresh token session
    await RefreshToken.create({
      token: refreshToken,
      userId: newUser._id,
      expiresAt: getRefreshTokenExpiryDate(),
      userAgent: req.headers["user-agent"] || null,
      ipAddress: req.ip || null,
    });

    return res.status(201).json({
      success: true,
      message: "User registered successfully.",
      data: {
        user: newUser.toJSON(),
        tokens: {
          accessToken,
          refreshToken,
          expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Log in an existing user with email and password
 * POST /api/auth/login
 */
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = email ? email.trim().toLowerCase() : "";

    // Explicitly select passwordHash since it is omitted by default in queries
    const user = await User.findOne({ email: normalizedEmail }).select("+passwordHash");

    // Generic error to prevent account enumeration
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
        code: "INVALID_CREDENTIALS",
      });
    }

    if (user.accountStatus !== "active") {
      return res.status(403).json({
        success: false,
        message: `Your account is ${user.accountStatus}. Please contact support.`,
        code: "ACCOUNT_INACTIVE",
      });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
        code: "INVALID_CREDENTIALS",
      });
    }

    // Update last login timestamp
    user.lastLoginAt = new Date();
    await user.save();

    // Generate fresh tokens
    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    // Save refresh token session
    await RefreshToken.create({
      token: refreshToken,
      userId: user._id,
      expiresAt: getRefreshTokenExpiryDate(),
      userAgent: req.headers["user-agent"] || null,
      ipAddress: req.ip || null,
    });

    return res.status(200).json({
      success: true,
      message: "Login successful.",
      data: {
        user: user.toJSON(),
        tokens: {
          accessToken,
          refreshToken,
          expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

// Weak networks: the server may rotate the token but the reply never reaches the phone, so the phone
// tries again with the old token. Within this window, and only if the new token was never used, we hand
// back that same new token instead of treating it as theft. Set REFRESH_REUSE_GRACE_SECONDS=0 to turn off.
const REFRESH_REUSE_GRACE_MS =
  Math.max(0, Number(process.env.REFRESH_REUSE_GRACE_SECONDS ?? 120) || 0) * 1000;

/**
 * If an already-rotated token is presented again shortly after rotation and its replacement is still
 * unused, return that replacement (lost-reply retry). Otherwise return null.
 */
const findGraceReplacement = async (tokenDoc) => {
  if (!REFRESH_REUSE_GRACE_MS || !tokenDoc.replacedByToken || !tokenDoc.revokedAt) return null;
  if (Date.now() - new Date(tokenDoc.revokedAt).getTime() > REFRESH_REUSE_GRACE_MS) return null;
  const child = await RefreshToken.findOne({ token: tokenDoc.replacedByToken });
  if (!child || child.revoked || new Date() > child.expiresAt) return null;
  return child;
};

/**
 * Refresh access token using a valid refresh token with token rotation
 * POST /api/auth/refresh
 */
const refresh = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: "Refresh token is required.",
        code: "REFRESH_TOKEN_REQUIRED",
      });
    }

    // Verify refresh token signature & expiration
    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch (err) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired refresh token.",
        code: "REFRESH_TOKEN_INVALID",
      });
    }

    if (decoded.type !== "refresh") {
      return res.status(401).json({
        success: false,
        message: "Invalid token type provided for refresh.",
        code: "REFRESH_TOKEN_INVALID",
      });
    }

    // Check refresh token session in database
    const tokenDoc = await RefreshToken.findOne({ token: refreshToken });

    if (!tokenDoc) {
      return res.status(401).json({
        success: false,
        message: "Refresh token session not found or already invalidated.",
        code: "REFRESH_TOKEN_NOT_FOUND",
      });
    }

    // Reuse detection: If token was already revoked, someone may be attempting token replay
    if (tokenDoc.revoked) {
      // ...unless it is the same phone retrying after a lost reply (see REFRESH_REUSE_GRACE_MS).
      const replacement = await findGraceReplacement(tokenDoc);
      if (replacement) {
        const graceUser = await User.findById(tokenDoc.userId);
        if (graceUser && graceUser.accountStatus === "active") {
          return res.status(200).json({
            success: true,
            message: "Tokens refreshed successfully.",
            data: {
              tokens: {
                accessToken: generateAccessToken(graceUser),
                refreshToken: replacement.token,
                expiresIn: ACCESS_TOKEN_EXPIRES_IN,
              },
            },
          });
        }
      }


      // Invalidate all tokens for this user as a security precaution
      await RefreshToken.updateMany(
        { userId: tokenDoc.userId },
        { revoked: true, revokedAt: new Date() }
      );

      return res.status(401).json({
        success: false,
        message: "Compromised token detected. All sessions have been terminated. Please log in again.",
        code: "TOKEN_REUSE_DETECTED",
      });
    }

    // Check expiration
    if (new Date() > tokenDoc.expiresAt) {
      tokenDoc.revoked = true;
      tokenDoc.revokedAt = new Date();
      await tokenDoc.save();

      return res.status(401).json({
        success: false,
        message: "Refresh token has expired. Please log in again.",
        code: "REFRESH_TOKEN_EXPIRED",
      });
    }

    // Verify user is still active
    const user = await User.findById(tokenDoc.userId);
    if (!user || user.accountStatus !== "active") {
      return res.status(401).json({
        success: false,
        message: "User account is no longer active.",
        code: "USER_INACTIVE",
      });
    }

    // Token rotation: Revoke the used refresh token and issue a fresh pair
    const newAccessToken = generateAccessToken(user);
    const newRefreshToken = generateRefreshToken(user);

    // Store the new token first, then claim the old one atomically. If two refreshes with the same
    // token arrive together (phone retry), only one rotates; the other gets the same new token.
    await RefreshToken.create({
      token: newRefreshToken,
      userId: user._id,
      expiresAt: getRefreshTokenExpiryDate(),
      userAgent: req.headers["user-agent"] || null,
      ipAddress: req.ip || null,
    });

    const claimed = await RefreshToken.findOneAndUpdate(
      { _id: tokenDoc._id, revoked: false },
      { revoked: true, revokedAt: new Date(), replacedByToken: newRefreshToken },
      { new: true }
    );

    if (!claimed) {
      // Lost the race: drop our token and return the winner's replacement if it is still fresh.
      await RefreshToken.deleteOne({ token: newRefreshToken });
      const latest = await RefreshToken.findById(tokenDoc._id);
      const replacement = latest ? await findGraceReplacement(latest) : null;
      if (!replacement) {
        return res.status(401).json({
          success: false,
          message: "Refresh token session not found or already invalidated.",
          code: "REFRESH_TOKEN_NOT_FOUND",
        });
      }
      return res.status(200).json({
        success: true,
        message: "Tokens refreshed successfully.",
        data: {
          tokens: {
            accessToken: newAccessToken,
            refreshToken: replacement.token,
            expiresIn: ACCESS_TOKEN_EXPIRES_IN,
          },
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: "Tokens refreshed successfully.",
      data: {
        tokens: {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Log out user by revoking the refresh token session
 * POST /api/auth/logout
 */
const logout = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (refreshToken) {
      await RefreshToken.updateOne(
        { token: refreshToken },
        {
          revoked: true,
          revokedAt: new Date(),
        }
      );
    }

    return res.status(200).json({
      success: true,
      message: "Logged out successfully.",
    });
  } catch (error) {
    next(error);
  }
};

const RESET_CODE_MINUTES = 15;
const RESET_MAX_ATTEMPTS = 5;
const RESET_RESEND_WAIT_MS = 60 * 1000;
const RESET_MAX_CODES_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Reserve the right to send one code: at most one per minute and ten per day for each user.
 * The update is atomic, so two requests at once send only one email. Returns false when not allowed.
 */
const claimResetSend = async (userId, codeHash) => {
  const now = new Date();
  // The database removes old records with a delay, so clear a finished window here.
  await PasswordReset.deleteOne({ userId, windowEndsAt: { $lte: now } });
  try {
    await PasswordReset.updateOne(
      { userId },
      { $setOnInsert: { windowEndsAt: new Date(now.getTime() + DAY_MS) } },
      { upsert: true }
    );
  } catch (error) {
    // Another request created the record at the same moment: carry on with that one.
    if (error.code !== 11000) throw error;
  }

  const claimed = await PasswordReset.findOneAndUpdate(
    {
      userId,
      sentCount: { $lt: RESET_MAX_CODES_PER_DAY },
      $or: [
        { lastSentAt: null },
        { lastSentAt: { $lte: new Date(now.getTime() - RESET_RESEND_WAIT_MS) } },
      ],
    },
    {
      $set: {
        codeHash,
        codeExpiresAt: new Date(now.getTime() + RESET_CODE_MINUTES * 60 * 1000),
        attempts: 0,
        lastSentAt: now,
      },
      $inc: { sentCount: 1 },
    }
  );
  return Boolean(claimed);
};

/**
 * Email a 6-digit code for setting a new password
 * POST /api/auth/forgot-password
 *
 * The answer is the same whether or not the email has an account, or a code was sent a moment ago
 * (that code still works).
 */
const forgotPassword = async (req, res, next) => {
  try {
    assertEmailConfigured();

    const user = await User.findOne({ email: req.body.email.trim().toLowerCase() });

    if (user && user.accountStatus === "active") {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      const codeHash = hashResetCode(user._id, code);

      if (await claimResetSend(user._id, codeHash)) {
        try {
          await sendPasswordResetCode({
            to: user.email,
            name: user.name,
            code,
            minutes: RESET_CODE_MINUTES,
          });
        } catch (error) {
          // Nothing arrived, so let the user try again right away. The daily count stays.
          await PasswordReset.updateOne(
            { userId: user._id, codeHash },
            { $set: { codeHash: null, lastSentAt: null } }
          );
          throw error;
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: "If this email has an account, a code has been sent.",
      data: {
        expiresInMinutes: RESET_CODE_MINUTES,
        resendAfterSeconds: RESET_RESEND_WAIT_MS / 1000,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Set a new password with the emailed code. Logs out every other device and logs this one in.
 * POST /api/auth/reset-password
 */
const resetPassword = async (req, res, next) => {
  try {
    const { email, code, password } = req.body;

    // One answer for wrong, expired, used and unknown: the next step is always "get a new code".
    const invalidCode = () =>
      res.status(400).json({
        success: false,
        message: "This code is wrong or has expired. Please ask for a new code.",
        code: "RESET_CODE_INVALID",
      });

    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user || user.accountStatus !== "active") return invalidCode();

    // Count the guess before checking it, so many guesses at once cannot pass the limit.
    const reset = await PasswordReset.findOneAndUpdate(
      {
        userId: user._id,
        codeHash: { $ne: null },
        codeExpiresAt: { $gt: new Date() },
        attempts: { $lt: RESET_MAX_ATTEMPTS },
      },
      { $inc: { attempts: 1 } }
    );
    if (!reset) return invalidCode();

    const given = Buffer.from(hashResetCode(user._id, code), "hex");
    const expected = Buffer.from(reset.codeHash, "hex");
    if (!crypto.timingSafeEqual(given, expected)) return invalidCode();

    const passwordHash = await bcrypt.hash(password, 12);

    // Use up the code. Only one request can do this.
    const used = await PasswordReset.updateOne(
      { _id: reset._id, codeHash: reset.codeHash },
      { $set: { codeHash: null } }
    );
    if (used.modifiedCount !== 1) return invalidCode();

    const now = new Date();
    user.passwordHash = passwordHash;
    user.passwordChangedAt = now;
    user.lastLoginAt = now;
    await user.save();

    // Delete, not revoke: an old phone that retries a revoked token looks like theft in refresh(),
    // which would also end the session created below.
    await RefreshToken.deleteMany({ userId: user._id });
    // Logged-out phones stop getting alerts. This phone registers again after logging in.
    await PushDevice.deleteMany({ user: user._id });

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    await RefreshToken.create({
      token: refreshToken,
      userId: user._id,
      expiresAt: getRefreshTokenExpiryDate(),
      userAgent: req.headers["user-agent"] || null,
      ipAddress: req.ip || null,
    });

    return res.status(200).json({
      success: true,
      message: "Password changed successfully.",
      data: {
        user: user.toJSON(),
        tokens: { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_EXPIRES_IN },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get authenticated user profile
 * GET /api/auth/me
 */
const getMe = async (req, res) => {
  return res.status(200).json({
    success: true,
    data: {
      user: req.user.toJSON(),
    },
  });
};

module.exports = {
  register,
  login,
  refresh,
  logout,
  forgotPassword,
  resetPassword,
  getMe,
};
