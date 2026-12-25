/** Checks your Google login settings without logging in: node scripts/check-google.js */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const { askGoogle, isGoogleConfigured } = require("../src/utils/google.util");

const stop = (message) => {
  console.log(message);
  process.exitCode = 1;
};

(async () => {
  if (!isGoogleConfigured()) return stop("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET or GOOGLE_REDIRECT_URI is missing in server/.env");
  const redirect = process.env.GOOGLE_REDIRECT_URI.trim();
  if (!/^(https:\/\/[^/]+|http:\/\/localhost(:\d+)?)\/api\/auth\/google\/callback$/.test(redirect)) {
    return stop(`GOOGLE_REDIRECT_URI looks wrong: ${redirect}\nOn this PC it is http://localhost:5000/api/auth/google/callback`);
  }
  // A made-up code: Google first checks the ID and secret, then complains about the code.
  const { error } = await askGoogle("4/made-up-code");
  if (error === "invalid_grant") {
    console.log("Google accepts your client ID and secret.");
    console.log(`Make sure this exact line is under "Authorized redirect URIs" in Google Cloud:\n  ${redirect}`);
    return undefined;
  }
  if (error === "invalid_client") return stop("Google does not know this client ID and secret. Copy both again.");
  if (error === "redirect_uri_mismatch") return stop(`Add this line under "Authorized redirect URIs" in Google Cloud:\n  ${redirect}`);
  return stop(`Google answered: ${error || "something unexpected"}`);
})().catch(() => stop("Could not reach Google. Check your internet."));
