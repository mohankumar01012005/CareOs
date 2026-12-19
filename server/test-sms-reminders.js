/**
 * SMS follow-up for missed doses: node test-sms-reminders.js
 * Uses a fake SMS service and a temporary database (dropped at the end). No real text is sent.
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, {
  EXPO_PUSH_URL: "http://127.0.0.1:5082/push",
  MSG91_SMS_URL: "http://127.0.0.1:5082/sms",
  MSG91_AUTH_KEY: "test-key",
  MSG91_OTP_TEMPLATE_ID: "otp-template",
  MSG91_REMINDER_TEMPLATE_ID: "reminder-template",
  SMS_REMINDER_DAILY_LIMIT: "300",
});

const app = require("./server");
const Medication = require("./src/models/Medication");
const ReminderSms = require("./src/models/ReminderSms");
const User = require("./src/models/User");
const { runMissedDoses } = require("./src/jobs/missedDoses");

const BASE = "http://127.0.0.1:5081/api";
let texts = [];
let smsDown = false;
const outside = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/push") return res.end(JSON.stringify({ data: [] }));
    if (smsDown) return res.end(JSON.stringify({ type: "error", message: "no balance" }));
    texts.push(JSON.parse(body));
    return res.end(JSON.stringify({ type: "success" }));
  });
});
const take = () => texts.splice(0);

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
    body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const must = async (...args) => {
  const r = await call(...args);
  if (r.status >= 300) throw new Error(`${args[0]} ${args[1]}: ${JSON.stringify(r)}`);
  return r;
};
const day = (offset) => new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);
const at = (time) => Date.parse(`${day(-1)}T${time}:00+05:30`);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_smsrem_${Date.now()}` });
  await new Promise((r) => outside.listen(5082, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5081, () => r(s));
  });
  try {
    const reg = await must("POST", "/auth/register", null, { name: "Asha", email: "main@example.com", password: "Test1234" });
    const main = reg.data.tokens.accessToken;
    const made = await must("POST", "/care-circles", main, {
      name: "Papa care", recipient: { fullName: "Ramesh Chandra Venkataraman Iyer Kumar" },
    });
    const circle = `/care-circles/${made.data.careCircle.id}`;
    const join = async (name, role, key) => {
      const invite = await must("POST", `${circle}/invitations`, main, { email: `${key}@example.com`, role });
      const token = invite.data.token || invite.data.invitation.token;
      const r = await must("POST", `/invitations/${token}/accept-and-register`, null, { name, password: "Test1234" });
      return { id: r.data.user.id, token: r.data.tokens.accessToken };
    };
    const ravi = await join("Ravi", "FAMILY_MEMBER", "ravi");
    const doctor = await join("Dr Rao", "PAID_DOCTOR", "doctor");
    const verify = async (token, phone) => {
      await must("POST", "/auth/phone/send-code", null, { phone });
      return must("POST", "/auth/phone/link", token, { phone, code: take().at(-1).recipients[0].otp });
    };

    // Turning it on
    check((await call("GET", "/auth/options")).data.smsReminders === true, "Options: reminders are offered");
    let r = await call("PATCH", "/auth/me", main, { smsReminders: true });
    check(r.status === 409 && r.code === "PHONE_LOGIN_REQUIRED", "Not without a verified number", r);
    r = await call("PATCH", "/auth/me", main, { smsReminders: "yes" });
    check(r.status === 400, "Only true or false", r);
    await verify(main, "9811111111");
    r = await call("PATCH", "/auth/me", main, { smsReminders: true });
    check(r.status === 200 && r.data.user.smsReminders === true, "On with a verified number", r);
    await verify(ravi.token, "9822222222");
    await verify(doctor.token, "9833333333");
    await User.updateOne({ _id: doctor.id }, { smsReminders: true });

    const add = async (name, time) => {
      const m = await must("POST", `${circle}/medications`, main, {
        name, dosage: "5 mg", startDate: day(-20), schedule: [{ slot: "morning", time }],
      });
      const _id = new mongoose.Types.ObjectId(m.data.medication.id);
      await Medication.collection.updateOne({ _id }, { $set: { createdAt: new Date(at("00:00") - 9 * 86400000) } });
      return m.data.medication.id;
    };
    const mark = (id) => must("POST", `${circle}/medications/${id}/doses`, main, { slot: "morning", scheduledDate: day(-1) });
    await mark(await add("Used", "05:00")); // this family marks doses
    const pill = await add("Amlodipine", "08:00");
    take();

    // Timing and people
    r = await runMissedDoses(at("09:00"));
    check(r.alerts === 1 && r.texts === 0 && !take().length, "1 hour late: app alert, no text yet", r);
    r = await runMissedDoses(at("09:30"));
    let sent = take();
    check(r.texts === 1 && sent.length === 1 && sent[0].recipients[0].mobiles === "919811111111",
      "90 minutes late: a text only to the person who turned it on (not Ravi, not the doctor)", sent);
    const [to] = sent[0]?.recipients || [{}];
    check(sent[0]?.template_id === "reminder-template" && to.time === "8:00 AM" && to.patient === "Ramesh Chandra Venkataraman Iy",
      "Template, time, and name cut to 30 characters", sent[0]);
    check(!JSON.stringify(sent).includes("Amlodipine"), "No medicine name in the text");
    await Promise.all([runMissedDoses(at("09:45")), runMissedDoses(at("09:45"))]);
    check(!take().length, "Not sent again");

    const second = await add("Second", "10:00");
    await runMissedDoses(at("11:00"));
    await mark(second);
    r = await runMissedDoses(at("11:30"));
    check(r.texts === 0 && !take().length, "Marked after the app alert: no text", r);

    // Failures and limits
    await mark(pill);
    await add("Third", "12:00");
    smsDown = true;
    r = await runMissedDoses(at("13:30"));
    check(r.texts === 0 && (await ReminderSms.countDocuments()) === 1, "SMS service refuses: nothing counted", r);
    smsDown = false;
    const both = await Promise.all([runMissedDoses(at("13:45")), runMissedDoses(at("13:45"))]);
    check(both[0].texts + both[1].texts === 1 && take().length === 1, "Sent by the next run, once, even with two runs at the same time", both);

    await add("Fourth", "14:00");
    process.env.SMS_REMINDER_DAILY_LIMIT = "2";
    r = await runMissedDoses(at("15:30"));
    check(r.texts === 0 && !take().length, "Limit for the whole server", r);
    process.env.SMS_REMINDER_DAILY_LIMIT = "300";
    const me = await User.findOne({ email: "main@example.com" });
    await ReminderSms.insertMany([1, 2, 3, 4].map((n) => ({ key: `x${n}`, user: me._id })));
    r = await runMissedDoses(at("15:30"));
    check(r.texts === 0 && !take().length, "At most 6 a day for one person", r);
    await ReminderSms.deleteMany({ key: /^x/ });

    // Off
    delete process.env.MSG91_REMINDER_TEMPLATE_ID;
    r = await runMissedDoses(at("15:30"));
    check(r.texts === 0 && (await call("GET", "/auth/options")).data.smsReminders === false, "Without a template: off and not offered", r);
    process.env.MSG91_REMINDER_TEMPLATE_ID = "reminder-template";
    r = await call("DELETE", "/auth/phone/link", main);
    check(r.status === 200 && r.data.user.smsReminders === false, "Phone login off also turns texts off", r);
    r = await runMissedDoses(at("15:30"));
    check(r.texts === 0 && !take().length, "Nobody on: no text", r);
  } catch (error) {
    console.error("Test run stopped:", error);
    failed++;
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
    server.close();
    outside.close();
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
}

run();
