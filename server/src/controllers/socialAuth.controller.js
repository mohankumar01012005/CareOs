const crypto = require("crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const SocialTicket = require("../models/SocialTicket");
const { generateSocialState, verifySocialState } = require("../utils/token.util");
const { isAllowedReturn, sha256, randomToken } = require("../utils/social.util");
const { isGoogleConfigured, googlePageUrl, fetchGoogleUser } = require("../utils/google.util");
const { isFacebookConfigured, facebookPageUrl, fetchFacebookUser } = require("../utils/facebook.util");
const { sendSession, inactive } = require("./phoneAuth.controller");

/**
 * Log in with Google or Facebook, for the app and the website:
 * 1. start     - the phone gets the page of Google / Facebook and a secret, which it keeps.
 * 2. callback  - Google / Facebook sends the browser here; we send it on to the app with a ticket.
 * 3. exchange  - the phone shows ticket + secret and is logged in, or has to do one more step:
 *                register (new person) or link (the email already has an account with a password).
 */

const TICKET_MINUTES = 15;
const MAX_PASSWORD_TRIES = 5;

/** `idField` is where the User keeps the person's number at this company; error codes start with `code`. */
const PROVIDERS = {
  google: { name: "Google", code: "GOOGLE", idField: "googleId", isConfigured: isGoogleConfigured, pageUrl: googlePageUrl, fetchUser: fetchGoogleUser },
  facebook: { name: "Facebook", code: "FACEBOOK", idField: "facebookId", isConfigured: isFacebookConfigured, pageUrl: facebookPageUrl, fetchUser: fetchFacebookUser },
};

const refuse = (res, status, code, message, extra) => res.status(status).json({ success: false, message, code, ...extra });

const socialLogin = (key) => {
  const { name: company, code: CODE, idField, isConfigured, pageUrl, fetchUser } = PROVIDERS[key];

  /** POST /api/auth/<provider>/start  Body: { returnTo } */
  const start = (req, res) => {
    if (!isConfigured()) return refuse(res, 503, `${CODE}_NOT_CONFIGURED`, `${company} login is not set up on this server.`);
    const { returnTo } = req.body || {};
    if (!isAllowedReturn(key, returnTo)) return refuse(res, 400, `${CODE}_RETURN_NOT_ALLOWED`, `This address cannot be used for ${company} login.`);
    const secret = randomToken();
    const nonce = randomToken();
    const state = generateSocialState(key, { returnTo, nonce, secretHash: sha256(secret) });
    return res.json({ success: true, data: { url: pageUrl({ state, nonce }), secret } });
  };

  /** GET /api/auth/<provider>/callback - opened by Google / Facebook in the person's browser. */
  const callback = async (req, res) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    let state;
    try {
      state = verifySocialState(key, String(req.query.state || ""));
    } catch {
      return res.status(400).type("text").send(`This ${company} login is too old. Please go back to CareOS and try again.`);
    }
    const goBack = (params) => res.redirect(302, `${state.returnTo}?${new URLSearchParams(params)}`);
    if (req.query.error || !req.query.code) {
      return goBack({ error: req.query.error === "access_denied" ? "cancelled" : "failed" });
    }
    try {
      const person = await fetchUser(String(req.query.code), state.nonce);
      const ticket = randomToken();
      await SocialTicket.create({
        ...person,
        provider: key,
        ticketHash: sha256(ticket),
        secretHash: state.secretHash,
        expiresAt: new Date(Date.now() + TICKET_MINUTES * 60 * 1000),
      });
      return goBack({ ticket });
    } catch (error) {
      console.error(`${company} login failed:`, error.message);
      return goBack({ error: "failed" });
    }
  };

  /** The record behind ticket + secret, or null (wrong, too old, or started on another phone). */
  const findTicket = async (ticket, secret) => {
    if (typeof ticket !== "string" || typeof secret !== "string") return null;
    return SocialTicket.findOne({ provider: key, ticketHash: sha256(ticket), secretHash: sha256(secret), expiresAt: { $gt: new Date() } });
  };

  const expired = (res) => refuse(res, 400, `${CODE}_LOGIN_EXPIRED`, `That took too long. Please try ${company} login again.`);

  /** Answers with a session, or with the step that is still missing. */
  const answerFor = async (req, res, record) => {
    const user =
      (await User.findOne({ [idField]: record.personId })) || (record.email ? await User.findOne({ email: record.email }) : null);
    if (!user) return res.json({ success: true, data: { next: "register", name: record.name, email: record.email } });
    if (user.accountStatus !== "active") return inactive(res, user);
    if (user[idField] !== record.personId) {
      if (user[idField]) return refuse(res, 409, `${CODE}_EMAIL_IN_USE`, `Another ${company} account already uses this email here.`);
      // Emails are not checked at sign up, so somebody else could have made this account. Its password, or a
      // new one by email code, proves that both are the same person.
      if (user.hasPassword) return res.json({ success: true, data: { next: "link", email: record.email } });
      const used = Object.values(PROVIDERS).find((p) => user[p.idField]);
      return refuse(res, 409, "USE_OTHER_LOGIN", `You already have an account with this email. Please log in with ${used?.name || "your phone number"}.`, {
        data: { provider: used?.name || null },
      });
    }
    user.lastLoginAt = new Date();
    await user.save();
    return sendSession(req, res, user);
  };

  /** POST /api/auth/<provider>/exchange  Body: { ticket, secret } */
  const exchange = async (req, res, next) => {
    try {
      const record = await findTicket(req.body.ticket, req.body.secret);
      return record ? await answerFor(req, res, record) : expired(res);
    } catch (error) {
      return next(error);
    }
  };

  /** POST /api/auth/<provider>/register  Body: { ticket, secret, name, termsVersion? } */
  const register = async (req, res, next) => {
    try {
      const { ticket, secret, name, termsVersion } = req.body;
      const record = await findTicket(ticket, secret);
      if (!record) return expired(res);
      const _id = new mongoose.Types.ObjectId();
      try {
        const user = await User.create({
          _id,
          name,
          email: record.email || User.placeholderEmail(_id),
          [idField]: record.personId,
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

  /** POST /api/auth/<provider>/link  Body: { ticket, secret, password } - connect my account that has a password. */
  const link = async (req, res, next) => {
    try {
      const { ticket, secret, password } = req.body;
      const found = await findTicket(ticket, secret);
      if (!found) return expired(res);
      // Count the try before checking it, so many tries at once cannot pass the limit.
      const record = await SocialTicket.findOneAndUpdate(
        { _id: found._id, attempts: { $lt: MAX_PASSWORD_TRIES } },
        { $inc: { attempts: 1 } }
      );
      if (!record) return expired(res);

      const user = record.email ? await User.findOne({ email: record.email }).select("+passwordHash") : null;
      // Already connected (sent twice on a weak network), or the account is gone.
      if (!user || user.accountStatus !== "active" || !user.hasPassword || user[idField]) return await answerFor(req, res, record);
      if (!(await bcrypt.compare(password, user.passwordHash))) {
        return refuse(res, 400, "PASSWORD_INCORRECT", "The password is not correct.", { field: "password" });
      }
      user[idField] = record.personId;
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

  return { start, callback, exchange, register, link };
};

/** The company this account logs in with and a matching new login, for deleting an account without a password; null without a ticket. */
const socialProof = async (user, body) => {
  for (const [key, { name, code, idField }] of Object.entries(PROVIDERS)) {
    const ticket = body[`${key}Ticket`];
    if (!ticket) continue;
    const ok = Boolean(
      user[idField] &&
        (await SocialTicket.exists({
          provider: key,
          ticketHash: sha256(ticket),
          secretHash: sha256(body[`${key}Secret`]),
          personId: user[idField],
          expiresAt: { $gt: new Date() },
        }))
    );
    return { ok, name, code: `${code}_ACCOUNT_WRONG` };
  }
  return null;
};

/** Deletes what is left of this person's logins at Google and Facebook. */
const forgetSocialLogins = async (user) => {
  for (const [key, { idField }] of Object.entries(PROVIDERS)) {
    if (user[idField]) await SocialTicket.deleteMany({ provider: key, personId: user[idField] });
    user[idField] = undefined;
  }
};

module.exports = { google: socialLogin("google"), facebook: socialLogin("facebook"), socialProof, forgetSocialLogins };
