const crypto = require("crypto");
const { webUrl } = require("./webUrl.util");

/** What log in with Google and with Facebook have in common. */

/** A setting from .env, without the spaces that copying often adds. */
const setting = (name) => (process.env[name] || "").trim();

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");

/** Only our own app and website may get the answer, on the page "<provider>-login". Expo Go's exp:// links work on a developer's server only. */
const isAllowedReturn = (provider, url) => {
  if (typeof url !== "string") return false;
  const page = `${provider}-login`;
  if (url === `careosmobile://${page}` || url === `careosmobile:///${page}`) return true;
  if (process.env.NODE_ENV !== "production" && /^exps?:\/\/[\w.:-]+\/--\/[a-z-]+$/.test(url) && url.endsWith(`/--/${page}`)) return true;
  const sites = [webUrl(), (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/+$/, "")];
  return sites.some((site) => site && url === `${site}/${page}`);
};

/** Saved the same way as emails typed at sign up. */
const cleanEmail = (email) => email.trim().toLowerCase().replace(/@googlemail\.com$/, "@gmail.com");
const cleanName = (name) => String(name || "").trim().slice(0, 100);

module.exports = { setting, sha256, randomToken, isAllowedReturn, cleanEmail, cleanName };
