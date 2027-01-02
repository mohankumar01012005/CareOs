const jwt = require("jsonwebtoken");
const crypto = require("crypto");

const JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET || "careos_default_access_jwt_secret_change_in_production";
const JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || "careos_default_refresh_jwt_secret_change_in_production";

const ACCESS_TOKEN_EXPIRES_IN = process.env.ACCESS_TOKEN_EXPIRES_IN || "15m";
const REFRESH_TOKEN_EXPIRES_IN = process.env.REFRESH_TOKEN_EXPIRES_IN || "7d";

/**
 * Generates a short-lived access token with minimal identity payload and unique jti.
 * Sensitive data and circle roles are deliberately omitted from the JWT payload.
 */
const generateAccessToken = (user) => {
  return jwt.sign(
    {
      sub: user._id ? user._id.toString() : user.id,
      email: user.email,
      jti: crypto.randomUUID(),
      type: "access",
    },
    JWT_ACCESS_SECRET,
    {
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    }
  );
};

/**
 * Generates a long-lived refresh token with unique jti nonce to prevent collisions.
 */
const generateRefreshToken = (user) => {
  return jwt.sign(
    {
      sub: user._id ? user._id.toString() : user.id,
      jti: crypto.randomUUID(),
      type: "refresh",
    },
    JWT_REFRESH_SECRET,
    {
      expiresIn: REFRESH_TOKEN_EXPIRES_IN,
    }
  );
};

/**
 * Verifies and decodes an access token.
 */
const verifyAccessToken = (token) => {
  return jwt.verify(token, JWT_ACCESS_SECRET);
};

/**
 * Verifies and decodes a refresh token.
 */
const verifyRefreshToken = (token) => {
  return jwt.verify(token, JWT_REFRESH_SECRET);
};

/** Its own key: a slip can never be used to log in, and a login token is not a slip. */
const RECEIVED_KEY = crypto.createHmac("sha256", JWT_ACCESS_SECRET).update("chat-received").digest();

/**
 * Goes with the push of a chat message. The phone gives it back when the push arrives, also while the app is closed
 * and nobody is logged in there. Alone it can only say "this person's phone got this chat up to this time".
 */
const chatReceivedToken = ({ circleId, userId, chat, chatId, messageId, upTo }) =>
  jwt.sign({ circleId: String(circleId), userId: String(userId), chat, chatId, messageId: String(messageId), upTo: upTo.getTime() }, RECEIVED_KEY, { expiresIn: "30d" });

const readChatReceivedToken = (token) => jwt.verify(token, RECEIVED_KEY, { algorithms: ["HS256"] });

/** Goes with the push of a call: "this person's phone rings" or "they do not take this call". It cannot answer. */
const CALL_KEY = crypto.createHmac("sha256", JWT_ACCESS_SECRET).update("call-ringing").digest();
const callToken = ({ callId, userId }) => jwt.sign({ callId: String(callId), userId: String(userId) }, CALL_KEY, { expiresIn: "10m" });
const readCallToken = (token) => jwt.verify(token, CALL_KEY, { algorithms: ["HS256"] });

/**
 * A phone gets this when it registers for push, and keeps it. Together with a slip it may read that one message for its
 * notification and answer it. Pushes go through Expo and Google; this never does, so a push alone is not enough.
 */
const deviceKey = (pushToken, userId) => crypto.createHmac("sha256", JWT_ACCESS_SECRET).update(`push-device|${pushToken}|${userId}`).digest("hex");

const isDeviceKey = (key, pushToken, userId) => {
  if (typeof key !== "string" || typeof pushToken !== "string") return false;
  const given = Buffer.from(key);
  const right = Buffer.from(deviceKey(pushToken, userId));
  return given.length === right.length && crypto.timingSafeEqual(given, right);
};

/**
 * Helper to calculate expiry date for refresh token storage.
 */
const getRefreshTokenExpiryDate = () => {
  const days = parseInt(REFRESH_TOKEN_EXPIRES_IN, 10) || 7;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
};

/**
 * Keyed hash for a 6-digit password reset code. A plain hash of so few digits could be reversed by
 * anyone who reads the database; this one also needs the server secret.
 */
const hashResetCode = (userId, code) =>
  crypto
    .createHmac("sha256", JWT_REFRESH_SECRET)
    .update(`password-reset:${userId}:${code}`)
    .digest("hex");

/** The same for a login code sent to a phone. */
const hashPhoneCode = (phone, code) =>
  crypto.createHmac("sha256", JWT_REFRESH_SECRET).update(`phone-login:${phone}:${code}`).digest("hex");

/** Proof that a new person owns this number, while they type their name. */
const generatePhoneSignupToken = (phone) =>
  jwt.sign({ phone, type: "phone-signup" }, JWT_ACCESS_SECRET, { expiresIn: "30m" });

const verifyPhoneSignupToken = (token) => {
  const decoded = jwt.verify(token, JWT_ACCESS_SECRET);
  if (decoded.type !== "phone-signup") throw new Error("Wrong token type");
  return decoded.phone;
};

/** Travels through Google or Facebook and back: where to return to, and which phone started. */
const generateSocialState = (provider, data) => jwt.sign({ ...data, type: `${provider}-state` }, JWT_ACCESS_SECRET, { expiresIn: "15m" });

const verifySocialState = (provider, token) => {
  const decoded = jwt.verify(token, JWT_ACCESS_SECRET);
  if (decoded.type !== `${provider}-state`) throw new Error("Wrong token type");
  return decoded;
};

module.exports = {
  callToken,
  readCallToken,
  chatReceivedToken,
  readChatReceivedToken,
  deviceKey,
  isDeviceKey,
  generateSocialState,
  verifySocialState,
  hashPhoneCode,
  generatePhoneSignupToken,
  verifyPhoneSignupToken,
  hashResetCode,
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  getRefreshTokenExpiryDate,
  ACCESS_TOKEN_EXPIRES_IN,
  REFRESH_TOKEN_EXPIRES_IN,
};
