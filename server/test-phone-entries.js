/**
 * Entries made on a phone without internet and sent later, maybe twice: node test-phone-entries.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";

const app = require("./server");
const CareNote = require("./src/models/CareNote");
const CareTask = require("./src/models/CareTask");
const DoseLog = require("./src/models/DoseLog");
const Medication = require("./src/models/Medication");
const Notification = require("./src/models/Notification");
const SymptomLog = require("./src/models/SymptomLog");
const VitalReading = require("./src/models/VitalReading");

const BASE = "http://localhost:5089/api";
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
  return r;
};
const newId = () => new mongoose.Types.ObjectId().toString();
const twoHoursAgo = new Date(Date.now() - 2 * 3600e3).toISOString();
const tomorrow = new Date(Date.now() + 24 * 3600e3).toISOString();
const sameTime = (a, b) => new Date(a).getTime() === new Date(b).getTime();
const isNow = (t) => Math.abs(Date.now() - new Date(t).getTime()) < 60e3;

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_phone_${Date.now()}` });
  let server;
  try {
    await DoseLog.init();
    server = await new Promise((r) => {
      const s = app.listen(5089, () => r(s));
    });
    const register = async (name, email) =>
      (await must("POST", "/auth/register", null, { name, email, password: "Test1234" })).data;
    const asha = (await register("Asha", "a@example.com")).tokens.accessToken;
    const circleId = (
      await must("POST", "/care-circles", asha, {
        name: "Family",
        recipient: { fullName: "Amma", dateOfBirth: "1950-01-01", gender: "female" },
      })
    ).data.careCircle.id;
    const c = `/care-circles/${circleId}`;
    const invite = (await must("POST", `${c}/invitations`, asha, { email: "r@example.com", role: "FAMILY_MEMBER" })).data;
    const raviData = (
      await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name: "Ravi", password: "Test1234" })
    ).data;
    const ravi = raviData.tokens.accessToken;
    const raviId = raviData.user.id;

    // Same entry sent twice: once after another, and at the same moment.
    const twice = async (name, Model, route, body, pick, alertType) => {
      const id = newId();
      const before = alertType ? await Notification.countDocuments({ type: alertType }) : 0;
      const first = await call("POST", route, asha, { id, ...body });
      const again = await call("POST", route, asha, { id, ...body });
      check(first.status === 201 && pick(first).id === id, `${name}: saved with the phone's id`, first);
      check(again.status < 300 && pick(again).id === id, `${name}: sending it again succeeds`, again);
      const other = newId();
      const race = await Promise.all([1, 2, 3].map(() => call("POST", route, asha, { id: other, ...body })));
      check(race.every((r) => r.status < 300), `${name}: three at the same moment all succeed`, race.map((r) => r.status));
      check((await Model.countDocuments({ _id: { $in: [id, other] } })) === 2 && (await Model.countDocuments()) === 2, `${name}: nothing saved twice`);
      if (alertType) {
        const told = (await Notification.countDocuments({ type: alertType })) - before;
        check(told === 2, `${name}: the family is told once per entry`, told);
      }
      return pick(first);
    };

    const note = await twice("Note", CareNote, `${c}/notes`, { content: "Fell in the bathroom", urgency: "URGENT", writtenAt: twoHoursAgo }, (r) => r.data.note, "NOTE_URGENT");
    check(sameTime(note.createdAt, twoHoursAgo), "Note: shows when it was written, not when it was sent", note.createdAt);
    const vital = await twice("Reading", VitalReading, `${c}/health/vitals`, { vitalType: "BLOOD_PRESSURE", measurements: { systolic: 190, diastolic: 112 }, recordedAt: twoHoursAgo }, (r) => r.vitalReading, "VITAL_ABNORMAL");
    check(sameTime(vital.recordedAt, twoHoursAgo), "Reading: keeps the time it was taken");
    await twice("Symptom", SymptomLog, `${c}/health/symptoms`, { symptomCategory: "FEVER", symptomName: "Fever", onsetTime: twoHoursAgo }, (r) => r.symptomLog);
    const task = await twice("Task", CareTask, `${c}/tasks`, { title: "Buy tablets", dueDate: "2026-12-01", assignedTo: raviId }, (r) => r.data.task, "TASK_ASSIGNED");

    // Doses: stock must go down once.
    const med = (
      await must("POST", `${c}/medications`, asha, {
        name: "Metformin",
        dosage: "500 mg",
        schedule: [{ slot: "morning", time: "08:00" }, { slot: "night", time: "20:30" }],
        stock: { tracked: true, currentQuantity: 20 },
      })
    ).data.medication.id;
    const doses = `${c}/medications/${med}/doses`;
    const stock = async () => (await Medication.findById(med)).stock.currentQuantity;
    const dose = { id: newId(), slot: "morning", scheduledDate: "2026-12-01", status: "TAKEN", administeredAt: twoHoursAgo };
    const d1 = await call("POST", doses, asha, dose);
    const d2 = await call("POST", doses, asha, dose);
    check(d1.status === 201 && d2.status === 200 && d2.data.doseLog.id === dose.id, "Dose: sending it again succeeds", d2);
    check(sameTime(d1.data.doseLog.administeredAt, twoHoursAgo), "Dose: keeps the time it was given");
    check((await stock()) === 19, "Dose: stock goes down once", await stock());
    const late = await call("POST", doses, ravi, { ...dose, id: newId() });
    check(late.status === 409 && late.code === "DOSE_ALREADY_LOGGED", "Dose: given by someone else already is still refused", late);
    const stolen = await call("POST", doses, ravi, dose);
    check(stolen.status === 409, "Dose: another person's id does not count as sent before", stolen);
    const raceDose = { ...dose, id: newId(), slot: "night" };
    const race = await Promise.all([1, 2, 3, 4].map(() => call("POST", doses, asha, raceDose)));
    check(race.every((r) => r.status < 300) && (await stock()) === 18, "Dose: four at the same moment succeed, stock down once", [race.map((r) => r.status), await stock()]);

    const skipped = await must("POST", doses, asha, { id: newId(), slot: "morning", scheduledDate: "2026-12-02", status: "SKIPPED", skipReason: "Nausea" });
    const given = await must("PATCH", `${c}/medications/doses/${skipped.data.doseLog.id}`, asha, { status: "TAKEN", administeredAt: twoHoursAgo });
    check(sameTime(given.data.doseLog.administeredAt, twoHoursAgo), "Give now: keeps the time it was given");

    // Tasks marked done.
    const status = (token, body) => must("PATCH", `${c}/tasks/${task.id}/status`, token, body);
    const done = (await status(asha, { status: "COMPLETED", completedAt: twoHoursAgo })).data.task;
    check(sameTime(done.completedAt, twoHoursAgo), "Task done: keeps the time it was done");
    const doneAgain = (await status(ravi, { status: "COMPLETED" })).data.task;
    check(doneAgain.completedBy.name === "Asha" && sameTime(doneAgain.completedAt, twoHoursAgo), "Task done twice: the first person keeps the credit", doneAgain);
    const reopened = (await status(ravi, { status: "PENDING" })).data.task;
    check(!reopened.completedBy, "Task can be opened again");

    // Wrong input.
    const future = await must("POST", `${c}/health/vitals`, asha, { vitalType: "WEIGHT", measurements: { weight: 60 }, recordedAt: tomorrow });
    check(isNow(future.vitalReading.recordedAt), "A phone clock that is ahead never saves a time in the future", future.vitalReading.recordedAt);
    const badId = await call("POST", `${c}/notes`, asha, { id: "abc", content: "Hello" });
    check(badId.status === 400 && badId.field === "id", "A wrong id is refused", badId);
    const badTime = await call("POST", `${c}/notes`, asha, { content: "Hello", writtenAt: "yesterday" });
    check(badTime.status === 400 && badTime.field === "writtenAt", "A wrong time is refused", badTime);
    const taken = await call("POST", `${c}/notes`, ravi, { id: note.id, content: "Not mine" });
    check(taken.status >= 400 && !taken.data && (await CareNote.findById(note.id)).content === "Fell in the bathroom", "Another person's id is refused and shows nothing", taken);
    const plain = await must("POST", `${c}/notes`, asha, { content: "Older app without an id" });
    check(isNow(plain.data.note.createdAt), "Older apps still work");
  } finally {
    if (server) server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
