const crypto = require("crypto");

/** Proof in the "stop these emails" link, so it works without logging in but only for that person's own emails. */
const offToken = (userId) => crypto.createHmac("sha256", process.env.JWT_ACCESS_SECRET).update(`weekly-email-off|${userId}`).digest("hex");

const isOffToken = (userId, token) => {
  const given = Buffer.from(String(token));
  const right = Buffer.from(offToken(userId));
  return given.length === right.length && crypto.timingSafeEqual(given, right);
};

module.exports = { offToken, isOffToken };
