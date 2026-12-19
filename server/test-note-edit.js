/**
 * Editing a note: who changed it and when, and "Seen" marks: node test-note-edit.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";

const app = require("./server");
const Notification = require("./src/models/Notification");

const BASE = "http://localhost:5088/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_edit_${Date.now()}` });
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5088, () => r(s));
    });
    const asha = (await must("POST", "/auth/register", null, { name: "Asha", email: "a@example.com", password: "Test1234" })).tokens.accessToken;
    const circleId = (
      await must("POST", "/care-circles", asha, { name: "Family", recipient: { fullName: "Amma", dateOfBirth: "1950-01-01", gender: "female" } })
    ).careCircle.id;
    const c = `/care-circles/${circleId}`;
    const join = async (name, role) => {
      const invite = await must("POST", `${c}/invitations`, asha, { email: `${name}@example.com`, role });
      return (await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name, password: "Test1234" })).tokens.accessToken;
    };
    const meena = await join("Meena", "PAID_CARETAKER");
    const ravi = await join("Ravi", "FAMILY_MEMBER");

    const made = (
      await must("POST", `${c}/notes`, meena, {
        content: "Ate lunch",
        category: "HANDOVER",
        vitalsSnapshot: { bpSystolic: 130, bpDiastolic: 80 },
        dietMood: { appetite: "good", mood: "calm" },
      })
    ).note;
    const note = `${c}/notes/${made.id}`;
    check(!made.editedAt, "a new note is not marked as edited", made.editedAt);

    let n = (await must("POST", `${note}/acknowledge`, ravi)).note;
    n = (await must("PATCH", `${note}/pin`, asha, { isPinned: true })).note;
    check(!n.editedAt && n.acknowledgedBy.length === 1, "seen and pin do not count as an edit", n);

    n = (await must("PATCH", note, asha, { content: "Ate lunch" })).note;
    check(!n.editedAt && n.acknowledgedBy.length === 1, "saving without a change changes nothing", n);

    n = (await must("PATCH", note, meena, { dietMood: { appetite: "poor", mood: null, bowelMovement: null } })).note;
    check(n.editedAt && n.editedBy?.name === "Meena", "the author is shown as the editor", n);
    check(n.dietMood.appetite === "poor" && n.dietMood.mood === null, "quick taps can be changed and cleared", n.dietMood);
    check(n.vitalsSnapshot.bpSystolic === 130, "readings in the note stay", n.vitalsSnapshot);
    check(n.acknowledgedBy.length === 1, "a changed quick tap keeps the seen marks", n.acknowledgedBy);

    n = (await must("PATCH", note, asha, { content: "Did not eat lunch", urgency: "URGENT" })).note;
    check(n.editedBy?.name === "Asha" && n.author?.name === "Meena", "a caretaker's edit keeps the author", n);
    check(n.acknowledgedBy.length === 0, "new words: everybody has to look again", n.acknowledgedBy);
    check(n.isPinned === true, "it stays pinned", n.isPinned);
    check((await Notification.countDocuments({ type: "NOTE_URGENT" })) > 0, "becoming urgent tells the family");
    const alerts = await Notification.countDocuments({ type: "NOTE_URGENT" });
    await must("PATCH", note, asha, { content: "Did not eat lunch today" });
    check((await Notification.countDocuments({ type: "NOTE_URGENT" })) === alerts, "another edit does not tell them again");

    const listed = (await must("GET", `${c}/notes`, ravi)).notes[0];
    check(listed.editedBy?.name === "Asha", "the list says who edited it", listed.editedBy);

    const r = await call("PATCH", note, ravi, { content: "Changed by someone else" });
    check(r.status === 403, "family cannot edit another person's note", r);
    const empty = await call("PATCH", note, asha, { content: " " });
    check(empty.status === 400, "an empty note is refused", empty);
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
