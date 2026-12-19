/**
 * Text messages through MSG91 (https://msg91.com). Indian rules: every text must be an approved
 * template, so we send only the template id and its values.
 * Settings: MSG91_AUTH_KEY, MSG91_OTP_TEMPLATE_ID (login codes) and MSG91_REMINDER_TEMPLATE_ID (missed medicine). Test them: node scripts/check-sms.js <phone>
 */
const { formatClock } = require("./clock.util");

const SMS_TIMEOUT_MS = 15000;

const isSmsConfigured = () => Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID);

/** Reminders need a verified number, so they also need login codes. */
const isReminderSmsConfigured = () => isSmsConfigured() && Boolean(process.env.MSG91_REMINDER_TEMPLATE_ID);

const smsError = (code, message) => Object.assign(new Error(message), { statusCode: 503, code });

/** "98765 43210", "09876543210", "+91-9876543210" → "+919876543210". Null when it is not an Indian mobile number. */
const normalizeIndianMobile = (value) => {
  const match = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(String(value ?? "").replace(/[\s()-]/g, ""));
  return match ? `+91${match[1]}` : null;
};

const sendTemplate = async (templateId, phone, values) => {
  let reason;
  try {
    const response = await fetch(process.env.MSG91_SMS_URL || "https://control.msg91.com/api/v5/flow", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", authkey: process.env.MSG91_AUTH_KEY },
      body: JSON.stringify({
        template_id: templateId,
        short_url: "0",
        recipients: [{ mobiles: phone.replace("+", ""), ...values }],
      }),
      signal: AbortSignal.timeout(SMS_TIMEOUT_MS),
    });
    const answer = await response.json().catch(() => ({}));
    if (response.ok && answer.type !== "error") return;
    reason = `${response.status} ${answer.message || ""}`;
  } catch (error) {
    reason = error.name;
  }
  // Never log the number or the values.
  console.error("SMS not sent:", reason);
  throw smsError("SMS_SEND_FAILED", "The text message could not be sent. Please try again.");
};

/** Send the login code. The template must contain ##otp##. */
const sendLoginCode = async ({ phone, code }) => {
  if (!isSmsConfigured()) throw smsError("SMS_NOT_CONFIGURED", "Phone login is not set up on this server.");
  await sendTemplate(process.env.MSG91_OTP_TEMPLATE_ID, phone, { otp: code });
};

/** Indian rules allow at most 30 characters for each value in a template. */
const MAX_VALUE = 30;

/** "##patient##'s ##time## medicine is not marked as given". No medicine names: a text can be read on a locked phone. */
const sendMissedDoseReminder = ({ phone, patient, time }) =>
  sendTemplate(process.env.MSG91_REMINDER_TEMPLATE_ID, phone, {
    patient: [...patient].slice(0, MAX_VALUE).join(""),
    time: formatClock(time),
  });

module.exports = {
  isReminderSmsConfigured,
  isSmsConfigured,
  normalizeIndianMobile,
  sendLoginCode,
  sendMissedDoseReminder,
  smsError,
};
