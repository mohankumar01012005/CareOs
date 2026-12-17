const nodemailer = require("nodemailer");

/**
 * Email sending over SMTP (Gmail with an app password, Amazon SES, Resend, ...).
 * Settings: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM. Check them: node scripts/check-email.js
 */

// Unfilled .env placeholders ("PASTE_...") count as not set.
const setting = (name) => {
  const value = (process.env[name] || "").trim();
  return value.startsWith("PASTE_") ? "" : value;
};

const isEmailConfigured = () =>
  Boolean(setting("SMTP_HOST") && setting("SMTP_USER") && setting("SMTP_PASS"));

const emailError = (code, message) => Object.assign(new Error(message), { statusCode: 503, code });

const assertEmailConfigured = () => {
  if (!isEmailConfigured()) {
    throw emailError("EMAIL_NOT_CONFIGURED", "Email sending is not set up on the server.");
  }
};

let transporter = null;

const getTransporter = () => {
  if (!transporter) {
    const port = Number(setting("SMTP_PORT")) || 587;
    const host = setting("SMTP_HOST");
    const isLocal = host === "localhost" || host === "127.0.0.1";
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      // Never send the password or the code unencrypted (a local test server is the only exception).
      requireTLS: port !== 465 && !isLocal,
      // Google shows app passwords in groups of four; the spaces are not part of the password.
      auth: {
        user: setting("SMTP_USER"),
        pass: host.endsWith("gmail.com") ? setting("SMTP_PASS").replace(/\s/g, "") : setting("SMTP_PASS"),
      },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
  }
  return transporter;
};

const sendEmail = async ({ to, subject, text, html }) => {
  assertEmailConfigured();
  const from = setting("EMAIL_FROM") || `CareOS <${setting("SMTP_USER")}>`;
  try {
    await getTransporter().sendMail({ from, to, subject, text, html });
  } catch (error) {
    // Error codes only: the full SMTP reply can contain the recipient's address.
    console.error("Email sending failed:", error.code || error.name, error.responseCode || "");
    throw emailError("EMAIL_SEND_FAILED", "Could not send the email. Please try again.");
  }
};

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

/** English and Hindi together, because the server does not know the user's language. */
const sendPasswordResetCode = ({ to, name, code, minutes }) => {
  const en = `Type this code in CareOS to set a new password. It works for ${minutes} minutes.`;
  const hi = `नया पासवर्ड बनाने के लिए यह कोड CareOS में लिखें। यह ${minutes} मिनट तक चलेगा।`;
  const enSafe = "Do not share this code with anyone. If you did not ask for it, ignore this email.";
  const hiSafe = "यह कोड किसी को न बताएँ। अगर आपने यह नहीं माँगा, तो इस ईमेल को छोड़ दें।";

  return sendEmail({
    to,
    subject: "CareOS password code / पासवर्ड कोड",
    text: `Namaste ${name},\n\n${code}\n\n${en}\n${hi}\n\n${enSafe}\n${hiSafe}\n\nCareOS`,
    html: `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#FBF7F0;font-family:Arial,sans-serif;color:#222;font-size:17px;line-height:1.5">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #E6DCCB;border-radius:12px;padding:24px">
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#0F6B5C">CareOS</p>
<p style="margin:0 0 16px">Namaste ${escapeHtml(name)},</p>
<p style="margin:0 0 16px;padding:16px;background:#E7F2EF;border-radius:12px;text-align:center;font-size:34px;font-weight:bold;letter-spacing:6px">${code}</p>
<p style="margin:0">${en}</p>
<p style="margin:0 0 16px">${hi}</p>
<p style="margin:0;font-size:15px;color:#555">${enSafe}<br>${hiSafe}</p>
</div></body></html>`,
  });
};

module.exports = { assertEmailConfigured, isEmailConfigured, sendEmail, sendPasswordResetCode };
