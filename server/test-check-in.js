/**
 * "I am OK today": the patient's one-tap messages, who hears about them, and the alert when nothing came.
 * node test-check-in.js — uses a fake local push server and a temporary database (dropped at the end).
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:5132";

const app = require("./server");
const CareCircle = require("./src/models/CareCircle");
const CareCircleMember = require("./src/models/CareCircleMember");
const CheckIn = require("./src/models/CheckIn");
const CheckInPlan = require("./src/models/CheckInPlan");
const Notification = require("./src/models/Notification");
const { PUSH_TEXT } = require("./src/utils/notify.util");
const { runCheckIns } = require("./src/jobs/checkIns");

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
  const res = await fetch(`http://localhost:5133/api${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const day = (offset) => new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);
const D = day(-2);
const at = (time, date = D) => Date.parse(`${date}T${time}:00+05:30`);
const to = (sent) => sent.map((m) => m.to.slice(18, -1)).sort().join();

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_checkin_${Date.now()}` });
  await Promise.all([CheckIn.init(), CheckInPlan.init(), Notification.init()]);
  await new Promise((r) => pushServer.listen(5132, "127.0.0.1", r));
  const server = await new Promise((r) => {
    const s = app.listen(5133, () => r(s));
  });
  try {
    const main = (await call("POST", "/auth/register", null, { name: "Asha", email: "main@example.com", password: "Test1234" })).data.tokens.accessToken;
    const circleId = (await call("POST", "/care-circles", main, { name: "Papa care", recipient: { fullName: "Ramesh" } })).data.careCircle.id;
    const circle = `/care-circles/${circleId}`;
    const url = `${circle}/checkin`;
    const people = { main };
    for (const [key, role] of [["family", "FAMILY_MEMBER"], ["helper", "PAID_CARETAKER"], ["doctor", "PAID_DOCTOR"], ["patient", "FAMILY_MEMBER"]]) {
      const invite = await call("POST", `${circle}/invitations`, main, { email: `${key}@example.com`, role });
      people[key] = (await call("POST", `/invitations/${invite.data.token}/accept-and-register`, null, { name: key === "patient" ? "Ramesh" : key, password: "Test1234" })).data.tokens.accessToken;
    }
    for (const key in people)
      await call("POST", "/notifications/devices", people[key], { token: `ExponentPushToken[${key}]`, language: key === "main" ? "hi" : "en" });
    let r = await call("GET", url, main);
    check(r.data.hasPatient === false && !r.data.plan.on, "Nobody uses CareOS as the patient yet", r);
    const members = (await call("GET", circle, main)).data.members;
    const patientMember = members.find((m) => m.user.name === "Ramesh").id;
    await call("PATCH", `${circle}/members/${patientMember}`, main, { role: "CARE_RECEIVER" });
    takePushes();

    // Who may tap
    for (const key of ["main", "family", "helper", "doctor"]) {
      r = await call("POST", url, people[key], { feeling: "OK" });
      check(r.status === 403, `Not for: ${key}`, r);
    }
    check((await runCheckIns(at("10:30"))).alerts === 0, "Never used: no alert");

    // Tapping
    const live = async () => (await call("GET", `${circle}/changes`, main)).data.changes.checkin;
    const before = await live();
    const id = "a".repeat(24);
    r = await call("POST", url, people.patient, { id, feeling: "OK" });
    let sent = takePushes();
    check(r.status === 201 && r.data.entry.feeling === "OK" && r.data.entry.date === day(0), "The patient taps I am OK today", r);
    check(to(sent) === "family,helper,main", "Family, caretaker and helper hear about it; not the doctor or the patient", to(sent));
    check(sent.find((m) => m.to.includes("family")).body === "👍 Ramesh is OK today." && sent.every((m) => m.channelId === "family"), "English text, normal sound", sent);
    check(sent.find((m) => m.to.includes("main")).body.includes("ठीक हैं"), "Hindi text", sent);
    check((await live()) === before + 1, "Open apps see it by themselves");
    r = await call("POST", url, people.patient, { id, feeling: "OK" });
    const again = await call("POST", url, people.patient, { feeling: "OK" });
    check(r.status === 200 && again.status === 200 && !takePushes().length && (await CheckIn.countDocuments()) === 1, "A second tap, or sending it twice, tells nobody again", [r, again]);
    for (const feeling of ["UNWELL", "CALL_ME", "COME", "NEED_THINGS"]) {
      r = await call("POST", url, people.patient, { feeling });
      sent = takePushes();
      check(r.status === 201 && sent.length === 3 && sent.every((m) => m.channelId === "check_in" && m.data.type === "CHECK_IN"), `${feeling}: sent to three people, louder`, [r, sent]);
    }
    await call("POST", url, people.patient, { feeling: "NEED_THINGS" });
    check(!takePushes().length, "The same request again at once is a double tap");
    r = await call("POST", url, people.patient, { feeling: "OK" });
    check(r.status === 201 && takePushes().length === 3, "Better again: I am OK after another message is news", r);
    check((await call("POST", url, people.patient, { feeling: "HAPPY" })).status === 400, "Unknown message refused");
    r = await call("GET", url, people.family);
    check(r.data.entries.length === 6 && r.data.entries[0].feeling === "OK" && r.data.hasPatient, "The family sees the messages, newest first", r);
    r = await call("POST", url, people.patient, { feeling: "OK", at: new Date(Date.now() - 26 * 3600_000).toISOString() });
    check(r.status === 201 && r.data.entry.date !== day(0) && !takePushes().length, "Yesterday's tap, sent late: saved, no push", r);
    const list = (await call("GET", "/notifications?all=1", people.family)).data.notifications;
    check(list.filter((n) => n.type === "CHECK_IN").length === 6 && list[0].data.feeling === "OK", "Behind the bell too", list[0]);

    // The time
    r = await call("GET", url, main);
    check(r.data.plan.on && r.data.plan.time === "10:00", "The first tap turned the morning alert on, 10:00", r.data.plan);
    check((await call("PUT", `${url}/plan`, people.family, { on: true, time: "09:00" })).status === 403, "A family member cannot change the time");
    check((await call("PUT", `${url}/plan`, main, { on: true, time: "03:00" })).status === 400, "Not in the middle of the night");
    r = await call("PUT", `${url}/plan`, main, { on: true, time: "09:00", editVersion: 0 });
    check(r.data.plan.time === "09:00", "The caretaker changes it", r);
    r = await call("PUT", `${url}/plan`, people.patient, { on: true, time: "11:00", editVersion: 0 });
    check(r.status === 409 && r.code === "EDIT_CONFLICT", "Somebody else changed it meanwhile", r);

    // Nothing came
    await CheckInPlan.updateOne({}, { since: new Date(at("00:00", day(-5))) });
    takePushes();
    check((await runCheckIns(at("07:45"))).reminders === 0, "Too early for a reminder");
    r = await runCheckIns(at("08:00"));
    sent = takePushes();
    check(r.reminders === 1 && to(sent) === "patient" && sent[0].body.includes("I am OK today"), "One hour before: only the patient is reminded", sent);
    check((await runCheckIns(at("08:15"))).reminders === 0, "Only once");
    const both = await Promise.all([runCheckIns(at("09:00")), runCheckIns(at("09:00"))]);
    sent = takePushes();
    check(both[0].people + both[1].people === 3 && to(sent) === "family,helper,main", "The time is over: the family is told once, also when it runs twice", [both, to(sent)]);
    check(sent.find((m) => m.to.includes("family")).body === 'Ramesh has not said "I am OK" by 9:00 AM. Please call.' && sent[0].channelId === "check_in", "Text of the alert", sent);
    check((await runCheckIns(at("09:15"))).people === 0, "Not again the same day");
    await CheckIn.create({ careCircle: circleId, feeling: "UNWELL", at: at("07:00", day(-1)), date: day(-1), createdBy: new mongoose.Types.ObjectId() });
    r = await runCheckIns(at("09:00", day(-1)));
    check(!r.alerts && !r.reminders, "Any message counts as a sign of life", r);
    await CheckIn.deleteMany({});
    check((await runCheckIns(at("13:00", day(-1)))).alerts === 0, "Four hours later it is too late");
    await CheckInPlan.updateOne({}, { since: new Date(at("09:30", day(-1))) });
    check((await runCheckIns(at("10:00", day(-1)))).alerts === 0, "Turned on after the time: starts the next day");
    await CheckInPlan.updateOne({}, { since: new Date(at("00:00", day(-5))) });
    await CareCircleMember.updateOne({ _id: patientMember }, { membershipStatus: "INACTIVE" });
    check((await runCheckIns(at("09:00", day(-1)))).alerts === 0, "The patient left the group: no alert");
    await CareCircleMember.updateOne({ _id: patientMember }, { membershipStatus: "ACTIVE" });
    await CareCircle.updateOne({ _id: circleId }, { status: "ARCHIVED" });
    check((await runCheckIns(at("09:00", day(-1)))).alerts === 0, "Archived family: no alert");
    await CareCircle.updateOne({ _id: circleId }, { status: "ACTIVE" });
    const { editVersion } = (await call("GET", url, main)).data.plan;
    await call("PUT", `${url}/plan`, main, { on: false, time: "09:00", editVersion });
    await call("POST", url, people.patient, { feeling: "OK" });
    check((await call("GET", url, main)).data.plan.on === false, "Turned off stays off after the next tap");
    await CheckIn.deleteMany({});
    await CheckInPlan.updateOne({}, { since: new Date(at("00:00", day(-5))) });
    check((await runCheckIns(at("09:00", day(-1)))).alerts === 0, "Off: no alert");

    const texts = Object.values(PUSH_TEXT).every((l) =>
      ["OK", "UNWELL", "CALL_ME", "COME", "NEED_THINGS"].every((feeling) => l.CHECK_IN[1]({ patientName: "R", feeling })?.includes("R")) &&
      l.CHECK_IN_MISSED[1]({ patientName: "R", time: "10:00" }).includes("10:00 AM") && l.CHECK_IN_REMINDER[1]({}));
    check(texts, "All texts exist in all five languages");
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
