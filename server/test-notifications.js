/**
 * Notifications test suite: node test-notifications.js
 * Uses a fake local push server and a temporary database (dropped at the end). No real push is sent.
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:5096";

const app = require("./server");
const User = require("./src/models/User");
const PushDevice = require("./src/models/PushDevice");
const Notification = require("./src/models/Notification");

const BASE = "http://localhost:5095/api";
let pushes = [];
let pushMode = "ok";
const pushServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (pushMode === "down") return req.socket.destroy();
    const messages = JSON.parse(body);
    pushes.push(...messages);
    const data = messages.map(() =>
      pushMode === "gone"
        ? { status: "error", details: { error: "DeviceNotRegistered" } }
        : { status: "ok", id: "1" }
    );
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data }));
  });
});

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};

const api = async (method, route, token, body) => {
  const res = await fetch(BASE + route, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
/** Like api(), but stops the run if the call fails, so "sends nothing" checks cannot pass by accident. */
const must = async (...args) => {
  const r = await api(...args);
  if (r.status >= 300) throw new Error(`${args[0]} ${args[1]}: ${JSON.stringify(r)}`);
  return r;
};
const list = async (p) => (await api("GET", "/notifications", p.token)).data;
const takePushes = () => {
  const taken = pushes;
  pushes = [];
  return taken;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_notify_${Date.now()}` });
  await Promise.all([User.init(), PushDevice.init(), Notification.init()]);
  await new Promise((r) => pushServer.listen(5096, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5095, () => r(s));
  });

  try {
    const main = { email: "main@example.com" };
    const reg = await api("POST", "/auth/register", null, { name: "Asha", email: main.email, password: "Test1234" });
    Object.assign(main, { id: reg.data.user.id, token: reg.data.tokens.accessToken, device: "ExponentPushToken[main]" });
    const circleRes = await must("POST", "/care-circles", main.token, {
      name: "Papa care",
      recipient: { fullName: "Ramesh" },
    });
    const dueDate = new Date().toISOString().slice(0, 10);
    const circle = `/care-circles/${circleRes.data.careCircle.id}`;

    const join = async (name, role, key) => {
      const email = `${key}@example.com`;
      const invite = await must("POST", `${circle}/invitations`, main.token, { email, role });
      const token = invite.data.token || invite.data.invitation.token;
      const r = await must("POST", `/invitations/${token}/accept-and-register`, null, { name, password: "Test1234" });
      return { id: r.data.user.id, email, token: r.data.tokens.accessToken, device: `ExponentPushToken[${key}]` };
    };

    let r = await api("POST", "/notifications/devices", main.token, { token: main.device, language: "hi" });
    check(r.status === 200, "Register a phone", r);

    const helper = await join("Ravi", "PAID_CARETAKER", "helper");
    let sent = takePushes();
    check(sent.length === 1 && sent[0].to === main.device && sent[0].title === "परिवार में नया सदस्य", "Joining tells the main caretaker, in Hindi", sent);
    const family = await join("Meena", "FAMILY_MEMBER", "family");
    const patient = await join("Ramesh", "FAMILY_MEMBER", "patient");
    const memberIdOf = async (p) =>
      (await api("GET", circle, main.token)).data.members.find((m) => m.user.id === p.id).id;
    // Patients cannot be invited directly; the main caretaker sets the role after they join.
    await must("PATCH", `${circle}/members/${await memberIdOf(patient)}`, main.token, { role: "CARE_RECEIVER" });
    for (const p of [helper, family, patient])
      await api("POST", "/notifications/devices", p.token, { token: p.device, language: "en" });
    takePushes();
    check((await list(helper)).notifications.length === 0, "Other helpers are not told about new members");

    // Tasks
    r = await must("POST", `${circle}/tasks`, main.token, { title: "Buy insulin", dueDate, assignedTo: helper.id });
    const taskId = r.data.task.id;
    sent = takePushes();
    check(r.status === 201 && sent.length === 1 && sent[0].to === helper.device, "Task goes to the assignee only", sent);
    check(sent[0].body === "Asha gave you a task for Ramesh." && sent[0].data.taskId === taskId, "Push text and link data", sent[0]);
    check(!JSON.stringify(sent).includes("insulin"), "Push does not contain the task title");
    let mine = await list(helper);
    check(mine.unreadCount === 1 && mine.notifications[0].data.taskTitle === "Buy insulin", "The list inside the app has the title", mine);
    await must("PATCH", `${circle}/tasks/${taskId}`, main.token, { title: "Buy insulin today" });
    check(takePushes().length === 0, "Editing a task without reassigning sends nothing");
    await must("PATCH", `${circle}/tasks/${taskId}`, main.token, { assignedTo: family.id });
    sent = takePushes();
    check(sent.length === 1 && sent[0].to === family.device, "Reassigning tells the new person", sent);
    await must("POST", `${circle}/tasks`, main.token, { title: "My own task", dueDate, assignedTo: main.id });
    await must("POST", `${circle}/tasks`, main.token, { title: "Anyone", dueDate });
    check(takePushes().length === 0, "Own and unassigned tasks send nothing");

    // Notes
    await must("POST", `${circle}/notes`, helper.token, { content: "Ate well" });
    check(takePushes().length === 0, "Normal note sends nothing");
    r = await must("POST", `${circle}/notes`, helper.token, { content: "Papa fell down", urgency: "URGENT" });
    sent = takePushes();
    check(
      r.status === 201 && sent.map((m) => m.to).sort().join() === [family.device, main.device].sort().join(),
      "Urgent note goes to carers, not to the author or the patient",
      sent
    );
    check(!JSON.stringify(sent).includes("fell"), "Push does not contain the note text");
    await must("PATCH", `${circle}/notes/${r.data.note.id}`, helper.token, { content: "Papa fell, is fine" });
    check(takePushes().length === 0, "Editing an urgent note does not alert again");

    // Readings
    const bp = (systolic, extra) =>
      must("POST", `${circle}/health/vitals`, helper.token, {
        vitalType: "BLOOD_PRESSURE",
        measurements: { systolic, diastolic: 80 },
        ...extra,
      });
    await bp(120);
    check(takePushes().length === 0, "Normal reading sends nothing");
    r = await bp(190);
    sent = takePushes();
    check(r.status === 201 && sent.length === 2 && !JSON.stringify(sent).includes("190"), "High reading alerts carers without the value", sent);
    await bp(190, { recordedAt: new Date(Date.now() - 3 * 86400000).toISOString() });
    check(takePushes().length === 0, "Old reading typed in later sends nothing");
    check((await list(patient)).notifications.length === 0, "Patient gets no alerts");

    // Read state
    mine = await list(main);
    const before = mine.unreadCount;
    await api("PATCH", "/notifications/read", helper.token, { ids: [mine.notifications[0].id] });
    check((await list(main)).unreadCount === before, "Nobody can mark another person's entry as read");
    await api("PATCH", "/notifications/read", main.token, { ids: [mine.notifications[0].id] });
    check((await list(main)).unreadCount === before - 1, "Mark one as read");
    await api("PATCH", "/notifications/read", main.token);
    check((await list(main)).unreadCount === 0, "Mark all as read");

    // Phones
    r = await api("POST", "/notifications/devices", main.token, { token: "https://evil.example", language: "en" });
    check(r.status === 400, "Bad phone token refused", r);
    await api("POST", "/notifications/devices", family.token, { token: main.device, language: "en" });
    check((await PushDevice.countDocuments({ token: main.device })) === 1, "Shared phone belongs to the last login only");
    await api("DELETE", "/notifications/devices", main.token, { token: main.device });
    check((await PushDevice.countDocuments({ token: main.device })) === 1, "Cannot remove someone else's phone");
    await api("DELETE", "/notifications/devices", family.token, { token: main.device });
    check((await PushDevice.countDocuments({ token: main.device })) === 0, "Log out removes the phone");

    // Failures
    pushMode = "down";
    r = await must("POST", `${circle}/tasks`, main.token, { title: "Push is down", dueDate, assignedTo: helper.id });
    check(r.status === 201 && (await list(helper)).notifications[0].data.taskTitle === "Push is down", "Push service down: task and list entry still saved", r);
    pushMode = "gone";
    await must("POST", `${circle}/tasks`, main.token, { title: "Uninstalled", dueDate, assignedTo: helper.id });
    check((await PushDevice.countDocuments({ token: helper.device })) === 0, "Uninstalled app is forgotten");
    pushMode = "ok";

    // Longer list for the filters in the app
    const sample = await Notification.findOne({ user: helper.id }).lean();
    await Notification.insertMany(Array.from({ length: 210 }, () => ({ user: sample.user, careCircle: sample.careCircle, type: "TASK_ASSIGNED" })));
    const size = async (query) => (await must("GET", `/notifications${query}`, helper.token)).data.notifications.length;
    const sizes = [await size(""), await size("?limit=120"), await size("?limit=9999"), await size("?limit=-3"), await size("?limit=abc")];
    check(sizes.join() === "50,120,200,50,50", "List length: 50 normally, up to 200 when asked", sizes);

    // Removed member
    const count = (await list(family)).notifications.length;
    const memberId = await memberIdOf(family);
    takePushes();
    await must("DELETE", `${circle}/members/${memberId}`, main.token);
    check(count > 0 && (await list(family)).notifications.length === 0, "Removed member no longer sees this family's entries", count);
    await bp(195);
    check(!takePushes().some((m) => m.to === family.device), "Removed member gets no new push");

    r = await api("GET", "/notifications");
    check(r.status === 401, "Login required", r);
    check((await User.countDocuments()) === 4 && (await Notification.countDocuments()) > 0, "Test data was in the temporary database");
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
