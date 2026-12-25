const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const GoogleTicket = require("../models/GoogleTicket");
const { generateGoogleState, verifyGoogleState } = require("../utils/token.util");
const { isGoogleConfigured, isAllowedReturn, googlePageUrl, fetchGoogleUser, sha256, randomToken } = require("../utils/google.util");
const { sendSession, inactive } = require("./phoneAuth.controller");

/**
 * Log in with Google, for the app and the website:
 * 1. start     - the phone gets Google's page and a secret, which it keeps.
 * 2. callback  - Google sends the browser here; we send it on to the app with a ticket.
 * 3. exchange  - the phone shows ticket + secret and is logged in, or has to do one more step:
 *                register (new person) or link (the email already has an account with a password).
 */

const TICKET_MINUTES = 15;
const MAX_PASSWORD_TRIES = 5;

const refuse = (res, status, code, message, extra) => res.status(status).json({ success: false, message, code, ...extra });

/** POST /api/auth/google/start  Body: { returnTo } */
const startGoogle = (req, res) => {
  if (!isGoogleConfigured()) return refuse(res, 503, "GOOGLE_NOT_CONFIGURED", "Google login is not set up on this server.");
  const { returnTo } = req.body || {};
  if (!isAllowedReturn(returnTo)) return refuse(res, 400, "GOOGLE_RETURN_NOT_ALLOWED", "This address cannot be used for Google login.");
  const secret = randomToken();
  const nonce = randomToken();
  const state = generateGoogleState({ returnTo, nonce, secretHash: sha256(secret) });
  return res.json({ success: true, data: { url: googlePageUrl({ state, nonce }), secret } });
};

/** GET /api/auth/google/callback - opened by Google in the person's browser. */
const googleCallback = async (req, res) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  let state;
  try {
    state = verifyGoogleState(String(req.query.state || ""));
  } catch {
    return res.status(400).type("text").send("This Google login is too old. Please go back to CareOS and try again.");
  }
  const goBack = (params) => res.redirect(302, `${state.returnTo}?${new URLSearchParams(params)}`);
  if (req.query.error || !req.query.code) {
    return goBack({ error: req.query.error === "access_denied" ? "cancelled" : "failed" });
  }
  try {
    const person = await fetchGoogleUser(String(req.query.code), state.nonce);
    const ticket = randomToken();
    await GoogleTicket.create({
      ...person,
      ticketHash: sha256(ticket),
      secretHash: state.secretHash,
      expiresAt: new Date(Date.now() + TICKET_MINUTES * 60 * 1000),
    });
    return goBack({ ticket });
  } catch (error) {
    console.error("Google login failed:", error.message);
    return goBack({ error: "failed" });
  }
};

/** The record behind ticket + secret, or null (wrong, too old, or started on another phone). */
const findGoogleTicket = async (ticket, secret) => {
  if (typeof ticket !== "string" || typeof secret !== "string") return null;
  return GoogleTicket.findOne({ ticketHash: sha256(ticket), secretHash: sha256(secret), expiresAt: { $gt: new Date() } });
};

const expired = (res) => refuse(res, 400, "GOOGLE_LOGIN_EXPIRED", "That took too long. Please try Google login again.");

/** Answers with a session, or with the step that is still missing. */
const answerFor = async (req, res, record) => {
  const user =
    (await User.findOne({ googleId: record.googleId })) || (await User.findOne({ email: record.email }));
  if (!user) return res.json({ success: true, data: { next: "register", name: record.name, email: record.email } });
  if (user.accountStatus !== "active") return inactive(res, user);
  if (user.googleId !== record.googleId) {
    // Emails are not checked at sign up, so somebody else could have made this account. Its password, or a
    // new one by email code, proves that both are the same person.
    if (user.hasPassword && !user.googleId) return res.json({ success: true, data: { next: "link", email: record.email } });
    return refuse(res, 409, "GOOGLE_EMAIL_IN_USE", "Another Google account already uses this email here.");
  }
  user.lastLoginAt = new Date();
  await user.save();
  return sendSession(req, res, user);
};

/** POST /api/auth/google/exchange  Body: { ticket, secret } */
const exchangeGoogle = async (req, res, next) => {
  try {
    const record = await findGoogleTicket(req.body.ticket, req.body.secret);
    return record ? await answerFor(req, res, record) : expired(res);
  } catch (error) {
    return next(error);
  }
};

/** POST /api/auth/google/register  Body: { ticket, secret, name, termsVersion? } */
const registerWithGoogle = async (req, res, next) => {
  try {
    const { ticket, secret, name, termsVersion } = req.body;
    const record = await findGoogleTicket(ticket, secret);
    if (!record) return expired(res);
    try {
      const user = await User.create({
        name,
        email: record.email,
        googleId: record.googleId,
        // Nobody knows this password. "Forgot password" can set a real one.
        passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10),
        hasPassword: false,
        termsVersion: termsVersion || null,
        termsAcceptedAt: termsVersion ? new Date() : null,
        lastLoginAt: new Date(),
      });
      return await sendSession(req, res, user, 201);
    } catch (error) {
      if (error.code !== 11000) throw error;
      // Sent twice on a weak network, or the email got an account a moment ago.
      return await answerFor(req, res, record);
    }
  } catch (error) {
    return next(error);
  }
};

/** POST /api/auth/google/link  Body: { ticket, secret, password } - connect my account that has a password. */
const linkGoogle = async (req, res, next) => {
  try {
    const { ticket, secret, password } = req.body;
    const found = await findGoogleTicket(ticket, secret);
    if (!found) return expired(res);
    // Count the try before checking it, so many tries at once cannot pass the limit.
    const record = await GoogleTicket.findOneAndUpdate(
      { _id: found._id, attempts: { $lt: MAX_PASSWORD_TRIES } },
      { $inc: { attempts: 1 } }
    );
    if (!record) return expired(res);

    const user = await User.findOne({ email: record.email }).select("+passwordHash");
    // Already connected (sent twice on a weak network), or the account is gone.
    if (!user || user.accountStatus !== "active" || !user.hasPassword || user.googleId) return await answerFor(req, res, record);
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      return refuse(res, 400, "PASSWORD_INCORRECT", "The password is not correct.", { field: "password" });
    }
    user.googleId = record.googleId;
    user.lastLoginAt = new Date();
    try {
      await user.save();
    } catch (error) {
      if (error.code !== 11000) throw error;
      return await answerFor(req, res, record);
    }
    return await sendSession(req, res, user);
  } catch (error) {
    return next(error);
  }
};

module.exports = { startGoogle, googleCallback, exchangeGoogle, registerWithGoogle, linkGoogle };
