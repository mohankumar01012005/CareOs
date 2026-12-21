/**
 * Visit requests: the family asks the visit's doctor, who accepts, reschedules or cancels (with a note).
 * node test-visit-requests.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "" });

const app = require("./server");
const User = require("./src/models/User");
const Notification = require("./src/models/Notification");
const CareCircleMember = require("./src/models/CareCircleMember");
const { formatDay } = require("./src/utils/clock.util");

const ROOT = "http://localhost:5103";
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
const indianDay = (plus) => new Date(Date.now() + 330 * 60 * 1000 + plus * 86400000).toISOString().slice(0, 10);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_visitreq_${Date.now()}` });
  await Promise.all([User.init(), Notification.init(), CareCircleMember.init()]);
  const server = app.listen(5103);
  try {
    const register = async (name, email) => (await call("POST", "auth/register", { name, email, password: "Pass1234" })).data;
    const ashaAuth = await register("Asha Devi", "asha@example.com");
    const asha = ashaAuth.tokens.accessToken;
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, asha)).data.careCircle;
    const join = async (email, role, name) => {
      const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email, role }, asha);
      return (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data;
    };
    const rao = await join("rao@example.com", "PAID_DOCTOR", "Dr Rao");
    const sen = await join("sen@example.com", "PAID_DOCTOR", "Dr Sen");
    const ravi = await join("ravi@example.com", "FAMILY_MEMBER", "Ravi");
    const meena = await join("meena@example.com", "PAID_CARETAKER", "Meena");
    const raoId = rao.user.id;
    const inbox = async (auth) => (await call("GET", "notifications?all=1", null, auth.tokens.accessToken)).data.notifications || [];
    const latest = async (auth) => (await inbox(auth))[0];
    const visits = `care-circles/${circle.id}/visits`;
    const day = indianDay(3);

    // Asking
    let r = await call("POST", visits, { doctorName: "Dr Rao", doctor: meena.user.id, date: day }, asha);
    check(r.status === 400 && r.code === "DOCTOR_NOT_MEMBER", "Only a doctor of the family can be linked", r);
    r = await call("POST", visits, { doctorName: "City Hospital", date: day }, asha);
    check(r.status === 201 && r.data.visit.request.status === null && (await inbox(rao)).length === 0, "A visit without a linked doctor asks nobody", r);

    r = await call("POST", visits, { doctorName: "Dr Rao", doctor: raoId, date: day, time: "10:30", reason: "Sugar is high" }, asha);
    const visit = r.data?.visit;
    check(r.status === 201 && visit.request.status === "PENDING" && visit.doctor.name === "Dr Rao", "A visit with the doctor waits for them", r);
    let n = await latest(rao);
    check(n?.type === "VISIT_REQUEST" && n.data.visitId === visit.id && n.data.answer === null && n.data.actorName === "Asha Devi", "The doctor is asked", n);
    check((await inbox(sen)).length === 0 && (await inbox(ravi)).length === 0, "Nobody else is asked");

    // Who may answer
    const ans = (auth, body) => call("POST", `${visits}/${visit.id}/answer`, body, auth.tokens.accessToken);
    r = await ans(sen, { answer: "ACCEPT" });
    check(r.status === 403, "Another doctor cannot answer", r);
    r = await call("POST", `${visits}/${visit.id}/answer`, { answer: "ACCEPT" }, asha);
    check(r.status === 403, "The family cannot answer for the doctor", r);
    r = await ans(rao, { answer: "MAYBE" });
    check(r.status === 400, "Only accept, reschedule or cancel", r);

    // Accept
    r = await ans(rao, { answer: "ACCEPT" });
    check(r.status === 200 && r.data.visit.request.status === "ACCEPTED" && r.data.visit.status === "PLANNED", "The doctor accepts", r);
    n = await latest(ravi);
    check(n?.type === "VISIT_REPLY" && n.data.answer === "ACCEPTED" && n.data.actorName === "Dr Rao", "The family is told", n);
    check((await latest(meena))?.type === "VISIT_REPLY", "And the helper");
    check(!(await inbox(sen)).some((x) => x.type === "VISIT_REPLY"), "Not the other doctor");

    // Reschedule
    r = await ans(rao, { answer: "RESCHEDULE", note: "I am at a conference" });
    check(r.status === 400, "Rescheduling needs a day", r);
    r = await ans(rao, { answer: "RESCHEDULE", date: indianDay(-1) });
    check(r.status === 400 && r.code === "DATE_IN_PAST", "Not to a past day", r);
    r = await ans(rao, { answer: "RESCHEDULE", date: day, time: "10:30" });
    check(r.status === 400 && r.code === "SAME_TIME", "Not to the same time", r);
    const later = indianDay(5);
    r = await ans(rao, { answer: "RESCHEDULE", date: later, time: "17:00", note: "I am at a conference that day" });
    const moved = r.data?.visit;
    check(
      r.status === 200 && moved.date === later && moved.time === "17:00" && moved.request.status === "RESCHEDULED" && moved.request.fromDate === day && moved.request.fromTime === "10:30" && moved.request.note === "I am at a conference that day",
      "The doctor moves it, with a reason, and the old time is kept",
      r
    );
    n = await latest(ashaAuth);
    check(n?.type === "VISIT_REPLY" && n.data.answer === "RESCHEDULED" && n.data.date === later && n.data.time === "17:00", "The family hears the new time", n);
    check(!JSON.stringify(n).includes("conference"), "The reason is not in the alert (only in the app)");

    // The family changes the time: the doctor is asked again
    r = await call("PATCH", `${visits}/${visit.id}`, { time: "18:00" }, asha);
    check(r.status === 200 && r.data.visit.request.status === "PENDING" && r.data.visit.request.note === null, "A new time by the family waits for the doctor again", r);
    n = await latest(rao);
    check(n?.type === "VISIT_REQUEST" && n.data.time === "18:00" && n.data.answer === null, "The doctor is asked again", n);
    const asked = (await inbox(rao)).length;
    r = await call("PATCH", `${visits}/${visit.id}`, { place: "Room 4" }, asha);
    check(r.status === 200 && r.data.visit.request.status === "PENDING" && (await inbox(rao)).length === asked, "Changing only the place does not ask again", r);
    await ans(rao, { answer: "ACCEPT" });

    // The doctor can still do the usual things
    r = await call("POST", `${visits}/${visit.id}/questions`, { text: "Can he walk daily?" }, rao.tokens.accessToken);
    check(r.status === 201, "The doctor can still add a question", r);

    // Cancel by the doctor
    r = await ans(rao, { answer: "CANCEL", note: "Please see Dr Sen this week" });
    check(
      r.status === 200 && r.data.visit.status === "CANCELLED" && r.data.visit.request.status === "CANCELLED" && r.data.visit.request.note === "Please see Dr Sen this week",
      "The doctor cancels, with a note",
      r
    );
    check((await latest(ravi))?.data.answer === "CANCELLED", "The family is told it was cancelled");
    r = await ans(rao, { answer: "ACCEPT" });
    check(r.status === 409 && r.code === "VISIT_NOT_PLANNED", "A cancelled visit cannot be answered", r);

    // Planned again by the family → asked again; then the family cancels → the doctor is told
    r = await call("PATCH", `${visits}/${visit.id}`, { status: "PLANNED" }, asha);
    check(r.status === 200 && r.data.visit.request.status === "PENDING" && (await latest(rao)).data.answer === null, "Planned again: the doctor is asked again", r);
    r = await call("PATCH", `${visits}/${visit.id}`, { status: "CANCELLED" }, asha);
    n = await latest(rao);
    check(r.status === 200 && n.type === "VISIT_REQUEST" && n.data.answer === "CANCELLED", "The family cancels: the doctor is told", n);

    // Another doctor, and taking the doctor off
    r = await call("PATCH", `${visits}/${visit.id}`, { status: "PLANNED", doctor: sen.user.id, doctorName: "Dr Sen" }, asha);
    check(r.status === 200 && r.data.visit.request.status === "PENDING" && (await latest(sen))?.type === "VISIT_REQUEST", "A new doctor is asked", r);
    r = await ans(rao, { answer: "ACCEPT" });
    check(r.status === 403, "The old doctor can no longer answer", r);
    r = await call("PATCH", `${visits}/${visit.id}`, { doctor: null, doctorName: "Dr Sen (clinic)" }, asha);
    check(r.status === 200 && r.data.visit.doctor === null && r.data.visit.request.status === null, "Without a linked doctor nothing waits", r);

    // Push texts
    check(formatDay("2026-12-24") === "24 Dec" && formatDay("2026-12-24", "hi") === "24 दिस॰", "Days read well in English and Hindi");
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
