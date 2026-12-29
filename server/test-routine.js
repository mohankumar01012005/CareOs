/**
 * Daily routine: one-tap marks, the same lunch twice, sleep over midnight, rights, the reminder plan.
 * node test-routine.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "", EXPO_PUSH_URL: "http://127.0.0.1:9" });

const app = require("./server");
const User = require("./src/models/User");
const Notification = require("./src/models/Notification");
const CareCircleMember = require("./src/models/CareCircleMember");
const RoutineEntry = require("./src/models/RoutineEntry");
const RoutinePlan = require("./src/models/RoutinePlan");

const ROOT = "http://localhost:5121";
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_routine_${Date.now()}` });
  await Promise.all([User.init(), Notification.init(), CareCircleMember.init(), RoutineEntry.init(), RoutinePlan.init()]);
  const server = app.listen(5121);
  try {
    const asha = (await call("POST", "auth/register", { name: "Asha Devi", email: "asha@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, asha)).data.careCircle;
    const join = async (email, role, name) => {
      const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email, role }, asha);
      return (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data;
    };
    const meena = await join("meena@example.com", "PAID_CARETAKER", "Meena");
    const url = `care-circles/${circle.id}/routine`;
    const helper = meena.tokens.accessToken;
    const ravi = (await join("ravi@example.com", "FAMILY_MEMBER", "Ravi")).tokens.accessToken;
    const today = day(0);
    const mark = (body, token = helper) => call("POST", url, { date: today, ...body }, token);
    const get = async (token = asha, date = today) => (await call("GET", `${url}?date=${date}`, null, token)).data;

    const memberId = async (name) => (await call("GET", `care-circles/${circle.id}`, null, asha)).data.members.find((m) => m.user.name === name).id;
    const allow = async (name, mode, token = asha) => call("PUT", `${url}/with-patient/${await memberId(name)}`, { mode }, token);
    const mine = async (token) => (await call("GET", "care-circles", null, token)).data[0].withPatient;
    const alerts = async (type) => mongoose.connection.collection("notifications").find({ type }).toArray();
    let r;

    // Who is with the patient
    const water = { kind: "WATER" };
    check((await mine(helper)).can && !(await mine(asha)).can && !(await mine(ravi)).can, "At first the helper can mark, the caretaker and the family member cannot");
    r = await mark(water, ravi);
    check(r.status === 403 && r.code === "WITH_PATIENT_ONLY", "Ravi in another city cannot mark", r);
    r = await call("POST", `${url}/ask`, {}, ravi);
    check(r.status === 200 && r.data.withPatient.asked, "Ravi asks", r);
    await call("POST", `${url}/ask`, {}, ravi);
    let sent = await alerts("WITH_PATIENT_ASK");
    check(sent.length === 1 && sent[0].data.actorName === "Ravi" && !!sent[0].data.personId, "The caretaker is asked once, also after two taps", sent);
    check((await allow("Ravi", "ALWAYS", ravi)).status === 403 && (await allow("Ravi", "ALWAYS", helper)).status === 403, "Nobody but a caretaker can say yes");
    r = await allow("Ravi", "TODAY");
    const hours = (new Date(r.data.withPatient.until) - Date.now()) / 3600_000;
    check(r.data.withPatient.can && !r.data.withPatient.asked && hours > 3.9 && hours < 28.1, "Yes, for today", r);
    sent = await alerts("WITH_PATIENT_ANSWER");
    check(sent.length === 1 && sent[0].data.mode === "TODAY", "Ravi hears about it", sent);
    r = await mark(water, ravi);
    check(r.status === 201, "Ravi marks", r);
    const glass = r.data.entry.id;
    const ended = new Date(Date.now() - 1800_000);
    await CareCircleMember.updateOne({ _id: await memberId("Ravi") }, { "withPatient.until": ended });
    check((await mark(water, ravi)).status === 403 && !(await mine(ravi)).can, "It ends by itself");
    r = await mark({ ...water, at: new Date(Date.now() - 3600_000).toISOString() }, ravi);
    check(r.status === 201, "A mark made in time but sent late still counts", r);
    check((await call("DELETE", `${url}/${glass}`, null, ravi)).status === 403, "Changing is over too");
    await allow("Ravi", "ALWAYS");
    check((await allow("Ravi", "OFF", ravi)).status === 200 && !(await mine(ravi)).can, "Ravi goes home and turns it off");
    check((await allow("Meena", "OFF")).status === 200 && (await mark(water)).status === 403, "A caretaker can turn the helper off");
    await allow("Meena", "ALWAYS");
    r = await allow("Asha Devi", "ALWAYS");
    check(r.status === 200 && r.data.withPatient.can, "A caretaker needs nobody's yes", r);
    const doctor = (await join("doc@example.com", "PAID_DOCTOR", "Doc")).tokens.accessToken;
    check((await call("POST", `${url}/ask`, {}, doctor)).status === 403 && (await allow("Doc", "ALWAYS")).code === "WITH_PATIENT_FIXED", "Doctors only see");
    await RoutineEntry.deleteMany({});

    r = await get();
    check(r.entries.length === 0 && r.sleepBefore === null && r.plan.waterEvery === 0 && r.plan.times.LUNCH === null, "Empty at first, and every reminder is off", r);

    const id = new mongoose.Types.ObjectId().toString();
    r = await mark({ id, kind: "WATER" });
    check(r.status === 201 && r.data.entry.by.name === "Meena", "The helper marks a glass of water", r);
    await mark({ id, kind: "WATER" });
    await mark({ kind: "WATER" });
    check((await get()).entries.length === 2, "Sent twice by a phone: saved once. A second glass counts", await get());

    const lunch = (await mark({ kind: "MEAL", what: "LUNCH", how: "HALF" })).data.entry;
    r = await mark({ kind: "MEAL", what: "LUNCH" }, asha);
    check(r.status === 200 && r.data.entry.id === lunch.id, "Two people mark the same lunch: one entry", r);
    await mark({ kind: "MEAL", what: "SNACK" });
    r = await mark({ kind: "MEAL", what: "SNACK" });
    check(r.status === 201, "A second snack is a new one", r);

    for (const [body, why] of [[{ kind: "PARTY" }, "unknown kind"], [{ kind: "MEAL" }, "a meal without its name"], [{ kind: "WATER", what: "LUNCH" }, "water for lunch"], [{ kind: "WALK", how: "LOOSE" }, "a detail of something else"], [{ kind: "WATER", date: day(5) }, "a future day"]]) {
      r = await mark(body);
      check(r.status === 400, `Refused: ${why}`, r);
    }

    const earlier = new Date(Date.now() - 3600_000).toISOString();
    r = await call("PATCH", `${url}/${lunch.id}`, { how: "ALL", at: earlier }, helper);
    check(r.status === 200 && r.data.entry.how === "ALL" && r.data.entry.at === earlier, "The helper corrects how much and when", r);
    r = await call("PATCH", `${url}/${lunch.id}`, { how: "LOOSE" }, helper);
    check(r.status === 400, "Not a detail of something else", r);
    r = await call("PATCH", `${url}/${lunch.id}`, { how: "ALL" }, ravi);
    check(r.status === 403, "Ravi cannot change what the helper marked", r);
    r = await call("DELETE", `${url}/${lunch.id}`, null, asha);
    check(r.status === 200, "The caretaker can delete it", r);
    r = await call("DELETE", `${url}/${lunch.id}`, null, asha);
    check(r.status === 404 && r.code === "ROUTINE_NOT_FOUND", "Already gone", r);

    await mark({ kind: "SLEEP", what: "START", date: day(-1), at: new Date(Date.now() - 8 * 3600_000).toISOString() });
    r = await get();
    check(r.sleepBefore?.what === "START" && r.entries.every((e) => e.kind !== "SLEEP"), "Today knows that the patient went to sleep yesterday", r);

    // Reminder plan
    const plan = { times: { LUNCH: "13:00" }, waterEvery: 2, toiletEvery: 0, waterGoal: 8, editVersion: 0 };
    const put = (body, token = asha) => call("PUT", `${url}/plan`, body, token);
    check((await put(plan, helper)).status === 403 && (await put(plan, ravi)).status === 403, "Helper and family member cannot set the times");
    r = await put(plan);
    check(r.status === 200 && r.data.plan.times.LUNCH === "13:00" && r.data.plan.times.DINNER === null && r.data.plan.editVersion === 1, "The caretaker sets them", r);
    r = await put(plan);
    check(r.status === 409 && r.code === "EDIT_CONFLICT", "An older form cannot overwrite them", r);
    check((await put({ ...plan, times: { LUNCH: "25:00" }, editVersion: 1 })).status === 400, "Refused: no such time");
    check((await get(helper)).plan.waterGoal === 8, "The helper's phone gets the plan");

    const changes = async () => (await call("GET", `care-circles/${circle.id}/changes`, null, asha)).data.changes;
    const before = await changes();
    await mark({ kind: "TOILET", how: "NORMAL" });
    const after = await changes();
    check(after.routine === before.routine + 1 && after.circle === before.circle, "Open apps notice the change", { before, after });
    const stranger = (await call("POST", "auth/register", { name: "Stranger", email: "x@example.com", password: "Pass1234" })).data.tokens.accessToken;
    check((await call("GET", `${url}?date=${today}`, null, stranger)).status === 403, "Another family sees nothing");

    await CareCircleMember.updateMany({ careCircle: circle.id, role: { $ne: "MAIN_CARETAKER" } }, { membershipStatus: "INACTIVE" });
    r = await call("DELETE", "auth/me", { password: "Pass1234" }, asha);
    check(r.status === 200 && (await RoutineEntry.countDocuments()) + (await RoutinePlan.countDocuments()) === 0, "Deleting the family deletes it all", r);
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
