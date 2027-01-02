const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const PhoneCode = require("../models/PhoneCode");
const RefreshToken = require("../models/RefreshToken");
const { isReminderSmsConfigured, isSmsConfigured, sendLoginCode, smsError } = require("../utils/sms.util");
const { newCode, claimSend, releaseSend, checkCode, useUp } = require("../utils/oneTimeCode.util");
const {
  generateAccessToken,
  generateRefreshToken,
  getRefreshTokenExpiryDate,
  hashPhoneCode,
  generatePhoneSignupToken,
  verifyPhoneSignupToken,
  ACCESS_TOKEN_EXPIRES_IN,
} = require("../utils/token.util");
const { isGoogleConfigured } = require("../utils/google.util");
const { isFacebookConfigured } = require("../utils/facebook.util");
const { isEmailConfigured } = require("../utils/email.util");
const { isCallsConfigured } = require("../utils/livekit.util");
const { webUrl } = require("../utils/webUrl.util");

/**
 * Log in with a phone number and a 6-digit code by SMS. `phone` in every body is already +91XXXXXXXXXX
 * (see the validators). Indian numbers only: texts abroad are expensive and a favourite of SMS fraud.
 */

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_WAIT_MS = 60 * 1000;
const CODES_PER_DAY = 6;

const wrongCode = (res) =>
  res.status(400).json({
    success: false,
    message: "This code is wrong or has expired. Please ask for a new code.",
    code: "PHONE_CODE_INVALID",
    field: "code",
  });

/** True when the code is right. It can be used only once. */
const takePhoneCode = async (phone, code) => {
  const record = await checkCode(PhoneCode, { phone }, hashPhoneCode(phone, code), MAX_ATTEMPTS);
  return record ? useUp(PhoneCode, record) : false;
};

const sendSession = async (req, res, user, status = 200) => {
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);
  await RefreshToken.create({
    token: refreshToken,
    userId: user._id,
    expiresAt: getRefreshTokenExpiryDate(),
    userAgent: req.headers["user-agent"] || null,
    ipAddress: req.ip || null,
  });
  return res.status(status).json({
    success: true,
    message: "Login successful.",
    data: { user: user.toJSON(), tokens: { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_EXPIRES_IN } },
  });
};

const inactive = (res, user) =>
  res.status(403).json({
    success: false,
    message: `Your account is ${user.accountStatus}. Please contact support.`,
    code: "ACCOUNT_INACTIVE",
  });

/** GET /api/auth/options - what the login screens can offer. */
const getOptions = (req, res) => res.json({ success: true, data: { phoneLogin: isSmsConfigured(), googleLogin: isGoogleConfigured(), facebookLogin: isFacebookConfigured(), calls: isCallsConfigured(), smsReminders: isReminderSmsConfigured(), weeklyEmail: isEmailConfigured() && Boolean(webUrl()) } });

/** POST /api/auth/phone/send-code  Body: { phone } */
const sendCode = async (req, res, next) => {
  try {
    if (!isSmsConfigured()) throw smsError("SMS_NOT_CONFIGURED", "Phone login is not set up on this server.");
    const { phone } = req.body;
    const limit = (message) => res.status(429).json({ success: false, message, code: "PHONE_CODE_LIMIT" });

    // Every text costs money: one limit for the whole server, so nobody can run up a big bill.
    const [total] = await PhoneCode.aggregate([
      { $match: { windowEndsAt: { $gt: new Date() } } },
      { $group: { _id: null, sent: { $sum: "$sentCount" } } },
    ]);
    if ((total?.sent || 0) >= (Number(process.env.SMS_DAILY_LIMIT) || 300)) {
      console.error("SMS_DAILY_LIMIT reached: no more login codes today.");
      return limit("Too many codes were sent today. Please try again later.");
    }

    const code = newCode();
    const codeHash = hashPhoneCode(phone, code);
    const rules = { minutes: CODE_MINUTES, waitMs: RESEND_WAIT_MS, perDay: CODES_PER_DAY };
    if (await claimSend(PhoneCode, { phone }, codeHash, rules)) {
      try {
        await sendLoginCode({ phone, code });
      } catch (error) {
        await releaseSend(PhoneCode, { phone }, codeHash);
        throw error;
      }
    } else {
      // A code sent a moment ago still works. Otherwise today's codes are used up.
      const recent = await PhoneCode.exists({ phone, lastSentAt: { $gt: new Date(Date.now() - RESEND_WAIT_MS) } });
      if (!recent) return limit("Too many codes for this number today. Please try again tomorrow.");
    }

    return res.json({
      success: true,
      message: "A code has been sent.",
      data: { expiresInMinutes: CODE_MINUTES, resendAfterSeconds: RESEND_WAIT_MS / 1000 },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/phone/verify  Body: { phone, code }
 * Known number: logs in. New number: { isNew: true, signupToken } for /phone/register.
 */
const verifyCode = async (req, res, next) => {
  try {
    const { phone, code } = req.body;
    if (!(await takePhoneCode(phone, code))) return wrongCode(res);

    const user = await User.findOne({ loginPhone: phone });
    if (!user) {
      // Somebody typed this number in an email account's profile. Not proof it is theirs, so only a hint.
      const local = phone.slice(3);
      const emailAccount = await User.exists({
        accountStatus: "active",
        phone: { $in: [phone, local, `0${local}`, `91${local}`] },
      });
      return res.json({
        success: true,
        message: "New number.",
        data: { isNew: true, signupToken: generatePhoneSignupToken(phone), hasEmailAccount: Boolean(emailAccount) },
      });
    }
    if (user.accountStatus !== "active") return inactive(res, user);
    user.lastLoginAt = new Date();
    await user.save();
    return await sendSession(req, res, user);
  } catch (error) {
    next(error);
  }
};

/** POST /api/auth/phone/register  Body: { signupToken, name, termsVersion? } */
const registerWithPhone = async (req, res, next) => {
  try {
    const { signupToken, name, termsVersion } = req.body;
    let phone;
    try {
      phone = verifyPhoneSignupToken(signupToken);
    } catch {
      return res.status(401).json({ success: false, message: "Please verify your number again.", code: "PHONE_SIGNUP_EXPIRED" });
    }

    const _id = new mongoose.Types.ObjectId();
    let user;
    try {
      user = await User.create({
        _id,
        name,
        email: User.placeholderEmail(_id),
        phone,
        loginPhone: phone,
        // Nobody knows this password; the person logs in with codes.
        passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10),
        hasPassword: false,
        termsVersion: termsVersion || null,
        termsAcceptedAt: termsVersion ? new Date() : null,
        lastLoginAt: new Date(),
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      // The first answer got lost on a weak network and the phone sent this again.
      user = await User.findOne({ loginPhone: phone });
      if (!user) throw error;
      if (user.accountStatus !== "active") return inactive(res, user);
      return await sendSession(req, res, user);
    }
    return await sendSession(req, res, user, 201);
  } catch (error) {
    next(error);
  }
};

/** POST /api/auth/phone/link (logged in)  Body: { phone, code } - log in with this number from now on. */
const linkPhone = async (req, res, next) => {
  try {
    const { phone, code } = req.body;
    if (!(await takePhoneCode(phone, code))) return wrongCode(res);
    req.user.loginPhone = phone;
    if (!req.user.phone) req.user.phone = phone;
    try {
      await req.user.save();
    } catch (error) {
      if (error.code !== 11000) throw error;
      return res.status(409).json({
        success: false,
        message: "Another account already logs in with this number.",
        code: "PHONE_IN_USE",
        field: "phone",
      });
    }
    return res.json({ success: true, message: "Phone login is on.", data: { user: req.user.toJSON() } });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/auth/phone/link (logged in) - e.g. before giving up the number. Needs another way to log in. */
const unlinkPhone = async (req, res, next) => {
  try {
    if (!req.user.hasPassword && !req.user.googleId && !req.user.facebookId) {
      return res.status(409).json({
        success: false,
        message: "This number is the only way to log in to this account.",
        code: "ONLY_LOGIN_METHOD",
      });
    }
    req.user.loginPhone = undefined;
    req.user.smsReminders = false;
    await req.user.save();
    return res.json({ success: true, message: "Phone login is off.", data: { user: req.user.toJSON() } });
  } catch (error) {
    next(error);
  }
};

module.exports = { getOptions, sendCode, verifyCode, registerWithPhone, linkPhone, unlinkPhone, takePhoneCode, sendSession, inactive };
