const crypto = require("crypto");
const { setting, cleanEmail, cleanName } = require("./social.util");

/** Log in with Facebook (OAuth 2.0). The app secret stays on this server. */

// Meta ends each version about two years after it came out: https://developers.facebook.com/docs/graph-api/changelog
const VERSION = "v27.0";
const pageUrl = () => setting("FACEBOOK_DIALOG_URL") || `https://www.facebook.com/${VERSION}/dialog/oauth`; // changed only by tests
const graphUrl = () => setting("FACEBOOK_GRAPH_URL") || `https://graph.facebook.com/${VERSION}`; // changed only by tests

const isFacebookConfigured = () =>
  Boolean(setting("FACEBOOK_APP_ID") && setting("FACEBOOK_APP_SECRET") && setting("FACEBOOK_REDIRECT_URI"));

const facebookPageUrl = ({ state }) =>
  `${pageUrl()}?${new URLSearchParams({
    client_id: setting("FACEBOOK_APP_ID"),
    redirect_uri: setting("FACEBOOK_REDIRECT_URI"),
    response_type: "code",
    scope: "public_profile,email",
    state,
  })}`;

/** Ask Facebook for a token. Returns Facebook's answer, also when it is an error, and the time on Facebook's clock. */
const askFacebook = async (fields) => {
  const response = await fetch(`${graphUrl()}/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: setting("FACEBOOK_APP_ID"),
      client_secret: setting("FACEBOOK_APP_SECRET"),
      ...fields,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  return { ...(await response.json()), date: response.headers.get("date") };
};

/** Who logged in. The email is null when Facebook has none (account made with a phone number) or the person did not share it. */
const fetchFacebookUser = async (code) => {
  const answer = await askFacebook({ code, redirect_uri: setting("FACEBOOK_REDIRECT_URI") });
  if (!answer.access_token) throw new Error(`Facebook refused the code: ${answer.error?.message || "no access_token"}`);

  // Proves that the request comes from this server and not from somebody who found the token.
  // Facebook refuses a time in the future, even by a second, so we use its clock and not ours, and stay a little behind.
  const time = Math.floor((Date.parse(answer.date) || Date.now()) / 1000) - 5;
  const proof = crypto.createHmac("sha256", setting("FACEBOOK_APP_SECRET")).update(`${answer.access_token}|${time}`).digest("hex");
  const query = new URLSearchParams({
    fields: "id,name,email",
    access_token: answer.access_token,
    appsecret_proof: proof,
    appsecret_time: String(time),
  });
  const response = await fetch(`${graphUrl()}/me?${query}`, { signal: AbortSignal.timeout(10_000) });
  const person = await response.json();
  if (typeof person.id !== "string" || !person.id) throw new Error(`Facebook did not say who it is: ${person.error?.message || "no id"}`);
  return {
    personId: person.id,
    email: typeof person.email === "string" && person.email.includes("@") ? cleanEmail(person.email) : null,
    name: cleanName(person.name),
  };
};

module.exports = { isFacebookConfigured, facebookPageUrl, fetchFacebookUser, askFacebook };
