/**
 * Sunday's weekly email: who gets it, what is in it, and how to stop it: node test-weekly-email.js
 * Uses a fake local mail server and a temporary database (dropped at the end). No real email is sent.
 */
const net = require("net");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

const SMTP_PORT = 5096;
Object.assign(process.env, {
  SMTP_HOST: "127.0.0.1",
  SMTP_PORT: String(SMTP_PORT),
  SMTP_USER: "careos@example.com",
  SMTP_PASS: "test",
  EMAIL_FROM: "",
  WEB_APP_URL: "https://careos.example.com/",
});

process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";

const app = require("./server");
const User = require("./src/models/User");
const CareNote = require("./src/models/CareNote");
const Notification = require("./src/models/Notification");
const WeeklyEmail = require("./src/models/WeeklyEmail");
const { runWeeklySummary } = require("./src/jobs/weeklySummary");
const { offToken } = require("./src/utils/weeklyEmail.util");

const BASE = "http://localhost:5095/api";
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
const call = async (method, route, token, body) => {
  const res = await fetch(BASE + route, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const must = async (...args) => {
  const r = await call(...args);
  if (r.status >= 300) throw new Error(`${args[1]}: ${JSON.stringify(r)}`);
  return r.data;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_weekly_${Date.now()}` });
  await new Promise((r) => smtp.listen(SMTP_PORT, "127.0.0.1", r));
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5095, () => r(s));
    });
    const asha = (await must("POST", "/auth/register", null, { name: "Asha <b>", email: "asha@example.com", password: "Test1234" })).tokens.accessToken;
    const circleId = (
      await must("POST", "/care-circles", asha, { name: "Family", recipient: { fullName: "Amma & co", dateOfBirth: "1950-01-01", gender: "female" } })
    ).careCircle.id;
    const c = `/care-circles/${circleId}`;
    const join = async (name, role) => {
      const invite = await must("POST", `${c}/invitations`, asha, { email: `${name.toLowerCase()}@example.com`, role });
      return (await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name, password: "Test1234" })).tokens.accessToken;
    };
    const ravi = await join("Ravi", "FAMILY_MEMBER");
    const doctor = await join("Doctor", "PAID_DOCTOR");
    const userOf = (name) => User.findOne({ email: `${name}@example.com` });
    mails.length = 0; // the invites

    check((await must("GET", "/auth/options")).weeklyEmail === true, "the app knows the email can be turned on");
    check((await must("GET", "/auth/me", asha)).user.weeklyEmail === false, "off for a new account");
    const on = (who) => must("PATCH", "/auth/me", who, { weeklyEmail: true });
    check((await on(asha)).user.weeklyEmail === true, "can be turned on");
    await on(doctor);
    check((await call("PATCH", "/auth/me", asha, { weeklyEmail: "yes" })).status === 400, "only true or false");

    let r = await runWeeklySummary();
    check(r.emails === 0 && !mails.length, "no email after a week in which nothing happened", r);

    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    const med = (
      await must("POST", `${c}/medications`, asha, { name: "Secretol", dosage: "5mg", form: "tablet", frequency: "once_daily", schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }, { slot: "night", time: "20:00", doseQuantity: 1 }], stock: { tracked: true, currentQuantity: 4, lowStockThreshold: 5 } })
    ).medication;
    await must("POST", `${c}/medications/${med.id}/doses`, asha, { slot: "morning", scheduledDate: today, status: "TAKEN", quantityTaken: 1 });
    await must("POST", `${c}/medications/${med.id}/doses`, asha, { slot: "night", scheduledDate: today, status: "SKIPPED", skipReason: "Other reason" });
    const task = (await must("POST", `${c}/tasks`, asha, { title: "Private errand", dueDate: today, category: "ERRAND" })).task;
    await must("PATCH", `${c}/tasks/${task.id}/status`, asha, { status: "COMPLETED" });
    await must("POST", `${c}/notes`, ravi, { content: "Very private words", category: "GENERAL", urgency: "URGENT" });
    const old = (await must("POST", `${c}/notes`, ravi, { content: "From last month", category: "GENERAL" })).note;
    await CareNote.collection.updateOne({ _id: new mongoose.Types.ObjectId(old.id) }, { $set: { createdAt: new Date(Date.now() - 20 * 86400000) } });
    await must("POST", `${c}/health/vitals`, asha, { vitalType: "BLOOD_PRESSURE", measurements: { systolic: 187, diastolic: 113 } });
    await Notification.create({ user: (await userOf("asha"))._id, careCircle: circleId, type: "DOSE_MISSED" });

    const both = await Promise.all([runWeeklySummary(), runWeeklySummary()]);
    check(both[0].emails + both[1].emails === 1 && mails.length === 1, "two runs at once send one email", both);
    check(/RCPT|asha@example.com/.test(mails[0]) && /^To: asha@example.com/m.test(mails[0]), "only to the person who turned it on, not to family who did not, nor to the doctor");
    const [text, html] = bodies(mails[0]);
    check(text.includes("1 given, 1 skipped") && text.includes("1 दी गईं"), "medicines given and skipped, in both languages", text);
    check(text.includes("not marked within an hour: 1") && text.includes("running low: 1") && text.includes("Work done: 1"), "late, low stock and work", text);
    check(text.includes("Health readings: 1, not normal: 1") && text.includes("Notes: 1, urgent: 1"), "readings and notes of this week only", text);
    check(!/Secretol|Private errand|private words|187/.test(text + html), "no medicine names, readings, work or notes in the email", text);
    check(html.includes("Amma &amp; co") && html.includes("Asha &lt;b&gt;") && !html.includes("Asha <b>"), "names are shown as text, never as code", html);
    check(/^List-Unsubscribe:\s+</m.test(mails[0]) && /^List-Unsubscribe-Post: /m.test(mails[0]), "mail programs get an unsubscribe button");

    await runWeeklySummary();
    check(mails.length === 1, "not again the same day");
    await runWeeklySummary(Date.now() + 7 * 86400000 - 3600000);
    check(mails.length === 2, "again the next Sunday", mails.length);

    await WeeklyEmail.deleteMany({});
    rejectMail = true;
    r = await runWeeklySummary();
    check(r.emails === 0 && (await WeeklyEmail.countDocuments()) === 0, "a failed email is tried again by the next run", r);
    rejectMail = false;
    process.env.WEEKLY_EMAIL_LIMIT = "1";
    await on(ravi);
    r = await runWeeklySummary();
    check(r.emails === 1, "stops at the daily limit", r);
    delete process.env.WEEKLY_EMAIL_LIMIT;
    check((await runWeeklySummary()).emails === 1, "and the next run sends the rest");

    const id = String((await userOf("asha"))._id);
    const link = /https:\/\/careos\.example\.com\/api(\/auth\/weekly-email\/off\S+)/.exec(text)[1];
    const open = (method, route) => fetch(BASE + route, { method });
    let page = await open("GET", link);
    check(page.status === 200 && (await page.text()).includes("<form") && (await userOf("asha")).weeklyEmail, "opening the link only asks");
    page = await open("POST", link);
    check(page.status === 200 && !(await userOf("asha")).weeklyEmail, "the button turns it off, without logging in");
    const raviId = String((await userOf("ravi"))._id);
    for (const bad of [`u=${raviId}&t=${offToken(id)}`, `u=${raviId}&t=x`, `u=${raviId}`, "u=x&t=y", ""]) {
      page = await open("POST", `/auth/weekly-email/off?${bad}`);
      check(page.status === 400 && (await userOf("ravi")).weeklyEmail, `a wrong link changes nothing (${bad.length} letters)`, page.status);
    }

    await User.updateOne({ email: "ravi@example.com" }, { email: `${raviId}@phone.careos.invalid` });
    await WeeklyEmail.deleteMany({});
    check((await runWeeklySummary()).emails === 0, "never to the made-up address of a phone account");
    await must("PATCH", "/auth/me", ravi, { weeklyEmail: false });
    check((await call("PATCH", "/auth/me", ravi, { weeklyEmail: true })).code === "EMAIL_REQUIRED", "a phone account cannot turn it on");

    process.env.SMTP_HOST = "";
    check((await must("GET", "/auth/options")).weeklyEmail === false, "hidden when the server cannot send emails");
    check((await runWeeklySummary()).people === 0, "and the job does nothing");
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
    smtp.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
