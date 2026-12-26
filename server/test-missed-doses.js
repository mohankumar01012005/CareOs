/**
 * Missed dose alerts: node test-missed-doses.js
 * Uses a fake local push server and a temporary database (dropped at the end). No real push is sent.
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:5092";

const app = require("./server");
const CareCircle = require("./src/models/CareCircle");
const DoseLog = require("./src/models/DoseLog");
const Medication = require("./src/models/Medication");
const Notification = require("./src/models/Notification");
const { runMissedDoses } = require("./src/jobs/missedDoses");

const BASE = "http://localhost:5093/api";
let pushes = [];
let pushDown = false;
const pushServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (pushDown) return req.socket.destroy();
    const messages = JSON.parse(body);
    pushes.push(...messages);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: messages.map(() => ({ status: "ok", id: "1" })) }));
  });
});
const takePushes = () => {
  const taken = pushes;
  pushes = [];
  return taken;
};

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const must = async (method, route, token, body) => {
  const res = await fetch(BASE + route, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${route}: ${JSON.stringify(json)}`);
  return json;
};

/** Indian time on a fixed recent day, so results do not depend on when the test runs. */
const day = (offset) => new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);
const D = day(-2);
const NEXT = day(-1);
const at = (time, date = D) => Date.parse(`${date}T${time}:00+05:30`);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_missed_${Date.now()}` });
  await new Promise((r) => pushServer.listen(5092, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5093, () => r(s));
  });

  try {
    const reg = await must("POST", "/auth/register", null, { name: "Asha", email: "main@example.com", password: "Test1234" });
    const main = { token: reg.data.tokens.accessToken, device: "ExponentPushToken[main]" };
    const made = await must("POST", "/care-circles", main.token, { name: "Papa care", recipient: { fullName: "Ramesh" } });
    const circleId = made.data.careCircle.id;
    const circle = `/care-circles/${circleId}`;
    const join = async (name, role, key) => {
      const invite = await must("POST", `${circle}/invitations`, main.token, { email: `${key}@example.com`, role });
      const token = invite.data.token || invite.data.invitation.token;
      const r = await must("POST", `/invitations/${token}/accept-and-register`, null, { name, password: "Test1234" });
      return { id: r.data.user.id, token: r.data.tokens.accessToken, device: `ExponentPushToken[${key}]` };
    };
    const family = await join("Meena", "FAMILY_MEMBER", "family");
    const helper = await join("Ravi", "PAID_CARETAKER", "helper");
    const doctor = await join("Dr Rao", "PAID_DOCTOR", "doctor");
    const patient = await join("Ramesh", "FAMILY_MEMBER", "patient");
    const members = (await must("GET", circle, main.token)).data.members;
    await must("PATCH", `${circle}/members/${members.find((m) => m.user.id === patient.id).id}`, main.token, { role: "CARE_RECEIVER" });
    for (const p of [main, family, helper, doctor, patient])
      await must("POST", "/notifications/devices", p.token, { token: p.device, language: p === main ? "hi" : "en" });

    /** createdAt cannot be set through the API, so it is moved back directly. */
    const addMedicine = async (name, schedule, extra = {}, created = at("00:00", day(-20))) => {
      const r = await must("POST", `${circle}/medications`, main.token, {
        name, dosage: "5 mg", startDate: day(-20), schedule, ...extra,
      });
      const id = r.data.medication.id;
      await Medication.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(created) } });
      return id;
    };
    const mark = (id, slot, date, body = {}) =>
      must("POST", `${circle}/medications/${id}/doses`, helper.token, { slot, scheduledDate: date, ...body });
    const stop = () => Medication.updateMany({}, { status: "DISCONTINUED" });
    takePushes();

    // A family that has never marked a dose
    const bp = await addMedicine("Amlodipine", [{ slot: "morning", time: "08:00" }]);
    let r = await runMissedDoses(at("09:30"));
    check(r.alerts === 0 && takePushes().length === 0, "Family that does not mark doses gets no alerts", r);
    await mark(bp, "morning", day(-3));

    // Timing
    r = await runMissedDoses(at("08:59"));
    check(r.alerts === 0, "59 minutes late: no alert yet", r);
    const sugar = await addMedicine("Metformin", [{ slot: "morning", time: "8:00" }, { slot: "night" }]);
    r = await runMissedDoses(at("09:00"));
    let sent = takePushes();
    check(sent.every((m) => m.channelId === "dose_missed"), "Uses the missed-medicine channel (long vibration)", sent.map((m) => m.channelId));
    check(r.alerts === 1 && sent.map((m) => m.to).sort().join() === [family.device, helper.device, main.device].sort().join(),
      "1 hour late: one alert for both medicines, to family and helper, not patient or doctor", sent);
    const english = sent.find((m) => m.to === family.device);
    check(english.body === "Ramesh's 8:00 AM medicine is not marked as given yet. Please check.", "English text", english);
    check(sent.find((m) => m.to === main.device).body.includes("8:00 AM की दवा"), "Hindi text", sent);
    check(!/Amlodipine|Metformin/.test(JSON.stringify(sent)), "Push does not contain medicine names");
    check(english.data.type === "MEDICINE" && english.data.circleId === circleId && english.data.id, "Tap opens the Medicines screen", english.data);

    // Repeats
    r = await runMissedDoses(at("09:15"));
    check(r.people === 0 && takePushes().length === 0, "Next run does not alert again", r);
    await Notification.deleteOne({ type: "DOSE_MISSED", user: family.id });
    r = await runMissedDoses(at("09:30"));
    sent = takePushes();
    check(r.people === 1 && sent.length === 1 && sent[0].to === family.device, "Only a person not told yet is told", sent);

    // List
    const all = (await must("GET", "/notifications?all=1", main.token)).data;
    const missed = all.notifications.find((n) => n.type === "DOSE_MISSED");
    check(missed?.data.time === "08:00" && missed.data.medicines === "Amlodipine 5 mg, Metformin 5 mg" && !missed.dedupeKey, "List entry has time and medicine names", missed);
    const old = (await must("GET", "/notifications", main.token)).data;
    check(old.notifications.length > 0 && !old.notifications.some((n) => n.type === "DOSE_MISSED") && old.unreadCount === all.unreadCount - 1,
      "Older app versions do not receive the new type", old);

    // Default time, marked doses, midnight
    r = await runMissedDoses(at("21:30"));
    check(r.alerts === 1 && takePushes().some((m) => m.body.includes("8:30 PM")), "Medicine without exact time uses the usual time", r);
    await mark(bp, "morning", NEXT);
    await mark(sugar, "morning", NEXT, { status: "SKIPPED", skipReason: "Vomiting" });
    r = await runMissedDoses(at("09:30", NEXT));
    check(r.alerts === 0, "Given and skipped doses do not alert", r);
    await stop();
    await addMedicine("Late pill", [{ slot: "night", time: "23:30" }]);
    r = await runMissedDoses(at("00:45", NEXT));
    check(r.alerts === 1 && takePushes().some((m) => m.body.includes("11:30 PM")), "A late evening dose alerts after midnight", r);

    // Doses that must stay quiet
    const quiet = async (name, schedule, extra, created) => {
      await stop();
      await addMedicine(name, schedule, extra, created);
      const result = await runMissedDoses(at("13:30"));
      check(result.alerts === 0 && takePushes().length === 0, name, result);
    };
    const noon = [{ slot: "afternoon", time: "12:00" }];
    await quiet("Added after its time had passed", noon, {}, at("12:30"));
    await quiet("Starts tomorrow", noon, { startDate: NEXT });
    await quiet("Ended yesterday", noon, { endDate: day(-3) });
    await quiet("As needed", [{ slot: "as_needed" }]);
    await quiet("Weekly medicine", noon, { frequency: "weekly" });
    await quiet("More than 4 hours late", [{ slot: "morning", time: "09:30" }]);
    await stop();
    r = await runMissedDoses(at("09:30"));
    check(r.alerts === 0, "Stopped medicines do not alert", r);

    // Two runs at once, push service down, archived family
    await addMedicine("Evening pill", [{ slot: "evening", time: "18:00" }]);
    const both = await Promise.all([runMissedDoses(at("19:10")), runMissedDoses(at("19:10"))]);
    sent = takePushes();
    check(both[0].people + both[1].people === 3 && sent.length === 3, "Two runs at once still alert each person once", [both, sent.length]);
    await addMedicine("Tea time pill", [{ slot: "evening", time: "16:00" }]);
    pushDown = true;
    r = await runMissedDoses(at("17:10"));
    pushDown = false;
    check(r.people === 3, "Push service down: list entries are still saved", r);
    await addMedicine("Last pill", [{ slot: "evening", time: "15:00" }]);
    await CareCircle.updateOne({ _id: circleId }, { status: "ARCHIVED" });
    r = await runMissedDoses(at("16:05"));
    check(r.alerts === 0, "Archived family gets no alerts", r);
    await CareCircle.updateOne({ _id: circleId }, { status: "ACTIVE" });
    await DoseLog.collection.updateMany({}, { $set: { createdAt: new Date(at("10:00", day(-12))) } });
    r = await runMissedDoses(at("16:05"));
    check(r.alerts === 0, "Alerts stop when nobody has marked a dose for a week", r);
  } catch (error) {
    console.error("Test run stopped:", error);
    failed++;
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
    server.close();
    pushServer.close();
    console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    process.exit(failed ? 1 : 0);
  }
}

run();
