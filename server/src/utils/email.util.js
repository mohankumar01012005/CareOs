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

const sendEmail = async ({ to, subject, text, html, headers }) => {
  assertEmailConfigured();
  const from = setting("EMAIL_FROM") || `CareOS <${setting("SMTP_USER")}>`;
  try {
    await getTransporter().sendMail({ from, to, subject, text, html, headers });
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

const INVITE_ROLE_LABELS = {
  SUB_CARETAKER: { en: "Second caretaker", hi: "दूसरे देखभालकर्ता" },
  FAMILY_MEMBER: { en: "Family", hi: "परिवार" },
  PAID_DOCTOR: { en: "Doctor", hi: "डॉक्टर" },
  PAID_CARETAKER: { en: "Helper", hi: "सहायक" },
};

// Names come from users: one line, not too long (subject lines and greetings).
const oneLine = (value, max = 60) => String(value || "").replace(/\s+/g, " ").trim().slice(0, max);

const formatInviteDate = (date) =>
  new Date(date).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/**
 * Invite to a care circle, English and Hindi together. The link is the only way in; it works once.
 * logoUrl: the app logo served by the website (small PNG), shown next to "CareOS".
 */
const sendInvitationEmail = ({ to, inviterName, circleName, role, link, expiresAt, logoUrl }) => {
  const inviter = oneLine(inviterName) || "Your family";
  const circle = oneLine(circleName, 80);
  const label = INVITE_ROLE_LABELS[role] || INVITE_ROLE_LABELS.FAMILY_MEMBER;
  const until = formatInviteDate(expiresAt);

  const en = `${inviter} has invited you to help care for "${circle}" on CareOS, as ${label.en}.`;
  const hi = `${inviter} ने आपको CareOS पर "${circle}" की देखभाल में मदद के लिए बुलाया है (${label.hi})।`;
  const enHow = `Tap the button below to join. It works until ${until}, only once, and only with this email address.`;
  const hiHow = `जुड़ने के लिए नीचे का बटन दबाएँ। यह ${until} तक, सिर्फ़ एक बार और सिर्फ़ इसी ईमेल से चलेगा।`;
  const enSafe = "If you do not know this person, ignore this email.";
  const hiSafe = "अगर आप इन्हें नहीं जानते, तो इस ईमेल को छोड़ दें।";

  return sendEmail({
    to,
    subject: `${inviter} invited you to CareOS / CareOS पर निमंत्रण`,
    text: `Namaste,\n\n${en}\n${hi}\n\n${enHow}\n${hiHow}\n\nJoin / जुड़ें: ${link}\n\n${enSafe}\n${hiSafe}\n\nCareOS`,
    html: `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#FBF7F0;font-family:Arial,sans-serif;color:#222;font-size:17px;line-height:1.5">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #E6DCCB;border-radius:12px;padding:24px">
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#0F6B5C">${logoUrl ? `<img src="${escapeHtml(logoUrl)}" width="48" height="48" alt="" style="width:48px;height:48px;border:0;border-radius:12px;vertical-align:middle;margin-right:10px">` : ""}<span style="vertical-align:middle">CareOS</span></p>
<p style="margin:0 0 16px">Namaste,</p>
<p style="margin:0">${escapeHtml(en)}</p>
<p style="margin:0 0 16px">${escapeHtml(hi)}</p>
<p style="margin:0 0 20px;text-align:center"><a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 28px;background:#0F6B5C;color:#fff;border-radius:12px;font-weight:bold;font-size:18px;text-decoration:none">Join / जुड़ें</a></p>
<p style="margin:0">${escapeHtml(enHow)}</p>
<p style="margin:0 0 16px">${escapeHtml(hiHow)}</p>
<p style="margin:0 0 16px;font-size:14px;color:#555;word-break:break-all">${escapeHtml(link)}</p>
<p style="margin:0;font-size:15px;color:#555">${enSafe}<br>${hiSafe}</p>
</div></body></html>`,
  });
};

/** Each line of a patient's week: icon, English, Hindi. Lines with nothing to say are left out. */
const weekLines = (w) =>
  [
    (w.given || w.skipped) && ["💊", `Medicines: ${w.given} given, ${w.skipped} skipped`, `दवाएँ: ${w.given} दी गईं, ${w.skipped} छोड़ी गईं`],
    w.late && ["⏰", `Medicine times not marked within an hour: ${w.late}`, `दवा का समय जो एक घंटे में दर्ज नहीं हुआ: ${w.late}`],
    w.low && ["📦", `Medicines running low: ${w.low}`, `जो दवाएँ ख़त्म होने वाली हैं: ${w.low}`],
    w.tasks && ["✅", `Work done: ${w.tasks}`, `पूरे हुए काम: ${w.tasks}`],
    w.readings && ["❤️", `Health readings: ${w.readings}, not normal: ${w.notNormal}`, `सेहत की रीडिंग: ${w.readings}, सामान्य नहीं: ${w.notNormal}`],
    w.notes && ["📝", `Notes: ${w.notes}, urgent: ${w.urgent}`, `नोट्स: ${w.notes}, ज़रूरी: ${w.urgent}`],
  ].filter(Boolean);

/** Sunday's numbers, English and Hindi together. weeks: one entry per patient (jobs/weeklySummary.js). */
const sendWeeklySummary = ({ to, name, weeks, openUrl, offUrl, logoUrl }) => {
  const hello = `Namaste ${oneLine(name)},`;
  const en = "This is how the last 7 days went. Open CareOS to see more.";
  const hi = "पिछले 7 दिन ऐसे रहे। और देखने के लिए CareOS खोलें।";
  const why = "You get this every Sunday because you turned it on. / आपने यह ईमेल चालू किया है, इसलिए हर रविवार आता है।";
  const blocks = weeks.map((w) => ({ patient: oneLine(w.patient), lines: weekLines(w) }));

  return sendEmail({
    to,
    subject: "CareOS: your week / आपका हफ़्ता",
    headers: { "List-Unsubscribe": `<${offUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    text: `${hello}\n\n${en}\n${hi}\n\n${blocks
      .map((b) => `${b.patient}\n${b.lines.map(([, e, h]) => `- ${e}\n  ${h}`).join("\n")}`)
      .join("\n\n")}\n\n${openUrl}\n\n${why}\nStop these emails / ईमेल बंद करें: ${offUrl}\n\nCareOS`,
    html: `<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#FBF7F0;font-family:Arial,sans-serif;color:#222;font-size:17px;line-height:1.5">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #E6DCCB;border-radius:12px;padding:24px">
<p style="margin:0 0 16px;font-size:20px;font-weight:bold;color:#0F6B5C"><img src="${escapeHtml(logoUrl)}" width="48" height="48" alt="" style="width:48px;height:48px;border:0;border-radius:12px;vertical-align:middle;margin-right:10px"><span style="vertical-align:middle">CareOS</span></p>
<p style="margin:0 0 16px">${escapeHtml(hello)}</p>
<p style="margin:0">${en}</p>
<p style="margin:0 0 16px">${hi}</p>
${blocks
  .map(
    (b) => `<div style="margin:0 0 16px;padding:16px;background:#E7F2EF;border-radius:12px">
<p style="margin:0 0 8px;font-size:19px;font-weight:bold">${escapeHtml(b.patient)}</p>
${b.lines.map(([icon, e, h]) => `<p style="margin:0 0 8px">${icon} ${e}<br><span style="font-size:15px;color:#444">${h}</span></p>`).join("\n")}
</div>`
  )
  .join("\n")}
<p style="margin:0 0 20px;text-align:center"><a href="${escapeHtml(openUrl)}" style="display:inline-block;padding:14px 28px;background:#0F6B5C;color:#fff;border-radius:12px;font-weight:bold;font-size:18px;text-decoration:none">Open CareOS / खोलें</a></p>
<p style="margin:0;font-size:15px;color:#555">${why}<br><a href="${escapeHtml(offUrl)}" style="color:#0F6B5C">Stop these emails / ईमेल बंद करें</a></p>
</div></body></html>`,
  });
};

module.exports = {
  assertEmailConfigured,
  isEmailConfigured,
  sendEmail,
  sendInvitationEmail,
  sendPasswordResetCode,
  sendWeeklySummary,
};
