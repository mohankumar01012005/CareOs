/**
 * Repeating tasks: the days that are made, changing or deleting one day or all coming days, stopping.
 * node test-repeating-tasks.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "", EXPO_PUSH_URL: "http://127.0.0.1:9" });

const app = require("./server");
const User = require("./src/models/User");
const Notification = require("./src/models/Notification");
const CareCircleMember = require("./src/models/CareCircleMember");
const CareTask = require("./src/models/CareTask");
const TaskRepeat = require("./src/models/TaskRepeat");

const ROOT = "http://localhost:5118";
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
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const EVERY = [0, 1, 2, 3, 4, 5, 6];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_repeat_${Date.now()}` });
  await Promise.all([User.init(), Notification.init(), CareCircleMember.init(), CareTask.init(), TaskRepeat.init()]);
  const server = app.listen(5118);
  try {
    const asha = (await call("POST", "auth/register", { name: "Asha Devi", email: "asha@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, asha)).data.careCircle;
    const join = async (email, role, name) => {
      const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email, role }, asha);
      return (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data;
    };
    const meena = await join("meena@example.com", "PAID_CARETAKER", "Meena");
    const url = `care-circles/${circle.id}/tasks`;
    const add = (body) => call("POST", url, { dueDate: day(0), ...body }, asha);
    /** All tasks with this title, straight from the database. */
    const saved = (title) => CareTask.find({ title }).sort({ dueDate: 1 }).lean();
    const dates = async (title) => (await saved(title)).map((x) => x.dueDate);
    const upcoming = async () => (await call("GET", `${url}?tab=upcoming&limit=300`, null, asha)).data.tasks;
    const week = Array.from({ length: 8 }, (_, i) => day(i));

    // Adding
    let r = await add({ title: "Bath", repeat: { days: EVERY }, assignedTo: meena.user.id, timeSlot: "morning" });
    const bath = r.data?.task;
    check(r.status === 201 && bath.dueDate === day(0) && bath.repeat.active && bath.repeat.days.length === 7, "Every day: the first task is today", r);
    check(same(await dates("Bath"), week), "There is one for today and each of the next 7 days", await dates("Bath"));
    const told = (await call("GET", "notifications?all=1", null, meena.tokens.accessToken)).data.notifications;
    check(told.filter((n) => n.type === "TASK_ASSIGNED").length === 1, "The helper is told once, not for each day", told);

    const other = [1, 3, 5];
    r = await add({ title: "Physiotherapy", repeat: { days: other } });
    check(same(await dates("Physiotherapy"), week.filter((d) => other.includes(weekday(d)))) && r.data.task.dueDate === (await dates("Physiotherapy"))[0], "Mon, Wed, Fri: only those days", await dates("Physiotherapy"));

    r = await add({ title: "Later walk", dueDate: day(20), repeat: { days: EVERY } });
    check(r.status === 201 && r.data.task.dueDate === day(20), "It may start weeks from now", r);

    const id = new mongoose.Types.ObjectId().toString();
    await add({ id, title: "Sent twice", repeat: { days: EVERY } });
    r = await add({ id, title: "Sent twice", repeat: { days: EVERY } });
    check(r.status === 201 && r.data.task.dueDate === day(0) && (await saved("Sent twice")).length === 8, "Sent twice by a phone: saved once", r);

    for (const [bad, why] of [[{ days: [] }, "no day"], [{ days: [7] }, "no such day"], [{ days: [1, 1] }, "a day twice"], ["daily", "not a list"]]) {
      r = await add({ title: "Bad one", repeat: bad });
      check(r.status === 400 && r.code === "VALIDATION_ERROR", `Refused: ${why}`, r);
    }
    r = await add({ title: "Bad one", dueDate: "2026-99-99", repeat: { days: EVERY } });
    check(r.status === 400, "Refused: a day that does not exist", r);
    r = await add({ title: "Once only" });
    check(r.status === 201 && r.data.task.repeat === null && (await saved("Once only")).length === 1, "A normal task stays a normal task", r);

    // Lists
    const today = await call("GET", `${url}/summary/today?date=${day(0)}`, null, asha);
    check(today.data.summary.totalCount === 3 + Number(other.includes(weekday(day(0)))), "Home counts only today's", today.data.summary);
    r = await call("GET", `${url}/workload`, null, asha);
    check(r.data.workload.find((w) => w.name === "Meena").totalAssigned === 1, "Coming days do not count as workload yet", r.data);

    // The week goes on: as if the last three days had not been made yet
    await CareTask.deleteMany({ title: "Bath", dueDate: { $gt: day(4) } });
    await TaskRepeat.updateOne({ title: "Bath" }, { madeUntil: day(4) });
    await Promise.all(Array.from({ length: 8 }, () => upcoming()));
    check(same(await dates("Bath"), week), "Eight phones asking at once make each new day once", await dates("Bath"));
    await CareTask.deleteMany({ title: "Sent twice" });
    await TaskRepeat.updateOne({ title: "Sent twice" }, { madeUntil: day(-20) });
    await upcoming();
    check((await dates("Sent twice"))[0] === day(-1), "Nobody opened the app for weeks: old days do not pile up", await dates("Sent twice"));

    // Done
    const list = await saved("Bath");
    r = await call("PATCH", `${url}/${bath.id}/status`, { status: "COMPLETED" }, meena.tokens.accessToken);
    check(r.data.task.status === "COMPLETED" && (await saved("Bath")).filter((x) => x.status === "PENDING").length === 7, "Done today: the other days are still open", r);

    // One day
    r = await call("PATCH", `${url}/${list[1]._id}`, { title: "Bath", exactTime: "11:00", editVersion: 0 }, asha);
    check(r.status === 200 && (await saved("Bath")).filter((x) => x.exactTime === "11:00").length === 1, "Only this day: the others keep their time", r);
    r = await call("DELETE", `${url}/${list[2]._id}`, null, asha);
    await upcoming();
    check(r.status === 200 && same(await dates("Bath"), week.filter((d) => d !== day(2))), "Only this day deleted: it does not come back", await dates("Bath"));

    // This and all coming days
    r = await call("PATCH", `${url}/${list[3]._id}`, { exactTime: "07:30", location: "Bathroom", scope: "following", dueDate: day(6), editVersion: 0 }, asha);
    let now = await saved("Bath");
    check(r.status === 200 && now.filter((x) => x.exactTime === "07:30").map((x) => x.dueDate).join() === week.slice(3).join(), "All coming days get the new time, the days before do not", now);
    check(r.data.task.dueDate === day(3) && now[0].status === "COMPLETED", "The days themselves do not move, and what is done stays", r);
    r = await call("PATCH", `${url}/${list[4]._id}`, { title: "Old form", scope: "following", editVersion: 0 }, asha);
    check(r.status === 409 && r.code === "EDIT_CONFLICT" && (await saved("Old form")).length === 0, "An older form cannot overwrite it", r);

    // Other days
    const drop = weekday(day(3));
    r = await call("PATCH", `${url}/${list[3]._id}`, { scope: "following", repeat: { days: EVERY.filter((d) => d !== drop) } }, asha);
    check(r.status === 200 && r.data.task.id !== String(list[3]._id) && r.data.task.dueDate === day(4), "Its weekday is taken out: the answer is the next day", r);
    check(!(await dates("Bath")).includes(day(3)), "And that day is gone", await dates("Bath"));
    r = await call("PATCH", `${url}/${r.data.task.id}`, { scope: "following", repeat: { days: EVERY } }, asha);
    now = await dates("Bath");
    check(r.status === 200 && r.data.task.repeat.days.length === 7 && !now.includes(day(2)) && new Set(now).size === now.length && now.includes(day(7)), "Every day again: no day twice, and the deleted day stays deleted", now);

    // Stop, and start from a normal task
    const walk = await saved("Later walk");
    r = await call("PATCH", `${url}/${walk[1]._id}`, { scope: "following", repeat: null }, asha);
    await upcoming();
    check(r.status === 200 && r.data.task.repeat === null && same(await dates("Later walk"), [day(20), day(21)]), "Only once: this day stays, the coming ones go", await dates("Later walk"));
    const once = (await saved("Once only"))[0];
    r = await call("PATCH", `${url}/${once._id}`, { scope: "following", repeat: { days: EVERY } }, asha);
    check(r.status === 200 && r.data.task.id === String(once._id) && same(await dates("Once only"), week), "A normal task starts to repeat, without a second one today", await dates("Once only"));

    // Delete all coming
    r = await call("DELETE", `${url}/${list[5]._id}?scope=following`, null, meena.tokens.accessToken);
    check(r.status === 403, "The helper may not delete it", r);
    r = await call("DELETE", `${url}/${list[5]._id}?scope=following`, null, asha);
    await TaskRepeat.updateOne({ title: "Bath" }, { madeUntil: day(4) });
    await upcoming();
    now = await saved("Bath");
    check(r.status === 200 && now.every((x) => x.dueDate < day(5)) && now[0].status === "COMPLETED", "This and all coming days are gone and do not come back; done and earlier days stay", now.map((x) => x.dueDate));
    const left = await call("GET", `${url}/${bath.id}`, null, asha);
    check(left.data.task.repeat.active === false, "The days that stay say that it has ended", left);
    check((await saved("Physiotherapy")).length > 0 && (await saved("Once only")).length === 8, "Other repeating tasks are untouched");

    // Somebody leaves
    await add({ title: "Massage", repeat: { days: EVERY }, assignedTo: meena.user.id });
    await CareCircleMember.updateOne({ careCircle: circle.id, user: meena.user.id }, { membershipStatus: "INACTIVE" });
    await CareTask.deleteMany({ title: "Massage", dueDate: day(7) });
    await TaskRepeat.updateOne({ title: "Massage" }, { madeUntil: day(6) });
    await upcoming();
    check((await saved("Massage")).at(-1).dueDate === day(7) && (await saved("Massage")).at(-1).assignedTo === null, "New days of somebody who left are for anyone", (await saved("Massage")).at(-1));

    // The family is deleted with the account
    r = await call("DELETE", "auth/me", { password: "Pass1234" }, asha);
    check(r.status === 200 && (await TaskRepeat.countDocuments()) === 0 && (await CareTask.countDocuments()) === 0, "Deleting the family deletes its repeating tasks", r);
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
