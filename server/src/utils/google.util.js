const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { webUrl } = require("./webUrl.util");

/** Log in with Google (OAuth 2.0 / OpenID Connect). The client secret stays on this server. */

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const setting = (name) => (process.env[name] || "").trim();
const tokenUrl = () => setting("GOOGLE_TOKEN_URL") || "https://oauth2.googleapis.com/token"; // changed only by tests

const isGoogleConfigured = () =>
  Boolean(setting("GOOGLE_CLIENT_ID") && setting("GOOGLE_CLIENT_SECRET") && setting("GOOGLE_REDIRECT_URI"));

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");

/** Only our own app and website may get the answer. Expo Go's exp:// links work on a developer's server only. */
const isAllowedReturn = (url) => {
  if (typeof url !== "string") return false;
  if (/^careosmobile:\/\/\/?google-login$/.test(url)) return true;
  if (process.env.NODE_ENV !== "production" && /^exps?:\/\/[\w.:-]+\/--\/google-login$/.test(url)) return true;
  const sites = [webUrl(), (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/+$/, "")];
  return sites.some((site) => site && url === `${site}/google-login`);
};

const googlePageUrl = ({ state, nonce }) =>
  `${AUTH_URL}?${new URLSearchParams({
    client_id: setting("GOOGLE_CLIENT_ID"),
    redirect_uri: setting("GOOGLE_REDIRECT_URI"),
    response_type: "code",
    scope: "openid email profile",
    // Family phones are shared: always let the person choose the account.
    prompt: "select_account",
    state,
    nonce,
  })}`;

/** Ask Google for tokens. Returns Google's answer, also when it is an error. */
const askGoogle = async (code) => {
  const response = await fetch(tokenUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: setting("GOOGLE_CLIENT_ID"),
      client_secret: setting("GOOGLE_CLIENT_SECRET"),
      redirect_uri: setting("GOOGLE_REDIRECT_URI"),
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(10_000),
  });
  return response.json();
};

/**
 * Who logged in. The ID token comes straight from Google over https, so (as OpenID Connect allows) its
 * signature is not checked again; everything it says is.
 */
const fetchGoogleUser = async (code, nonce) => {
  const answer = await askGoogle(code);
  if (!answer.id_token) throw new Error(`Google refused the code: ${answer.error || "no id_token"}`);
  const claims = jwt.decode(answer.id_token);
  const ok =
    claims &&
    ["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) &&
    claims.aud === setting("GOOGLE_CLIENT_ID") &&
    claims.exp * 1000 > Date.now() - 60_000 &&
    claims.nonce === nonce &&
    typeof claims.sub === "string" &&
    claims.sub;
  if (!ok) throw new Error("Google's ID token is not for this login");
  if (!claims.email || claims.email_verified !== true) throw new Error("This Google account has no verified email");
  return {
    googleId: claims.sub,
    // Saved the same way as emails typed at sign up.
    email: claims.email.trim().toLowerCase().replace(/@googlemail\.com$/, "@gmail.com"),
    name: String(claims.name || "").trim().slice(0, 100),
  };
};

module.exports = { isGoogleConfigured, isAllowedReturn, googlePageUrl, fetchGoogleUser, askGoogle, sha256, randomToken };
