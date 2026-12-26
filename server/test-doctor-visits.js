/**
 * Doctor visits: plan, tick off, ask, result, papers, reminders: node test-doctor-visits.js
 * Uses a fake local push server and a temporary database (dropped at the end). No real push is sent.
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { EXPO_PUSH_URL: "http://127.0.0.1:5104", USE_MOCK_S3: "true", WEB_APP_URL: "" });

const app = require("./server");
const CareDocument = require("./src/models/CareDocument");
const DoctorVisit = require("./src/models/DoctorVisit");
const { runDoctorVisits } = require("./src/jobs/doctorVisits");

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
const call = async (method, route, token, body) => {
  const form = body instanceof FormData;
  const res = await fetch(`http://localhost:5105/api${route}`, {
    method,
    headers: { ...(!form && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: form ? body : body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
const must = async (...args) => {
  const r = await call(...args);
  if (r.status >= 300) throw new Error(`${args[0]} ${args[1]}: ${JSON.stringify(r)}`);
  return r.data;
};
const DAY = "2027-03-10";
const at = (date, time) => Date.parse(`${date}T${time}:00+05:30`);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_visits_${Date.now()}` });
  await new Promise((r) => pushServer.listen(5104, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5105, () => r(s));
  });
  try {
    const signUp = async (name, key) => (await must("POST", "/auth/register", null, { name, email: `${key}@example.com`, password: "Test1234" })).tokens.accessToken;
    const main = await signUp("Asha", "main");
    const stranger = await signUp("Other", "other");
    const circleId = (await must("POST", "/care-circles", main, { name: "Papa care", recipient: { fullName: "Ramesh" } })).careCircle.id;
    const otherCircle = (await must("POST", "/care-circles", stranger, { name: "Other", recipient: { fullName: "Sita" } })).careCircle.id;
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
    const visits = `${circle}/visits`;
    const changes = async () => (await must("GET", `${circle}/changes`, helper.token)).changes.visits;

    // Planning
    const plan = {
      id: "a".repeat(24),
      doctorName: " Dr. Verma ",
      place: "City Hospital",
      date: DAY,
      time: "10:30",
      companion: family.id,
      carry: [{ key: "REPORTS" }, { text: "Old X-ray" }],
      questions: [{ text: "Can the sugar tablet be reduced?", addedBy: helper.id }],
    };
    const before = await changes();
    let r = await call("POST", visits, main, plan);
    let visit = r.data?.visit;
    check(r.status === 201 && visit.doctorName === "Dr. Verma" && visit.status === "PLANNED" && visit.companion.name === "Meena", "Visit saved", r);
    check(visit.questions[0].addedBy.name === "Asha", "A question cannot be put in someone else's name", visit.questions);
    check((await changes()) > before, "Open apps of the family are told");
    r = await call("POST", visits, main, plan);
    check(r.data?.visit.id === visit.id && (await DoctorVisit.countDocuments()) === 1, "Sent twice, saved once", r);
    r = await call("POST", visits, family.token, { doctorName: "Dr. Iyer", date: "2027-04-01" });
    check(r.status === 201, "Family can plan a visit too", r);
    const second = r.data.visit;

    for (const [who, p] of [["helper", helper], ["doctor", doctor]])
      check((await call("POST", visits, p.token, { ...plan, id: undefined })).status === 403, `A ${who} cannot plan a visit`);
    for (const [name, change] of [
      ["no name", { doctorName: " " }],
      ["30 February", { date: "2027-02-30" }],
      ["wrong time", { time: "25:00" }],
      ["empty thing to carry", { carry: [{}] }],
      ["unknown thing to carry", { carry: [{ key: "PET" }] }],
      ["text instead of a list", { questions: "hello" }],
      ["31 questions", { questions: Array.from({ length: 31 }, () => ({ text: "Why?" })) }],
    ]) {
      r = await call("POST", visits, main, { ...plan, id: undefined, ...change });
      check(r.status === 400 && r.code === "VALIDATION_ERROR", `Refused: ${name}`, r);
    }
    const strangerId = (await must("GET", "/auth/me", stranger)).user.id;
    r = await call("POST", visits, main, { ...plan, id: undefined, companion: strangerId });
    check(r.status === 400 && r.code === "ASSIGNEE_NOT_MEMBER", "Someone outside the family cannot go along", r);

    // Reading
    r = await call("GET", visits, patient.token);
    check(r.data?.visits.length === 2, "Everyone in the family sees the visits, the patient too", r);
    check((await call("GET", visits, stranger)).status === 403, "A stranger does not");
    check((await call("GET", `/care-circles/${otherCircle}/visits/${visit.id}`, stranger)).status === 404, "Not through another family either");

    // Ticks and questions
    const route = `${visits}/${visit.id}`;
    const [carry0, carry1] = visit.carry;
    await Promise.all([
      must("PATCH", `${route}/items/${carry0._id}`, main, { done: true }),
      must("PATCH", `${route}/items/${carry1._id}`, helper.token, { done: true }),
      must("PATCH", `${route}/items/${visit.questions[0]._id}`, family.token, { done: true }),
    ]);
    visit = (await must("GET", route, main)).visit;
    check(visit.carry.every((c) => c.done) && visit.questions[0].done, "Three people tick at the same moment: all are kept", visit);
    check(visit.editVersion === 0, "Ticking does not disturb somebody who is editing");
    check((await call("PATCH", `${route}/items/${carry0._id}`, patient.token, { done: true })).status === 200, "The patient ticks too");
    r = await call("PATCH", `${route}/items/${carry0._id}`, main, { done: "maybe" });
    check(r.status === 400, "A strange tick is refused", r);
    const question = { text: "Is this swelling normal?", id: "b".repeat(24) };
    await must("POST", `${route}/questions`, helper.token, question);
    r = await call("POST", `${route}/questions`, helper.token, question);
    visit = r.data.visit;
    check(visit.questions.length === 2 && visit.questions[1].addedBy.name === "Ravi", "A helper adds a question; sent twice, saved once", visit.questions);

    // Editing
    r = await call("PATCH", route, main, { time: "11:00", questions: visit.questions.map(({ _id, text, done }) => ({ _id, text, done })), editVersion: 0 });
    check(r.status === 200 && r.data.visit.questions[1].addedBy.name === "Ravi" && r.data.visit.questions[0].done, "Editing keeps who asked and what was ticked", r);
    r = await call("PATCH", route, family.token, { place: "Other place", editVersion: 0 });
    check(r.status === 409 && r.code === "EDIT_CONFLICT", "Two people editing: the second is told", r);
    r = await call("PATCH", route, main, { place: "", companion: null });
    check(r.data?.visit.place === null && r.data.visit.companion === null, "Details can be removed", r);

    // Reminders
    r = await runDoctorVisits(at("2027-03-09", "18:00"));
    let sent = takePushes();
    check(r.visits === 1 && sent.map((m) => m.to).sort().join() === ["ExponentPushToken[main]", family.device, helper.device, patient.device].sort().join(),
      "Evening before: caretaker, family, helper and patient are reminded, not the doctor", [r, sent]);
    const english = sent.find((m) => m.to === family.device);
    check(english.body === "Ramesh has a doctor visit tomorrow at 11:00 AM. See what to take with you.", "English text", english);
    check(sent.find((m) => m.to === "ExponentPushToken[main]").body.startsWith("Ramesh को कल 11:00 AM पर"), "Hindi text", sent);
    check(!/Verma|sugar/i.test(JSON.stringify(sent)), "The push does not name the doctor or the illness");
    check(english.data.type === "VISIT_SOON" && english.data.visitId === visit.id, "Tap opens the visit", english.data);
    r = await runDoctorVisits(at("2027-03-09", "18:15"));
    check(r.people === 0, "Not reminded twice", r);
    r = await runDoctorVisits(at(DAY, "07:00"));
    check(r.people === 4 && takePushes().some((m) => m.body.includes("doctor visit today at 11:00 AM")), "In the morning: today", r);
    r = await runDoctorVisits(at(DAY, "11:30"));
    check(r.people === 0, "Nothing when the time has passed", r);
    await must("PATCH", route, main, { date: "2027-03-12" });
    r = await runDoctorVisits(at("2027-03-11", "18:00"));
    check(r.people === 4, "Moved to another day: reminded again", r);
    const entry = (await must("GET", "/notifications?all=1", main)).notifications[0];
    check(entry.type === "VISIT_SOON" && entry.data.actorName === "Dr. Verma" && entry.data.date === "2027-03-12", "The list in the app has the doctor and the day", entry);

    // Result and papers
    r = await call("PATCH", route, helper.token, { doctorName: "Someone else" });
    check(r.status === 403, "A helper cannot change the plan", r);
    r = await call("PATCH", route, helper.token, { status: "CANCELLED" });
    check(r.status === 403, "A helper cannot cancel", r);
    r = await call("PATCH", route, helper.token, { status: "DONE", doctorSaid: "Walk every day. Come back after 3 months." });
    check(r.status === 200 && r.data.visit.status === "DONE", "Whoever went along writes what the doctor said", r);
    r = await runDoctorVisits(at("2027-03-12", "07:00"));
    check(r.people === 0, "No reminder for a visit that is done", r);

    const upload = (fields, to = circle, token = helper.token) => {
      const form = new FormData();
      form.append("file", new Blob([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 1)])], { type: "image/jpeg" }), "rx.jpg");
      for (const [k, v] of Object.entries(fields)) form.append(k, v);
      return call("POST", `${to}/documents/upload`, token, form);
    };
    r = await upload({ title: "Prescription", category: "PRESCRIPTION", visitId: visit.id });
    check(r.status === 201 && r.data.document.visit === visit.id, "Photo of the new prescription belongs to the visit", r);
    await upload({ title: "Aadhaar", category: "GOVERNMENT_ID" });
    r = await call("GET", `${circle}/documents?visit=${visit.id}`, main);
    check(r.data.documents.length === 1 && r.data.documents[0].title === "Prescription", "The visit shows only its own papers", r);
    r = await call("GET", `${circle}/documents`, main);
    check(r.data.documents.length === 2, "And it is in Documents too", r);
    r = await upload({ title: "Prescription", visitId: visit.id }, `/care-circles/${otherCircle}`, stranger);
    check(r.status === 404 && r.code === "VISIT_NOT_FOUND", "A paper cannot be added to another family's visit", r);

    // Deleting
    check((await call("DELETE", route, helper.token)).status === 403, "A helper cannot delete a visit");
    check((await call("DELETE", `${visits}/${second.id}`, family.token)).status === 200, "The person who added it can");
    r = await call("DELETE", route, main);
    check(r.status === 200 && (await CareDocument.countDocuments({ careCircle: circleId })) === 2 && (await CareDocument.countDocuments({ visit: { $ne: null } })) === 0, "Deleting a visit keeps its papers", r);
    r = await call("PATCH", route, main, { place: "X" });
    check(r.status === 404 && r.code === "VISIT_NOT_FOUND", "A deleted visit gives a clear answer", r);

    await must("POST", `/care-circles/${otherCircle}/visits`, stranger, { doctorName: "Dr. Bose", date: DAY });
    await must("DELETE", "/auth/me", stranger, { password: "Test1234" });
    check((await DoctorVisit.countDocuments()) === 0, "Deleted together with the family");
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
