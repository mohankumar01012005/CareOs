/** Checks your Facebook login settings without logging in: node scripts/check-facebook.js */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const { askFacebook, isFacebookConfigured } = require("../src/utils/facebook.util");

const stop = (message) => {
  console.log(message);
  process.exitCode = 1;
};

(async () => {
  if (!isFacebookConfigured()) return stop("FACEBOOK_APP_ID, FACEBOOK_APP_SECRET or FACEBOOK_REDIRECT_URI is missing in server/.env");
  const redirect = process.env.FACEBOOK_REDIRECT_URI.trim();
  if (!/^(https:\/\/[^/]+|http:\/\/localhost(:\d+)?)\/api\/auth\/facebook\/callback$/.test(redirect)) {
    return stop(`FACEBOOK_REDIRECT_URI looks wrong: ${redirect}\nOn this PC it is http://localhost:5000/api/auth/facebook/callback`);
  }
  const { access_token: token, error } = await askFacebook({ grant_type: "client_credentials" });
  if (!token) return stop(`Facebook does not accept this app ID and secret. Copy both again.\nFacebook says: ${error?.message || "something unexpected"}`);
  console.log("Facebook accepts your app ID and secret.");
  if (redirect.startsWith("https:")) {
    console.log(`Make sure this exact line is under "Valid OAuth Redirect URIs" (Facebook Login > Settings):\n  ${redirect}`);
  } else {
    console.log("localhost works while the Facebook app is in development mode, for people with a role in it.");
  }
  return undefined;
})().catch(() => stop("Could not reach Facebook. Check your internet."));
