/**
 * Forgot password test suite: node test-password-reset.js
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
});

const app = require("./server");
const User = require("./src/models/User");
const RefreshToken = require("./src/models/RefreshToken");
const PasswordReset = require("./src/models/PasswordReset");

const BASE = "http://localhost:5097/api/auth";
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
const lastCode = () => bodies(mails.at(-1))[0].match(/^\d{6}(?=\r?$)/m)[0];

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};

const post = async (route, body, token) => {
  const res = await fetch(`${BASE}/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const me = async (token) => {
  const res = await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, ...(await res.json()) };
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_reset_${Date.now()}` });
  await Promise.all([User.init(), RefreshToken.init(), PasswordReset.init()]);
  await new Promise((r) => smtp.listen(SMTP_PORT, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5097, () => r(s));
  });

  const email = "asha@example.com";
  const oldPassword = "OldPass123";
  const newPassword = "NewPass456";
  const allowResend = () => PasswordReset.updateOne({}, { lastSentAt: new Date(Date.now() - 61000) });

  try {
    const reg = await post("register", { name: "Asha <b>Devi</b>", email, password: oldPassword });
    const userId = reg.data.user.id;
    const old = reg.data.tokens;

    let r = await post("forgot-password", { email: "nope" });
    check(r.status === 400 && r.field === "email", "Bad email is refused", r);

    const unknown = await post("forgot-password", { email: "nobody@example.com" });
    check(unknown.status === 200 && mails.length === 0, "Unknown email: 200 and no mail", unknown);

    r = await post("forgot-password", { email: " ASHA@example.com " });
    check(r.status === 200 && mails.length === 1, "Known email: one mail sent", r);
    check(JSON.stringify(r) === JSON.stringify(unknown), "Same answer for known and unknown email", r);
    const code1 = lastCode();
    const [text, html] = bodies(mails[0]);
    check(text.includes("पासवर्ड") && html.includes(code1), "Mail has the code and Hindi text");
    check(!html.includes("<b>") && html.includes("&lt;b&gt;"), "Name is escaped in the mail");

    const stored = await PasswordReset.findOne({ userId }).lean();
    check(!JSON.stringify(stored).includes(code1), "Code is not stored in plain text");

    r = await post("forgot-password", { email });
    check(r.status === 200 && mails.length === 1, "Second request within a minute sends nothing", r);

    const wrong = code1 === "000000" ? "111111" : "000000";
    r = await post("reset-password", { email, code: wrong, password: newPassword });
    check(r.status === 400 && r.code === "RESET_CODE_INVALID", "Wrong code refused", r);
    r = await post("reset-password", { email: "nobody@example.com", code: code1, password: newPassword });
    check(r.code === "RESET_CODE_INVALID", "Unknown email gets the same answer", r);
    r = await post("reset-password", { email, code: code1, password: "short" });
    check(r.status === 400 && r.field === "password", "Weak password refused", r);
    r = await post("reset-password", { email, code: { $ne: null }, password: newPassword });
    check(r.status === 400 && r.field === "code", "Object instead of a code refused", r);

    // 12 wrong guesses at once, then the right code: locked
    await Promise.all(
      Array.from({ length: 12 }, () => post("reset-password", { email, code: wrong, password: newPassword }))
    );
    const locked = await PasswordReset.findOne({ userId });
    check(locked.attempts === 5, "Parallel guesses stop at 5", locked.attempts);
    r = await post("reset-password", { email, code: code1, password: newPassword });
    check(r.code === "RESET_CODE_INVALID", "Right code refused after 5 wrong tries", r);

    // Expired code
    await allowResend();
    await post("forgot-password", { email });
    await PasswordReset.updateOne({ userId }, { codeExpiresAt: new Date(Date.now() - 1000) });
    r = await post("reset-password", { email, code: lastCode(), password: newPassword });
    check(r.code === "RESET_CODE_INVALID", "Expired code refused", r);

    // Two requests at once send one mail
    await allowResend();
    let before = mails.length;
    await Promise.all([post("forgot-password", { email }), post("forgot-password", { email })]);
    check(mails.length === before + 1, "Two requests at once send one mail", mails.length - before);

    // Success. Wait so the old access token is from an earlier second.
    await new Promise((done) => setTimeout(done, 1100));
    const good = { email, code: lastCode(), password: newPassword };
    const both = await Promise.all([post("reset-password", good), post("reset-password", good)]);
    const ok = both.find((x) => x.status === 200);
    check(both.filter((x) => x.status === 200).length === 1, "Code works exactly once", both.map((x) => x.status));
    check(
      ok && ok.data.tokens.accessToken && ok.data.user.email === email && !("passwordChangedAt" in ok.data.user),
      "Reset logs the user in",
      ok
    );
    r = await post("reset-password", good);
    check(r.code === "RESET_CODE_INVALID", "Used code refused", r);

    r = await post("login", { email, password: oldPassword });
    check(r.status === 401, "Old password stops working", r);
    r = await post("login", { email, password: newPassword });
    check(r.status === 200, "New password works", r);

    r = await me(old.accessToken);
    check(r.status === 401 && r.code === "AUTH_TOKEN_EXPIRED", "Old phone: access token stops working", r);
    r = await post("refresh", { refreshToken: old.refreshToken });
    check(r.status === 401 && r.code === "REFRESH_TOKEN_NOT_FOUND", "Old phone: refresh refused", r);
    r = await me(ok.data.tokens.accessToken);
    check(r.status === 200, "New login still works after the old phone tried", r);
    r = await post("refresh", { refreshToken: ok.data.tokens.refreshToken });
    check(r.status === 200, "New login can refresh", r);

    // Failed delivery
    await allowResend();
    rejectMail = true;
    r = await post("forgot-password", { email });
    check(r.status === 503 && r.code === "EMAIL_SEND_FAILED", "Failed mail is reported", r);
    rejectMail = false;
    before = mails.length;
    r = await post("forgot-password", { email });
    check(r.status === 200 && mails.length === before + 1, "Can retry right after a failed mail", r);

    // Daily limit, then a new day
    await PasswordReset.updateOne({ userId }, { sentCount: 10, lastSentAt: new Date(Date.now() - 61000) });
    before = mails.length;
    await post("forgot-password", { email });
    check(mails.length === before, "No more than 10 codes a day");
    await PasswordReset.updateOne({ userId }, { windowEndsAt: new Date(Date.now() - 1000) });
    await post("forgot-password", { email });
    check(mails.length === before + 1, "Works again the next day");

    // Suspended account
    await allowResend();
    await User.updateOne({ _id: userId }, { accountStatus: "suspended" });
    before = mails.length;
    r = await post("forgot-password", { email });
    check(r.status === 200 && mails.length === before, "Suspended account gets no mail", r);

    process.env.SMTP_PASS = "PASTE_YOUR_APP_PASSWORD";
    r = await post("forgot-password", { email });
    check(r.status === 503 && r.code === "EMAIL_NOT_CONFIGURED", "Missing email settings are reported", r);
  } catch (error) {
    console.error("Test run stopped:", error);
    failed++;
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
    server.close();
    smtp.close();
    console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    process.exit(failed ? 1 : 0);
  }
}

run();
