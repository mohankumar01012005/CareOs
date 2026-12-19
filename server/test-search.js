/**
 * One search over notes, medicines and documents: node test-search.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";

const app = require("./server");
const CareCircle = require("./src/models/CareCircle");
const CareDocument = require("./src/models/CareDocument");
const CareNote = require("./src/models/CareNote");
const User = require("./src/models/User");

const BASE = "http://localhost:5091/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_search_${Date.now()}` });
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5091, () => r(s));
    });
    const signUp = async (name) =>
      (await must("POST", "/auth/register", null, { name, email: `${name.toLowerCase()}@example.com`, password: "Test1234" })).tokens.accessToken;
    const asha = await signUp("Asha");
    const newCircle = async (token, fullName) =>
      (await must("POST", "/care-circles", token, { name: `${fullName} care`, recipient: { fullName, dateOfBirth: "1950-01-01", gender: "female" } })).careCircle.id;
    const circleId = await newCircle(asha, "Amma");
    const c = `/care-circles/${circleId}`;
    const join = async (name, role) => {
      const invite = await must("POST", `${c}/invitations`, asha, { email: `${name.toLowerCase()}@example.com`, role });
      return (await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name, password: "Test1234" })).tokens.accessToken;
    };
    const meena = await join("Meena", "PAID_CARETAKER");
    const ravi = await join("Ravi", "FAMILY_MEMBER");

    const med = (name, extra) =>
      must("POST", `${c}/medications`, asha, { name, dosage: "500mg", form: "tablet", frequency: "once_daily", schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }], ...extra });
    await med("Metformin", { prescribedBy: { doctorName: "Dr Rao" } });
    await med("Amlodipine");
    const note = async (content) => (await must("POST", `${c}/notes`, meena, { content, category: "GENERAL" })).note;
    await note("Sugar was high, gave metformin late");
    await note("Paid (cash) for the visit");
    await note("दवा के बाद चक्कर आया");
    const hidden = await note("Old metformin note");
    await CareNote.updateOne({ _id: hidden.id }, { isArchived: true });

    const circle = await CareCircle.findById(circleId);
    const idOf = async (name) => (await User.findOne({ email: `${name}@example.com` }))._id;
    const doc = async (title, privacyLevel, by) =>
      CareDocument.collection.insertOne({ careCircle: circle._id, careRecipient: circle.careRecipient, uploadedBy: await idOf(by), title, privacyLevel, category: "LAB_REPORT", isArchived: false, tags: [], createdAt: new Date() });
    await doc("Metformin prescription", "CIRCLE_WIDE", "asha");
    await doc("Metformin bill", "FAMILY_ONLY", "asha");
    await doc("Metformin private paper", "PERSONAL", "ravi");

    const search = (token, q) => must("GET", `${c}/search?q=${encodeURIComponent(q)}`, token);
    const titles = (r) => r.documents.map((d) => d.title).sort();

    let r = await search(asha, "metformin");
    check(r.medications.length === 1 && r.medications[0].name === "Metformin", "finds the medicine, in any letter case", r.medications);
    check(r.notes.length === 1 && r.notes[0].author?.name === "Meena", "finds the note and who wrote it, not deleted notes", r.notes);
    check(titles(r).join() === "Metformin bill,Metformin prescription", "the main caretaker does not see somebody's private paper", titles(r));
    check(titles(await search(meena, "metformin")).join() === "Metformin prescription", "a helper does not see family papers", r);
    check(titles(await search(ravi, "metformin")).length === 3, "Ravi sees the family paper and their own private one");
    check(!JSON.stringify(r).includes("s3") && !JSON.stringify(r).includes("example.com"), "no file addresses or emails in the answer", r);

    check((await search(asha, "late sugar")).notes.length === 1, "words in any order");
    check((await search(asha, "sugar banana")).notes.length === 0, "every word must be there");
    check((await search(asha, "Rao")).medications.length === 1, "finds a medicine by its doctor");
    check((await search(asha, "चक्कर")).notes.length === 1, "finds Hindi words");
    check((await search(asha, "(cash")).notes.length === 1, "a bracket is just a letter");
    check((await search(asha, ".*")).notes.length === 0, "signs are not a secret pattern");

    for (const [path, name] of [["notes", "notes"], ["documents", "documents"], ["tasks", "tasks"], ["medications", "medicines"]]) {
      const list = await call("GET", `${c}/${path}?search=${encodeURIComponent("(")}`, asha);
      check(list.status === 200, `a bracket does not break the ${name} list either`, list);
    }

    const list = await must("GET", `${c}/medications`, asha);
    const metformin = (list.medications || list).find((m) => m.name === "Metformin");
    await must("PATCH", `${c}/medications/${metformin.id}`, asha, { status: "DISCONTINUED" });
    r = await search(asha, "metformin");
    check(r.medications[0]?.status === "DISCONTINUED", "stopped medicines are still found, and marked as stopped", r.medications);

    for (const q of ["", "a", " b ", "x".repeat(81)]) {
      const bad = await call("GET", `${c}/search?q=${encodeURIComponent(q)}`, asha);
      check(bad.status === 400 && bad.code === "VALIDATION_ERROR", `"${q.slice(0, 5)}" (${q.length} letters) is refused`, bad);
    }
    const twice = await call("GET", `${c}/search?q=aa&q=bb`, asha);
    check(twice.status === 400, "two searches at once are refused", twice);
    const stranger = await signUp("Stranger");
    check((await call("GET", `${c}/search?q=metformin`, stranger)).status === 403, "other families cannot search here");
    const other = await newCircle(stranger, "Nana");
    const theirs = await must("GET", `/care-circles/${other}/search?q=metformin`, stranger);
    check(!theirs.notes.length && !theirs.medications.length && !theirs.documents.length, "a search stays inside one family", theirs);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
