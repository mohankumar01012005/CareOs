/**
 * Invite email test suite: node test-invitation-email.js
 * Uses a fake local mail server and a temporary database (dropped at the end). No real email is sent.
 */
const net = require("net");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

const SMTP_PORT = 5098;
Object.assign(process.env, {
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: String(SMTP_PORT),
  SMTP_USER: "careos@example.com",
  SMTP_PASS: "test",
  EMAIL_FROM: "",
  WEB_APP_URL: "https://careos.example.com/",
});

const app = require("./server");
const User = require("./src/models/User");
const CareCircleInvitation = require("./src/models/CareCircleInvitation");

const BASE = "http://localhost:5097/api";
const mails = [];
let rejectMail = false;

// Just enough SMTP for nodemailer to log in and deliver.
const smtp = net.createServer((socket) => {
  let buffer = "";
  let inData = false;
  const reply = (line) => socket.write(`${line}\r\n`);
  socket.on("error", () => {});
  reply("220 test");
  socket.on("data", (chunk) => {
    buffer += chunk;
    for (;;) {
      const end = inData ? buffer.indexOf("\r\n.\r\n") : buffer.indexOf("\r\n");
      if (end < 0) return;
      const part = buffer.slice(0, end);
      buffer = buffer.slice(end + (inData ? 5 : 2));
      if (inData) {
        inData = false;
        mails.push(part);
        reply("250 ok");
      } else if (/^EHLO/i.test(part)) socket.write("250-test\r\n250 AUTH PLAIN\r\n");
      else if (/^AUTH/i.test(part)) reply("235 ok");
      else if (/^RCPT/i.test(part)) reply(rejectMail ? "550 no" : "250 ok");
      else if (/^DATA/i.test(part)) {
        inData = true;
        reply("354 go");
      } else if (/^QUIT/i.test(part)) socket.end("221 bye\r\n");
      else reply("250 ok");
    }
  });
});

const decode = (encoding, body) => {
  if (/base64/i.test(encoding)) return Buffer.from(body, "base64").toString("utf8");
  if (!/quoted-printable/i.test(encoding)) return body;
  const bytes = body
    .replace(/=\r\n/g, "")
    .replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, "latin1").toString("utf8");
};
const bodies = (mail) =>
  [...mail.matchAll(/Content-Transfer-Encoding: (\S+)[\s\S]*?\r\n\r\n([\s\S]*?)(?=\r\n--|$)/g)].map((m) =>
    decode(m[1], m[2])
  );

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};

const call = async (method, route, body, token) => {
  const res = await fetch(`${BASE}/${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
};
const subject = (mail) => (mail.match(/^Subject: (.*(?:\r\n[ \t].*)*)/m) || [])[1] || "";

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_invmail_${Date.now()}` });
  await Promise.all([User.init(), CareCircleInvitation.init()]);
  await new Promise((r) => smtp.listen(SMTP_PORT, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5097, () => r(s));
  });

  const errors = [];
  const realError = console.error;
  console.error = (...args) => {
    errors.push(args.join(" "));
    realError(...args);
  };

  try {
    const reg = await call("POST", "auth/register", { name: "Asha <b>Devi</b>", email: "asha@example.com", password: "Pass1234" });
    const token = reg.data.tokens.accessToken;
    const circle = await call(
      "POST",
      "care-circles",
      { name: "Sharma <i>Family</i>", recipient: { fullName: "Ramesh Sharma" } },
      token
    );
    const circleId = circle.data.careCircle.id;
    const invite = (email, role = "FAMILY_MEMBER") =>
      call("POST", `care-circles/${circleId}/invitations`, { email, role }, token);

    // 1. Sent
    let r = await invite(" Ravi@Example.com ", "PAID_CARETAKER");
    check(r.status === 201 && r.data.emailSent === true && r.data.emailStatus === "SENT", "Invite created and emailed", r);
    check(mails.length === 1, "Exactly one email", mails.length);
    const mail = mails[0] || "";
    const [text, html] = bodies(mail);
    const link = `https://careos.example.com/invite/${r.data.token}`;
    check(/^To: ravi@example\.com/m.test(mail), "Sent to the invited address (lower case)");
    check(text.includes(link) && html.includes(`href="${link}"`), "Email has the invite link with no double slash", text);
    check(text.includes("Helper") && text.includes("सहायक"), "Role in simple words, English and Hindi");
    check(text.includes("जुड़ने") && text.includes("Ramesh") === false, "Hindi text, and no patient name beyond the circle name");
    check(!html.includes("<b>") && !html.includes("<i>") && html.includes("&lt;b&gt;"), "Names are escaped in the email");
    check(html.includes('<img src="https://careos.example.com/email-logo.png" width="48" height="48"'), "Email shows the app logo from the website");
    check(!/[\r\n]/.test(subject(mail).replace(/\r\n[ \t]/g, "")), "Subject is one line", subject(mail));
    const saved = await CareCircleInvitation.findById(r.data.invitation.id).lean();
    check(saved.emailSentAt instanceof Date, "Send time saved on the invite");
    const preview = await call("GET", `invitations/${r.data.token}`);
    check(preview.status === 200 && preview.data.valid, "Link token opens the invite", preview);

    // 2. Already a member: no email
    r = await invite("asha@example.com");
    check(r.status === 409 && mails.length === 1, "Existing member: refused, no email", r);

    // 3. No web address, or an unsafe one: invite works, no email
    for (const url of ["", "http://evil.example.com", "javascript:alert(1)"]) {
      process.env.WEB_APP_URL = url;
      r = await invite("meena@example.com");
      check(
        r.status === 201 && r.data.emailStatus === "NOT_CONFIGURED" && mails.length === 1,
        `WEB_APP_URL "${url}": invite created, not emailed`,
        r
      );
    }
    process.env.WEB_APP_URL = "http://localhost:5173";
    r = await invite("meena@example.com");
    check(r.data.emailStatus === "SENT" && bodies(mails.at(-1))[0].includes("http://localhost:5173/invite/"), "Local web address works for testing", r);

    // 4. Mail server refuses: invite still works
    rejectMail = true;
    r = await invite("kiran@example.com");
    rejectMail = false;
    check(r.status === 201 && r.data.emailSent === false && r.data.emailStatus === "FAILED", "Mail refused: invite still created", r);
    const failedInvite = await CareCircleInvitation.findById(r.data.invitation.id).lean();
    check(failedInvite.emailSentAt === null, "Failed email is not counted as sent");
    check(!errors.some((e) => e.includes("kiran@example.com")), "Address not written to the logs", errors);

    // 5. Daily limit per circle
    const sent = await CareCircleInvitation.countDocuments({ emailSentAt: { $ne: null } });
    const fill = Array.from({ length: 20 - sent }, (_, i) => ({
      careCircle: circleId,
      invitedBy: reg.data.user.id,
      email: `fill${i}@example.com`,
      role: "FAMILY_MEMBER",
      tokenHash: `hash${i}`,
      expiresAt: new Date(Date.now() + 3600e3),
      emailSentAt: new Date(),
    }));
    await CareCircleInvitation.insertMany(fill);
    const before = mails.length;
    r = await invite("last@example.com");
    check(r.status === 201 && r.data.emailStatus === "LIMIT" && mails.length === before, "21st email in a day is not sent", r);
    await CareCircleInvitation.updateMany({}, { emailSentAt: new Date(Date.now() - 25 * 3600e3) });
    r = await invite("last@example.com");
    check(r.data.emailStatus === "SENT", "Next day: emails again", r);

    // 6. Not configured at all
    const pass = process.env.SMTP_PASS;
    process.env.SMTP_PASS = "";
    r = await invite("nosmtp@example.com");
    process.env.SMTP_PASS = pass;
    check(r.status === 201 && r.data.emailStatus === "NOT_CONFIGURED", "No email settings: invite created, not emailed", r);
  } finally {
    console.error = realError;
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
    smtp.close();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch(async (error) => {
  console.error(error);
  await mongoose.connection.dropDatabase().catch(() => {});
  process.exit(1);
});
