/**
 * Checks the email settings in server/.env by sending one real test email.
 *
 *   node scripts/check-email.js                  -> sends to SMTP_USER (your own address)
 *   node scripts/check-email.js someone@mail.com
 */
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const { isEmailConfigured, sendEmail } = require("../src/utils/email.util");

const HELP = {
  EMAIL_NOT_CONFIGURED: "Fill in SMTP_HOST, SMTP_USER and SMTP_PASS in server/.env.",
  EMAIL_SEND_FAILED:
    "EAUTH above = wrong email or app password (a normal Gmail password does not work). ESOCKET / ETIMEDOUT = wrong host or port, or no internet.",
};

async function main() {
  const to = process.argv[2] || (isEmailConfigured() ? process.env.SMTP_USER : "");
  if (isEmailConfigured() && !to.includes("@")) {
    console.error("Give an address to send to: node scripts/check-email.js you@example.com");
    process.exit(1);
  }
  await sendEmail({
    to,
    subject: "CareOS email test",
    text: "CareOS can send emails. Password reset codes will work.",
  });
  console.log("Email sent. Check the inbox (and the spam folder).");
}

main().catch((error) => {
  console.error(`FAILED: ${error.message}\n${HELP[error.code] || ""}`);
  process.exit(1);
});
