/**
 * Live updates and edit conflicts: node test-live-changes.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
const app = require("./server");
const CareTask = require("./src/models/CareTask");
const CircleChange = require("./src/models/CircleChange");

const BASE = "http://127.0.0.1:5079/api";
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
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_live_${Date.now()}` });
  const server = await new Promise((r) => {
    const s = app.listen(5079, () => r(s));
  });
  try {
    await CircleChange.init();
    const main = (await must("POST", "/auth/register", null, { name: "Asha", email: "main@example.com", password: "Test1234" })).data.tokens.accessToken;
    const made = await must("POST", "/care-circles", main, { name: "Papa care", recipient: { fullName: "Ramesh" } });
    const circle = `/care-circles/${made.data.careCircle.id}`;
    const changes = async () => (await must("GET", `${circle}/changes`, main)).data.changes;
    /** Runs `work` and returns the sections whose number changed. */
    const changed = async (work) => {
      const before = await changes();
      await work();
      const after = await changes();
      return Object.keys(after).filter((k) => after[k] !== before[k]).join();
    };
    check(Object.values(await changes()).every((n) => n === 0), "New family: all numbers are 0");

    let sub;
    const joined = await changed(async () => {
      const invite = await must("POST", `${circle}/invitations`, main, { email: "sub@example.com", role: "SUB_CARETAKER" });
      const token = invite.data.token || invite.data.invitation.token;
      sub = (await must("POST", `/invitations/${token}/accept-and-register`, null, { name: "Ravi", password: "Test1234" })).data.tokens.accessToken;
    });
    check(joined === "circle", "Somebody joins: circle", joined);

    let task, med, note;
    const steps = {
      tasks: async () => (task = (await must("POST", `${circle}/tasks`, main, { title: "Walk", dueDate: today })).data.task),
      medications: async () =>
        (med = (await must("POST", `${circle}/medications`, main, {
          name: "Amlodipine", dosage: "5 mg", startDate: today, schedule: [{ slot: "morning", time: "08:00" }],
          stock: { tracked: true, currentQuantity: 30, lowStockThreshold: 5 },
        })).data.medication),
      notes: async () => (note = (await must("POST", `${circle}/notes`, main, { content: "Slept well", category: "GENERAL" })).data.note),
      health: () => must("POST", `${circle}/health/vitals`, main, { vitalType: "OXYGEN_SATURATION", measurements: { spO2: 97 } }),
      sos: () => must("POST", `${circle}/sos`, main, {}),
      circle: () => must("PATCH", circle, main, { name: "Papa's care" }),
    };
    for (const [section, work] of Object.entries(steps)) {
      const result = await changed(work);
      check(result === section, `Save in ${section}: only that number changes`, result);
    }
    const dose = () => must("POST", `${circle}/medications/${med.id || med._id}/doses`, sub, { slot: "morning", scheduledDate: today });
    const taskPath = `${circle}/tasks/${task.id || task._id}`;
    let result = await changed(async () => {
      await must("GET", taskPath, main);
      await call("POST", `${circle}/tasks`, main, {});
    });
    check(result === "", "Reading and refused saves change nothing", result);
    const was = (await changes()).tasks;
    await Promise.all([1, 2, 3, 4, 5].map((n) => must("POST", `${circle}/tasks`, main, { title: `T${n}`, dueDate: today })));
    check((await changes()).tasks === was + 5, "Five saves at once are all counted");
    const stranger = (await must("POST", "/auth/register", null, { name: "Other", email: "x@example.com", password: "Test1234" })).data.tokens.accessToken;
    check((await call("GET", `${circle}/changes`, stranger)).status === 403, "Strangers cannot see the numbers");

    // Two people editing
    const conflict = (r) => r.status === 409 && r.code === "EDIT_CONFLICT";
    const pair = async (name, method, route, first, second, read) => {
      const seen = (await read()).editVersion ?? 0;
      const a = await call(method, route, main, { ...first, editVersion: seen });
      const b = await call(method, route, sub, { ...second, editVersion: seen });
      const now = await read();
      const c = await call(method, route, sub, { ...second, editVersion: now.editVersion });
      check(a.status === 200 && conflict(b) && now.editVersion === seen + 1 && c.status === 200, `${name}: second edit is refused, and works after looking again`, [a, b, now, c]);
      return now;
    };
    let now = await pair("Task", "PATCH", taskPath, { title: "Walk 10 min" }, { title: "Walk 20 min" }, async () => (await must("GET", taskPath, main)).data.task);
    check(now.title === "Walk 10 min", "The first person's words were not overwritten", now.title);
    const medPath = `${circle}/medications/${med.id || med._id}`;
    const readMed = async () => (await must("GET", medPath, main)).data.medication;
    await pair("Medicine", "PATCH", medPath, { dosage: "10 mg" }, { dosage: "2.5 mg" }, readMed);
    const notePath = `${circle}/notes/${note.id || note._id}`;
    await pair("Note", "PATCH", notePath, { content: "Slept badly" }, { content: "Slept a little" }, async () => (await must("GET", notePath, main)).data.note);
    await pair("Patient", "PATCH", circle, { recipient: { allergies: ["Penicillin"] } }, { recipient: { allergies: ["Dust"] } },
      async () => (await must("GET", "/care-circles", main)).data[0]);
    await must("PUT", `${circle}/health/baseline`, main, { spO2Min: 94 });
    await pair("Normal ranges", "PUT", `${circle}/health/baseline`, { spO2Min: 93 }, { spO2Min: 92 },
      async () => (await must("GET", `${circle}/health/baseline`, main)).baseline);

    // Daily work does not get in the way of an edit
    let seen = (await readMed()).editVersion;
    await dose();
    result = await call("PATCH", medPath, main, { instructions: "With water", editVersion: seen });
    const after = await readMed();
    check(result.status === 200 && after.stock.currentQuantity === 29, "A dose given meanwhile: edit is saved and the stock stays right", [result.status, after.stock]);
    seen = (await must("GET", taskPath, main)).data.task.editVersion;
    await must("PATCH", `${taskPath}/status`, sub, { status: "COMPLETED" });
    result = await call("PATCH", taskPath, main, { title: "Walk", editVersion: seen });
    check(result.status === 200 && result.data.task.status === "COMPLETED", "A task marked done meanwhile: edit is saved and it stays done", result);

    result = await call("PATCH", taskPath, main, { title: "Old app" });
    check(result.status === 200, "Older apps without the number still save", result);
    await CareTask.collection.updateOne({ _id: new mongoose.Types.ObjectId(task.id || task._id) }, { $unset: { editVersion: "" } });
    result = await call("PATCH", taskPath, main, { title: "Saved before this feature", editVersion: 0 });
    check(result.status === 200 && result.data.task.editVersion === 1, "Records from before this feature work", result);
    const both = await Promise.all([main, sub].map((t) => call("PATCH", taskPath, t, { title: "Same moment", editVersion: 1 })));
    check(both.filter(conflict).length === 1 && both.filter((r) => r.status === 200).length === 1, "Saved at the same moment: exactly one wins", both);
  } catch (error) {
    console.error("Test run stopped:", error);
    failed++;
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
    server.close();
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
}

run();
