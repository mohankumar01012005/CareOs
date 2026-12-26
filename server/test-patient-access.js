/**
 * The patient on their own phone, alone at a hospital: what they can do, what stays with the caretakers, who is told.
 * node test-patient-access.js — uses a temporary database (dropped at the end).
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "", EXPO_PUSH_URL: "http://127.0.0.1:5117" });

const app = require("./server");
const User = require("./src/models/User");
const CareCircleMember = require("./src/models/CareCircleMember");
const Notification = require("./src/models/Notification");
const { PUSH_TEXT } = require("./src/utils/notify.util");

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, body, token) => {
  const form = body instanceof FormData;
  const res = await fetch(`http://localhost:5116/api/${route}`, {
    method,
    headers: { ...(!form && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
let pushes = [];
const pushServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const list = JSON.parse(body);
    pushes.push(...list);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: list.map(() => ({ status: "ok" })) }));
  });
});

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_patient_${Date.now()}` });
  await Promise.all([User.init(), CareCircleMember.init(), Notification.init()]);
  await new Promise((r) => pushServer.listen(5117, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5116, () => r(s));
  });
  try {
    const main = (await call("POST", "auth/register", { name: "Asha", email: "asha@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const circleId = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, main)).data.careCircle.id;
    const circle = `care-circles/${circleId}`;
    const join = async (email, role, name) => {
      const invite = await call("POST", `${circle}/invitations`, { email, role }, main);
      const r = (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data;
      return { id: r.user.id, token: r.tokens.accessToken };
    };
    const family = await join("meena@example.com", "FAMILY_MEMBER", "Meena");
    const doctor = await join("rao@example.com", "PAID_DOCTOR", "Dr Rao");
    const papa = await join("papa@example.com", "FAMILY_MEMBER", "Ramesh");
    const members = (await call("GET", circle, null, main)).data.members;
    const memberId = (id) => members.find((m) => m.user.id === id).id;
    await call("PATCH", `${circle}/members/${memberId(papa.id)}`, { role: "CARE_RECEIVER" }, main);
    await call("POST", "notifications/devices", { token: "ExponentPushToken[main]", language: "te" }, main);
    const inbox = async (token, type) => ((await call("GET", "notifications?all=1", null, token)).data.notifications || []).filter((n) => n.type === type);
    const as = (method, route, body) => call(method, `${circle}/${route}`, body, papa.token);

    const today = new Date().toISOString().slice(0, 10);

    // Medicines
    let r = await as("POST", "medications", {
      name: "Amoxicillin", dosage: "500mg", form: "capsule", frequency: "once_daily",
      schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }], stock: { currentQuantity: 10, tracked: true },
    });
    const med = r.data?.medication;
    check(r.status === 201, "The patient saves a new medicine", r);
    let told = await inbox(main, "MEDICINE_CHANGED");
    check(told.length === 1 && told[0].data.change === "ADDED" && told[0].data.medicines === "Amoxicillin 500mg" && told[0].data.medicineId === med.id, "The main caretaker is told which one", told);
    check((await inbox(family.token, "MEDICINE_CHANGED")).length === 0 && (await inbox(papa.token, "MEDICINE_CHANGED")).length === 0, "Not the others, and not the patient");
    check(pushes.length === 1 && !JSON.stringify(pushes).includes("Amoxicillin") && pushes[0].data.type === "MEDICINE" && pushes[0].data.medicineId === med.id, "The push does not name the medicine, and older apps understand it", pushes);
    check(pushes[0].body.includes("Ramesh ఒక మందు చేర్చారు"), "In the caretaker's language", pushes[0]);

    const count = async () => (await inbox(main, "MEDICINE_CHANGED")).length;
    r = await as("PATCH", `medications/${med.id}/refill`, { quantity: 20 });
    check(r.status === 200 && (await count()) === 1, "Buying tablets is saved without a message", r);
    r = await as("PATCH", `medications/${med.id}`, { name: "Amoxicillin", dosage: "500mg", schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }], stock: { currentQuantity: 25 } });
    check(r.status === 200 && (await count()) === 1, "Saving without a real change sends nothing", r);
    r = await as("PATCH", `medications/${med.id}`, { dosage: "250mg" });
    told = await inbox(main, "MEDICINE_CHANGED");
    check(r.status === 200 && told.length === 2 && told[0].data.change === "CHANGED", "A new strength is told", told);
    r = await as("POST", `medications/${med.id}/doses`, { slot: "morning", status: "TAKEN", scheduledDate: today });
    check(r.status === 201, "The patient marks a dose", r);
    r = await as("DELETE", `medications/${med.id}`);
    told = await inbox(main, "MEDICINE_CHANGED");
    check(r.status === 200 && told.length === 3 && told[0].data.change === "STOPPED", "Stopping is told", told);
    await as("DELETE", `medications/${med.id}`);
    check((await count()) === 3, "Not twice");
    await call("POST", `${circle}/medications`, { name: "Metformin", dosage: "5mg", form: "tablet", frequency: "once_daily" }, main);
    await call("POST", `${circle}/medications`, { name: "Aspirin", dosage: "75mg", form: "tablet", frequency: "once_daily" }, doctor.token);
    check((await count()) === 3, "Caretakers and doctors changing medicines send no message");
    r = await call("POST", `${circle}/medications`, { name: "Aspirin", dosage: "1mg", form: "tablet", frequency: "once_daily" }, family.token);
    check(r.status === 403, "A family member still cannot", r);

    // Visits
    const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    r = await as("POST", "visits", { doctorName: "Dr Rao", doctor: doctor.id, date: day, time: "10:30", companion: papa.id, questions: [{ text: "Can I walk?" }] });
    const visit = r.data?.visit;
    check(r.status === 201 && visit.companion.name === "Ramesh" && visit.questions[0].addedBy.name === "Ramesh", "The patient plans a visit and goes alone", r);
    check((await inbox(doctor.token, "VISIT_REQUEST")).length === 1, "The doctor is asked");
    await call("POST", `${circle}/visits/${visit.id}/answer`, { answer: "ACCEPT" }, doctor.token);
    check((await inbox(papa.token, "VISIT_REPLY")).length === 1, "The patient hears the answer");
    r = await as("PATCH", `visits/${visit.id}`, { status: "DONE", doctorSaid: "Walk every day" });
    check(r.status === 200 && r.data.visit.doctorSaid === "Walk every day", "Writes what the doctor said", r);
    const theirs = (await call("POST", `${circle}/visits`, { doctorName: "Dr Sen", date: day }, main)).data.visit;
    check((await as("DELETE", `visits/${theirs.id}`)).status === 403, "Cannot delete a visit somebody else planned");
    check((await as("DELETE", `visits/${visit.id}`)).status === 200, "Can delete their own");

    // Papers, readings, notes, work
    const form = new FormData();
    form.append("file", new Blob([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 1)])], { type: "image/jpeg" }), "rx.jpg");
    form.append("title", "Prescription");
    form.append("category", "PRESCRIPTION");
    r = await as("POST", "documents/upload", form);
    check(r.status === 201, "Saves a photo of the prescription", r);
    const secret = new FormData();
    secret.append("file", new Blob([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 2)])], { type: "image/jpeg" }), "x.jpg");
    for (const [k, v] of [["title", "Private report"], ["category", "LAB_REPORT"], ["privacyLevel", "CARETAKERS_ONLY"]]) secret.append(k, v);
    await call("POST", `${circle}/documents/upload`, secret, main);
    r = await as("GET", "documents");
    check(r.data.documents.length === 1, "Papers kept for caretakers only stay hidden from the patient", r);
    r = await as("POST", "health/vitals", { vitalType: "BLOOD_PRESSURE", measurements: { systolic: 190, diastolic: 115 } });
    check(r.status === 201 && (await inbox(main, "VITAL_ABNORMAL")).length === 1, "Records BP; the family is alerted when it is dangerous", r);
    r = await as("POST", "health/symptoms", { symptomCategory: "DIZZINESS", symptomName: "Dizziness", severity: "MILD" });
    check(r.status === 201, "Records a symptom", r);
    r = await as("POST", "notes", { content: "Waiting at the hospital", urgency: "URGENT" });
    check(r.status === 201 && (await inbox(main, "NOTE_URGENT")).length === 1, "An urgent note reaches the family", r);
    r = await as("POST", "tasks", { title: "Bring my reports", assignedTo: family.id, dueDate: today });
    check(r.status === 201 && (await inbox(family.token, "TASK_ASSIGNED")).length === 1, "Asks somebody for help", r);
    r = await call("POST", `${circle}/tasks`, { title: "Walk 10 minutes", assignedTo: papa.id, dueDate: today }, main);
    const task = r.data?.task;
    check(r.status === 201 && (await inbox(papa.token, "TASK_ASSIGNED")).length === 1, "The family can give the patient a task", r);
    r = await as("PATCH", `tasks/${task.id}/status`, { status: "COMPLETED" });
    check(r.status === 200, "The patient marks it done", r);
    check((await as("GET", "health/doctors-brief")).status === 200, "Opens the Doctor's Brief");

    // Own details
    r = await call("PATCH", circle, { recipient: { allergies: ["Penicillin"], bloodGroup: "B+" } }, papa.token);
    check(r.status === 200 && JSON.stringify(r).includes("Penicillin"), "Corrects their own allergies and blood group", r);

    // Stays with the caretakers
    r = await as("PUT", "health/baseline", { bpSystolicMax: 200 });
    check(r.status === 403, "Cannot move the limits that alert the family", r);
    r = await as("POST", "invitations", { email: "new@example.com", role: "FAMILY_MEMBER" });
    check(r.status === 403, "Cannot invite people", r);
    r = await as("DELETE", `members/${memberId(family.id)}`);
    check(r.status === 403, "Cannot remove people", r);

    check(["en", "hi", "te", "ta", "kn"].every((l) => ["ADDED", "CHANGED", "STOPPED"].every((change) => PUSH_TEXT[l].MEDICINE_CHANGED[1]({ actorName: "Ramesh", change }).includes("Ramesh"))), "Push text in five languages");
  } catch (error) {
    check(false, "Test stopped", error.stack);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
    pushServer.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run();
