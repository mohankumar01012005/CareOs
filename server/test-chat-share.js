/**
 * Entries shared in the chat (medicine, task, note, visit, document, reading) and correcting a reading.
 * node test-chat-share.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "", EXPO_PUSH_URL: "http://127.0.0.1:9" });

const app = require("./server");
const User = require("./src/models/User");
const Notification = require("./src/models/Notification");
const CareCircleMember = require("./src/models/CareCircleMember");
const CareDocument = require("./src/models/CareDocument");

const ROOT = "http://localhost:5119";
let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, body, token) => {
  const res = await fetch(`${ROOT}/api/${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
const day = (plus) => new Date(Date.now() + 330 * 60 * 1000 + plus * 86400000).toISOString().slice(0, 10);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_share_${Date.now()}` });
  await Promise.all([User.init(), Notification.init(), CareCircleMember.init()]);
  const server = app.listen(5119);
  try {
    const asha = (await call("POST", "auth/register", { name: "Asha Devi", email: "asha@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, asha)).data.careCircle;
    const join = async (email, role, name) => {
      const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email, role }, asha);
      return (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data;
    };
    const meena = await join("meena@example.com", "PAID_CARETAKER", "Meena");
    const base = `care-circles/${circle.id}`;
    const meenaToken = meena.tokens.accessToken;
    const share = (kind, id, token = asha) => call("POST", `${base}/chat/all/messages`, { text: `${kind}: test`, share: { kind, id } }, token);
    /** The card as Meena sees it. */
    const card = async (messageId) => (await call("GET", `${base}/chat/all/messages`, null, meenaToken)).data.messages.find((m) => m.id === messageId)?.shared;
    const make = async (path, body) => {
      const r = await call("POST", `${base}/${path}`, body, asha);
      if (r.status !== 201) throw new Error(`${path}: ${JSON.stringify(r)}`);
      return r;
    };

    const medicine = (await make("medications", { name: "Metformin", dosage: "500mg", schedule: [{ slot: "morning", time: "08:00" }] })).data.medication;
    const task = (await make("tasks", { title: "Bath", dueDate: day(0), repeat: { days: [0, 1, 2, 3, 4, 5, 6] } })).data.task;
    const note = (await make("notes", { content: "Slept well" })).data.note;
    const visit = (await make("visits", { doctorName: "Dr Rao", date: day(3) })).data.visit;
    const document = (await make("documents", { title: "Blood report", fileUrl: "https://example.com/a.pdf", category: "LAB_REPORT", privacyLevel: "CIRCLE_WIDE" })).data.document;
    const reading = (await make("health/vitals", { vitalType: "BLOOD_PRESSURE", measurements: { systolic: 120, diastolic: 80, pulse: 72 } })).vitalReading;

    const sent = {};
    for (const [kind, item, field, value] of [
      ["MEDICINE", medicine, "name", "Metformin"],
      ["TASK", task, "title", "Bath"],
      ["NOTE", note, "content", "Slept well"],
      ["VISIT", visit, "doctorName", "Dr Rao"],
      ["DOCUMENT", document, "title", "Blood report"],
      ["READING", reading, "vitalType", "BLOOD_PRESSURE"],
    ]) {
      const r = await share(kind, item.id);
      sent[kind] = r.data?.message?.id;
      const seen = await card(sent[kind]);
      check(r.status === 201 && seen?.kind === kind && seen.id === item.id && seen.item[field] === value, `${kind}: the other person gets the card`, { r, seen });
    }
    const pages = [`medications/${medicine.id}`, `tasks/${task.id}`, `notes/${note.id}`, `visits/${visit.id}`, `documents/${document.id}`, `health/vitals/${reading.id}`];
    const opened = await Promise.all(pages.map((page) => call("GET", `${base}/${page}`, null, meenaToken)));
    check(opened.every((r) => r.status === 200), "And can open the page of all six", opened.map((r) => r.status));

    // Privacy
    const secret = (await make("documents", { title: "Will", fileUrl: "https://example.com/b.pdf", category: "LEGAL_FINANCIAL", privacyLevel: "CARETAKERS_ONLY" })).data.document;
    let r = await share("DOCUMENT", secret.id);
    check(r.status === 404 && r.code === "SHARED_ITEM_GONE", "A document that is not for everyone cannot be shared", r);
    await CareDocument.updateOne({ _id: document.id }, { privacyLevel: "CARETAKERS_ONLY" });
    let seen = await card(sent.DOCUMENT);
    check(seen.id === null && seen.item === null, "Made private later: the card shows nothing of it", seen);
    r = await share("TASK", new mongoose.Types.ObjectId().toString());
    check(r.status === 404, "Something that does not exist cannot be shared", r);
    r = await share("SECRET", task.id);
    check(r.status === 400, "Nor an unknown kind", r);
    const stranger = (await call("POST", "auth/register", { name: "Stranger", email: "x@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const theirs = (await call("POST", "care-circles", { name: "Other", recipient: { fullName: "Sita" } }, stranger)).data.careCircle;
    r = await call("POST", `care-circles/${theirs.id}/chat/all/messages`, { text: "x", share: { kind: "NOTE", id: note.id } }, stranger);
    check(r.status !== 201, "Nor anything of another family", r);

    // As it is now
    await call("PATCH", `${base}/tasks/${task.id}`, { title: "Warm bath" }, asha);
    check((await card(sent.TASK)).item.title === "Warm bath", "The card shows the entry as it is now");
    r = await call("POST", `${base}/chat/${meena.user.id}/messages`, { forward: { from: "all", messageId: sent.NOTE } }, asha);
    check(r.status === 201 && r.data.message.shared?.id === note.id, "A card can be forwarded", r);

    // Correcting a reading
    r = await call("PATCH", `${base}/health/vitals/${reading.id}`, { measurements: { systolic: 190, diastolic: 115, pulse: null } }, meenaToken);
    check(r.status === 403, "A helper cannot change a reading of somebody else", r);
    r = await call("PATCH", `${base}/health/vitals/${reading.id}`, { measurements: { systolic: 190, diastolic: 115, pulse: null } }, asha);
    check(r.status === 200 && r.vitalReading.alertSeverity === "CRITICAL" && r.vitalReading.measurements.pulse === null, "A corrected reading is judged again, and the pulse can be removed", r);
    check((await card(sent.READING)).item.alertSeverity === "CRITICAL", "Its card too");
    r = await call("DELETE", `${base}/health/vitals/${reading.id}`, null, asha);
    seen = await card(sent.READING);
    check(r.status === 200 && seen.id === null, "Deleted: the card says so", seen);
    await call("DELETE", `${base}/tasks/${task.id}?scope=following`, null, asha);
    seen = await card(sent.TASK);
    check(seen.id === null && seen.kind === "TASK", "Also for a repeating task that was deleted", seen);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch(async (error) => {
  console.error(error);
  await mongoose.connection.dropDatabase().catch(() => {});
  process.exit(1);
});
