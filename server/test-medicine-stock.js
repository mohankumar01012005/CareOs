/**
 * "Medicine is finishing" messages: node test-medicine-stock.js
 * Uses a fake local push server and a temporary database (dropped at the end). No real push is sent.
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:5102";

const app = require("./server");
const CareCircle = require("./src/models/CareCircle");
const Medication = require("./src/models/Medication");
const Notification = require("./src/models/Notification");
const { runMedicineStock, stockLevel } = require("./src/jobs/medicineStock");

let pushes = [];
const pushServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const messages = JSON.parse(body);
    pushes.push(...messages);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: messages.map(() => ({ status: "ok", id: "1" })) }));
  });
});
const takePushes = () => pushes.splice(0);

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const must = async (method, route, token, body) => {
  const res = await fetch(`http://localhost:5103/api${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${route}: ${JSON.stringify(json)}`);
  return json.data;
};
/** Ten in the morning in India, `n` days from now. */
const morning = (n) => Date.parse(`${new Date(Date.now() + 330 * 60000 + n * 86400000).toISOString().slice(0, 10)}T10:00:00+05:30`);

const med = (left, doses, extra = {}) => ({
  stock: { currentQuantity: left, lowStockThreshold: 10 },
  schedule: doses.map((doseQuantity) => ({ slot: "morning", doseQuantity })),
  ...extra,
});
const level = (...args) => stockLevel(med(...args));

async function run() {
  check(level(12, [1, 1]) === "OK" && level(10, [1, 1]) === "LOW" && level(1, [1, 1]) === "LOW" && level(0, [1]) === "OUT", "Counted in days, not tablets");
  check(level(1, [2]) === "OUT" && level(0.5, [0.5]) === "LOW", "Less than one dose counts as finished; half tablets work");
  check(level(1, [1], { frequency: "weekly" }) === "OK", "A weekly medicine lasts weeks");
  check(level(3, [1], { frequency: "every_other_day" }) === "OK" && level(2, [1], { frequency: "every_other_day" }) === "LOW", "Every other day lasts twice as long");
  check(level(10, [1], { frequency: "as_needed" }) === "LOW" && level(11, [1], { frequency: "as_needed" }) === "OK", "Only when needed: the saved limit is used");

  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_stock_${Date.now()}` });
  await new Promise((r) => pushServer.listen(5102, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5103, () => r(s));
  });
  try {
    const main = (await must("POST", "/auth/register", null, { name: "Asha", email: "main@example.com", password: "Test1234" })).tokens.accessToken;
    const circleId = (await must("POST", "/care-circles", main, { name: "Papa care", recipient: { fullName: "Ramesh" } })).careCircle.id;
    const circle = `/care-circles/${circleId}`;
    const join = async (name, role, key) => {
      const invite = await must("POST", `${circle}/invitations`, main, { email: `${key}@example.com`, role });
      const r = await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name, password: "Test1234" });
      return { id: r.user.id, token: r.tokens.accessToken, device: `ExponentPushToken[${key}]` };
    };
    const family = await join("Meena", "FAMILY_MEMBER", "family");
    const helper = await join("Ravi", "PAID_CARETAKER", "helper");
    const doctor = await join("Dr Rao", "PAID_DOCTOR", "doctor");
    const patient = await join("Ramesh", "FAMILY_MEMBER", "patient");
    const { members } = await must("GET", circle, main);
    await must("PATCH", `${circle}/members/${members.find((m) => m.user.id === patient.id).id}`, main, { role: "CARE_RECEIVER" });
    await must("POST", "/notifications/devices", main, { token: "ExponentPushToken[main]", language: "hi" });
    for (const p of [family, helper, doctor, patient]) await must("POST", "/notifications/devices", p.token, { token: p.device, language: "en" });

    const add = async (name, quantity, extra = {}) =>
      (
        await must("POST", `${circle}/medications`, main, {
          name,
          dosage: "5mg",
          schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }],
          stock: { tracked: true, currentQuantity: quantity },
          ...extra,
        })
      ).medication.id;
    const give = (id, date) => must("POST", `${circle}/medications/${id}/doses`, helper.token, { slot: "morning", scheduledDate: date });
    takePushes();

    const sugar = await add("Metformin", 7);
    await add("Amlodipine", 30);
    await add("Not counted", 0);
    await add("Untracked", 0, { stock: { tracked: false, currentQuantity: 0 } });
    let r = await runMedicineStock(morning(0));
    check(r.alerts === 0 && takePushes().length === 0, "Enough at home, or never counted: nobody is told", r);

    await give(sugar, "2026-01-01");
    await give(sugar, "2026-01-02");
    r = await runMedicineStock(morning(1));
    let sent = takePushes();
    check(r.alerts === 1 && r.people === 3 && sent.map((m) => m.to).sort().join() === ["ExponentPushToken[main]", family.device, helper.device].sort().join(),
      "5 days left: caretaker, family and helper are told; not the patient or the doctor", [r, sent]);
    const english = sent.find((m) => m.to === family.device);
    check(english.body === "Some of Ramesh's medicines need to be bought soon. Open CareOS to see the list.", "English text", english);
    check(sent.find((m) => m.to === "ExponentPushToken[main]").title === "दवाई ख़त्म होने वाली है", "Hindi text", sent);
    check(!/Metformin/.test(JSON.stringify(sent)), "The push does not name the medicine");
    check(english.data.type === "MEDICINE" && english.data.screen === "shopping" && english.data.circleId === circleId, "Tap opens the buying list; older apps open Medicines", english.data);
    const list = (await must("GET", "/notifications?all=1", family.token)).notifications;
    check(list[0].type === "STOCK_LOW" && list[0].data.medicines === "Metformin 5mg" && !list[0].dedupeKey, "The list in the app names only that medicine", list);
    check(!(await must("GET", "/notifications", family.token)).notifications.some((n) => n.type === "STOCK_LOW"), "Very old apps do not get a type they cannot show");

    const same = await Promise.all([runMedicineStock(morning(1)), runMedicineStock(morning(2))]);
    check(same.every((x) => x.people === 0) && takePushes().length === 0, "Told once, not every day", same);

    const { medication } = await must("GET", `${circle}/medications/${sugar}`, main);
    check(medication.editVersion === 0, "The message does not count as an edit of the medicine", medication);

    for (let d = 3; d < 8; d++) await give(sugar, `2026-01-0${d}`);
    r = await runMedicineStock(morning(3));
    check(r.people === 3 && takePushes().length === 3, "Finished: told once more", r);

    await must("PATCH", `${circle}/medications/${sugar}/refill`, main, { quantity: 6 });
    r = await runMedicineStock(morning(4));
    check(r.people === 0 && (await Medication.findById(sugar)).stockLevel === "OK", "Bought more: quiet again", r);
    await give(sugar, "2026-01-08");
    r = await runMedicineStock(morning(5));
    check(r.people === 3 && takePushes().length === 3, "Finishing again later: told again", r);

    await add("New and low", 2);
    await add("Also low", 1);
    const both = await Promise.all([runMedicineStock(morning(6)), runMedicineStock(morning(6))]);
    sent = takePushes();
    check(sent.length === 3 && both[0].people + both[1].people === 3, "Two medicines and two runs at once: still one message each", [both, sent.length]);
    const newest = (await must("GET", "/notifications?all=1", main)).notifications[0];
    check(/New and low/.test(newest.data.medicines) && /Also low/.test(newest.data.medicines), "Both are in it", newest);

    await add("Stopped", 1, {}).then((id) => must("DELETE", `${circle}/medications/${id}`, main));
    await add("Ended", 1, { startDate: "2025-01-01", endDate: "2025-02-01" });
    r = await runMedicineStock(morning(7));
    check(r.people === 0, "Stopped and ended medicines are left out", r);

    const last = await add("Archived family", 1);
    await CareCircle.updateOne({ _id: circleId }, { status: "ARCHIVED" });
    r = await runMedicineStock(morning(8));
    check(r.people === 0 && (await Medication.findById(last)).stockLevel === null, "Archived families get nothing", r);
    check((await Notification.countDocuments({ type: "STOCK_LOW", user: { $in: [doctor.id, patient.id] } })) === 0, "Patient and doctor never got one");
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
