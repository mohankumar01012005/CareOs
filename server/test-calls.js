/**
 * Audio and video calls, with a pretend push service and a pretend LiveKit: node test-calls.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const http = require("http");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:5094";
process.env.SMTP_HOST = "";
process.env.LIVEKIT_URL = "ws://127.0.0.1:5095/";
process.env.LIVEKIT_API_KEY = "testkey";
process.env.LIVEKIT_API_SECRET = "test-secret-that-is-long-enough-123";

const app = require("./server");
const Call = require("./src/models/Call");
const { closeForgottenCalls } = require("./src/controllers/call.controller");

const listen = (port, onBody) => {
  const s = http.createServer((req, res) => {
    let text = "";
    req.on("data", (d) => (text += d)).on("end", () => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(onBody(JSON.parse(text), req)));
    });
  });
  return new Promise((r) => s.listen(port, "127.0.0.1", () => r(s)));
};
const pushes = [];
const closed = [];

const BASE = "http://localhost:5093/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_calls_${Date.now()}` });
  const servers = [
    await listen(5094, (messages) => (pushes.push(...messages), { data: messages.map(() => ({ status: "ok" })) })),
    await listen(5095, (body, req) => {
      const { video, iss } = jwt.verify(req.headers.authorization.slice(7), process.env.LIVEKIT_API_SECRET);
      if (video.roomCreate && iss === "testkey") closed.push(body.room);
      return {};
    }),
  ];
  try {
    servers.push(await new Promise((r) => { const s = app.listen(5093, () => r(s)); }));
    const join = async (name, email) => {
      const d = await must("POST", "/auth/register", null, { name, email, password: "Test1234" });
      return { token: d.tokens.accessToken, id: d.user.id ?? d.user._id };
    };
    const asha = await join("Asha", "a@example.com");
    const newCircle = async (who, name) => (await must("POST", "/care-circles", who.token, { name, recipient: { fullName: "Amma", dateOfBirth: "1950-01-01", gender: "female" } })).careCircle.id;
    const circleId = await newCircle(asha, "Family");
    const member = async (name, email, role) => {
      const who = await join(name, email);
      const invite = await must("POST", `/care-circles/${circleId}/invitations`, asha.token, { email, role });
      await must("POST", `/invitations/${invite.token}/accept`, who.token);
      return who;
    };
    const ravi = await member("Ravi", "r@example.com", "FAMILY_MEMBER");
    const lata = await member("Lata", "l@example.com", "PAID_CARETAKER");
    const doctor = await member("Dr Rao", "d@example.com", "PAID_DOCTOR");
    const stranger = await join("Other", "o@example.com");
    for (const [who, n, language] of [[asha, 1, "en"], [ravi, 2, "hi"], [ravi, 22, "en"], [lata, 3, "te"], [doctor, 4, "en"]]) {
      await must("POST", "/notifications/devices", who.token, { token: `ExponentPushToken[phone${n}]`, language });
    }
    const calls = `/care-circles/${circleId}/calls`;
    const rung = () => pushes.splice(0);
    const to = (list, n) => list.filter((m) => m.to === `ExponentPushToken[phone${n}]`);
    const start = (who, other, video = false) => must("POST", calls, who.token, { with: other, video });
    const act = (who, id, what) => call("POST", `${calls}/${id}/${what}`, who.token, {});
    const get = async (who, id) => (await must("GET", `${calls}/${id}`, who.token)).call;
    const stateOf = (c, who) => c.people.find((p) => p.id === who.id)?.state;
    const later = (id, change) => Call.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: change });
    const past = (seconds) => new Date(Date.now() - seconds * 1000);
    rung();

    check((await must("GET", "/auth/options")).calls === true, "the app can ask whether calls are on");

    // One to one: ring, answer, hang up
    let d = await start(asha, ravi.id, true);
    let id = d.call.id;
    let p = rung();
    check(p.length === 2 && to(p, 2).length === 1 && to(p, 22).length === 1, "only the person who is called rings, on both phones", p.map((m) => m.to));
    check(p.every((m) => m.data.type === "CALL" && m.data.callId === id && m.data.video === true && m.data.slip && m.channelId === "calls" && m.priority === "high" && m.ttl === 45), "loud push that ends by itself", p[0]);
    check(to(p, 22)[0].body.startsWith("Asha is calling you") && to(p, 2)[0].body.includes("कॉल कर रहे"), "in the language of the phone", p.map((m) => m.body));
    const ticket = jwt.verify(d.room.token, process.env.LIVEKIT_API_SECRET);
    check(d.room.url === "ws://127.0.0.1:5095" && ticket.video.room === id && ticket.video.roomJoin && !ticket.video.roomCreate && ticket.sub === asha.id && ticket.iss === "testkey", "the ticket is for this room and person only", ticket);
    check(d.call.ringSeconds > 40 && stateOf(d.call, ravi) === "RINGING" && !d.call.people.find((x) => x.id === ravi.id).ringing, "calling, but not known to ring yet", d.call);

    const slip = to(p, 2)[0].data.slip;
    let r = await call("POST", "/notifications/call", null, { call: slip, action: "ringing" });
    check(r.data.ringing === true, "the phone says that it rings, without a login", r);
    check((await get(asha, id)).people.find((x) => x.id === ravi.id).ringing === true, "the caller sees it");
    check((await call("POST", "/notifications/call", null, { call: "wrong", action: "decline" })).status === 400, "a wrong slip is refused");
    check((await call("POST", "/notifications/received", null, { received: slip })).status === 400, "a call slip does not work for chat messages");

    check((await act(stranger, id, "answer")).status === 403, "strangers cannot answer");
    check((await act(lata, id, "answer")).status === 404, "somebody else of the family cannot listen in");
    check((await call("GET", `${calls}/${id}`, lata.token)).status === 404, "or see the call");
    check((await must("GET", `${calls}/open`, ravi.token)).calls[0]?.slip, "a phone without push finds the call too");
    check((await must("GET", `${calls}/open`, lata.token)).calls.length === 0, "others do not");

    r = await act(ravi, id, "answer");
    check(r.status === 200 && r.data.call.answeredAt && r.data.room.token && stateOf(r.data.call, ravi) === "JOINED", "answered", r);
    p = rung();
    check(p.length === 2 && p.every((m) => m.data.type === "CALL_STOPPED" && !m.title && !m.body && !m.sound), "the other phone of the same person stops, silently", p);
    check((await call("POST", "/notifications/call", null, { call: slip, action: "ringing" })).data.ringing === false, "nothing rings any more");
    check((await call("POST", calls, lata.token, { with: ravi.id })).code === "PERSON_BUSY", "somebody in a call is busy");
    p = rung();
    check(p.length === 2 && p.every((m) => m.data.type === "CALL_MISSED") && to(p, 22)[0].title === "Missed call", "and is told about it", p);

    const before = (await must("GET", `/care-circles/${circleId}/changes`, asha.token)).changes.calls;
    check((await act(asha, id, "alive")).data.call.endedAt === null, "still here");
    check((await must("GET", `/care-circles/${circleId}/changes`, asha.token)).changes.calls === before, "which does not wake up the other apps");
    r = await act(ravi, id, "leave");
    check(r.data.call.endedAt && closed.includes(id), "one hangs up: over for both, and the room is closed", r);
    check(rung().length === 0, "no missed call after talking");
    check((await act(asha, id, "answer")).code === "CALL_OVER", "nobody can come in after the end");
    check((await must("GET", `/care-circles/${circleId}/changes`, asha.token)).changes.calls > before, "open apps learn about it");

    // Declined, on the lock screen
    id = (await start(asha, ravi.id)).call.id;
    r = await call("POST", "/notifications/call", null, { call: to(rung(), 2)[0].data.slip, action: "decline" });
    let c = await get(asha, id);
    check(r.data.ringing === false && c.endedAt && stateOf(c, ravi) === "DECLINED" && !c.answeredAt, "declined without opening the app", c);
    check(rung().every((m) => m.data.type === "CALL_STOPPED"), "is not a missed call");
    // Taken on the lock screen just before the time is over: the app needs a moment to open
    id = (await start(asha, ravi.id)).call.id;
    const late = to(rung(), 2)[0].data;
    check(late.personId === asha.id, "the phone knows whom to call back", late);
    await later(id, { ringUntil: new Date(Date.now() + 1500) });
    await call("POST", "/notifications/call", null, { call: late.slip, action: "accepting" });
    await new Promise((done) => setTimeout(done, 1600));
    check((await act(ravi, id, "answer")).status === 200, "the ringing waits for an app that is being opened");
    await act(asha, id, "leave");
    rung();
    // In the app
    id = (await start(asha, ravi.id)).call.id;
    check((await act(ravi, id, "decline")).data.call.endedAt, "declined in the app");
    rung();

    // The caller gives up
    id = (await start(asha, ravi.id)).call.id;
    rung();
    await act(asha, id, "leave");
    p = rung();
    check(p.length === 2 && p.every((m) => m.data.type === "CALL_MISSED" && m.data.callId === id && m.title && !m.data.slip), "the caller gives up: stops ringing, missed call", p);
    r = (await must("GET", "/notifications?all=1", ravi.token)).notifications.filter((n) => n.type === "CALL_MISSED");
    check(r.length === 2 && r[0].data.actorName === "Asha" && r[0].data.callId === id && r[0].data.video === false, "also behind the bell", r);
    check(!(await must("GET", "/notifications", ravi.token)).notifications.some((n) => n.type === "CALL_MISSED"), "old app versions do not get the unknown type");

    // Nobody answers
    id = (await start(asha, ravi.id)).call.id;
    rung();
    await later(id, { ringUntil: past(1) });
    const polls = await Promise.all([get(asha, id), get(ravi, id), get(asha, id), act(asha, id, "alive")]);
    check(polls[0].endedAt && stateOf(await get(asha, id), ravi) === "MISSED", "stops after 45 seconds");
    check(rung().length === 2, "and tells it once, also when several ask at the same moment");
    check((await act(ravi, id, "answer")).status === 410, "too late to answer");

    // Both at the same moment
    let both = await Promise.all([start(asha, ravi.id), start(ravi, asha.id)]);
    check(both[0].call.id === both[1].call.id, "both call each other at once: one call", both.map((b) => b.call.id));
    c = await get(asha, both[0].call.id);
    check(!c.endedAt && c.answeredAt && stateOf(c, asha) === "JOINED" && stateOf(c, ravi) === "JOINED", "and both are in it", c);
    // A phone dies
    await Call.collection.updateOne({ _id: new mongoose.Types.ObjectId(c.id), "people.user": new mongoose.Types.ObjectId(ravi.id) }, { $set: { "people.$.lastSeenAt": past(80) } });
    check((await get(asha, c.id)).endedAt, "a phone that went off ends the call");
    rung();

    // My old call was not closed
    const old = (await start(asha, ravi.id)).call.id;
    await act(ravi, old, "answer");
    rung();
    const fresh = await start(asha, lata.id);
    check((await get(ravi, old)).endedAt && !fresh.call.endedAt, "a new call leaves the old one");
    await act(asha, fresh.call.id, "leave");
    rung();

    // Every role can call every role
    const meera = await member("Meera", "m@example.com", "SUB_CARETAKER");
    const papa = await member("Papa", "p@example.com", "FAMILY_MEMBER");
    const { members } = await must("GET", `/care-circles/${circleId}`, asha.token);
    const memberId = (name) => members.find((m) => m.user.name === name).id;
    await must("PATCH", `/care-circles/${circleId}/members/${memberId("Papa")}`, asha.token, { role: "CARE_RECEIVER" });
    const roles = { main: asha, second: meera, family: ravi, helper: lata, doctor, patient: papa };
    const failed = [];
    for (const [from, a] of Object.entries(roles)) {
      for (const [other, b] of Object.entries(roles)) {
        if (a === b) continue;
        const made = await call("POST", calls, a.token, { with: b.id, video: true });
        const taken = made.status === 201 && (await act(b, made.data.call.id, "answer"));
        if (!taken || taken.status !== 200 || !taken.data.room.token) failed.push(`${from} -> ${other}`);
        if (made.data?.call) await act(a, made.data.call.id, "leave");
      }
    }
    check(!failed.length, "every role can call every other role, and they can answer", failed);
    const group = [];
    for (const [from, a] of Object.entries(roles)) {
      const made = await start(a, "all");
      if (made.call.people.filter((x) => x.state === "RINGING").length !== 5) group.push(from);
      await act(a, made.call.id, "leave");
    }
    check(!group.length, "every role can call everyone, and all the others ring", group);
    for (const name of ["Meera", "Papa"]) await must("DELETE", `/care-circles/${circleId}/members/${memberId(name)}`, asha.token);
    rung();

    // Everyone
    both = await Promise.all([start(asha, "all", true), start(ravi, "all")]);
    id = both[0].call.id;
    check(id === both[1].call.id, "two people call everyone at once: one call");
    await act(asha, id, "leave");
    await act(ravi, id, "leave");
    check((await get(asha, id)).endedAt, "over when nobody is in it");
    rung();
    d = await start(asha, "all");
    id = d.call.id;
    p = rung();
    check(p.length === 4 && !to(p, 1).length && to(p, 4).length === 1, "everyone rings, the doctor too, but not me", p.map((m) => m.to));
    check(to(p, 22)[0].body.includes("everyone in Amma's group"), "and it says so", to(p, 22)[0]);
    c = (await act(lata, id, "decline")).data.call;
    check(!c.endedAt && stateOf(c, ravi) === "RINGING", "one declines, the others go on");
    await act(ravi, id, "answer");
    c = (await act(doctor, id, "answer")).data.call;
    check(stateOf(c, doctor) === "JOINED" && c.people.length === 4, "the doctor answers", c);
    c = (await act(lata, id, "answer")).data.call;
    check(stateOf(c, lata) === "JOINED", "and the one who declined, later");
    c = (await act(asha, id, "leave")).data.call;
    check(!c.endedAt && c.people.filter((x) => x.state === "JOINED").length === 3, "the one who called leaves, the others go on");
    check((await must("GET", `${calls}/open`, asha.token)).calls[0].id === id, "and can come back");
    c = (await start(asha, "all")).call;
    check(c.id === id && stateOf(c, asha) === "JOINED", "calling everyone again comes back too");
    for (const who of [asha, ravi, lata]) await act(who, id, "leave");
    c = await get(asha, id);
    check(!c.endedAt, "one person may stay");
    await act(doctor, id, "leave");
    check((await get(asha, id)).endedAt, "the last one ends it");
    rung();
    id = (await start(asha, "all")).call.id;
    await later(id, { ringUntil: past(1) });
    check((await get(asha, id)).endedAt, "nobody answers: over");
    rung();

    // History
    r = await must("GET", calls, ravi.token);
    check(r.calls.length > 5 && r.calls.every((x) => x.endedAt && x.people.some((y) => y.id === ravi.id)) && !r.hasMore, "history with my calls only", r.calls.length);
    check((await must("GET", `${calls}?before=${r.calls[2].id}`, ravi.token)).calls[0].id === r.calls[3].id, "older ones");
    check(!(await must("GET", calls, stranger.token).catch(() => null)), "not for strangers");

    // Mistakes
    check((await call("POST", calls, asha.token, { with: asha.id })).status === 400, "not myself");
    check((await call("POST", calls, asha.token, { with: stranger.id })).code === "CALL_NOBODY", "not somebody outside the family");
    check((await call("POST", calls, asha.token, { with: "x" })).status === 400, "not nonsense");
    check((await call("POST", `/care-circles/${await newCircle(stranger, "Alone")}/calls`, stranger.token, { with: "all" })).code === "CALL_NOBODY", "nobody else in the family");
    check((await call("POST", calls, stranger.token, { with: "all" })).status === 403, "strangers cannot call in");

    // Phones off: the 15 minute job
    id = (await start(asha, ravi.id)).call.id;
    rung();
    await later(id, { createdAt: past(600), ringUntil: past(500), "people.0.lastSeenAt": past(590) });
    check((await closeForgottenCalls()) === 1 && rung().length === 2, "forgotten calls are closed, with a missed call");

    // Member removed during a call
    id = (await start(asha, lata.id)).call.id;
    await act(lata, id, "answer");
    const people = (await must("GET", `/care-circles/${circleId}`, asha.token)).members;
    await must("DELETE", `/care-circles/${circleId}/members/${people.find((m) => m.user.name === "Lata").id}`, asha.token);
    check((await act(lata, id, "alive")).status === 403, "somebody removed from the family is out");
    await act(asha, id, "leave");

    const secret = process.env.LIVEKIT_API_SECRET;
    process.env.LIVEKIT_API_SECRET = "";
    check((await call("POST", calls, asha.token, { with: ravi.id })).code === "CALLS_NOT_CONFIGURED" && (await must("GET", "/auth/options")).calls === false, "off while the settings are missing");
    process.env.LIVEKIT_API_SECRET = secret;
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    servers.forEach((s) => s.close());
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
