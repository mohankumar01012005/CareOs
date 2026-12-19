/** Sends one real test SMS with your MSG91 settings: node scripts/check-sms.js 9876543210 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const { isSmsConfigured, normalizeIndianMobile, sendLoginCode } = require("../src/utils/sms.util");

const phone = normalizeIndianMobile(process.argv[2]);
if (!phone) {
  console.log("Give your own Indian mobile number: node scripts/check-sms.js 9876543210");
  process.exit(1);
}
if (!isSmsConfigured()) {
  console.log("MSG91_AUTH_KEY or MSG91_OTP_TEMPLATE_ID is missing in server/.env");
  process.exit(1);
}
sendLoginCode({ phone, code: "123456" }).then(
  () => console.log("MSG91 accepted the message. A text with code 123456 should arrive within a minute."),
  () => {
    console.log("Not sent (reason above). Check the auth key, and that the template is approved and contains ##otp##.");
    process.exitCode = 1;
  }
);
