/**
 * SOS alerts, with a pretend push service: node test-sos.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:5084";
process.env.SMTP_HOST = "";

const app = require("./server");
const SosAlert = require("./src/models/SosAlert");

const pushes = [];
const pushServer = require("http").createServer((req, res) => {
  let text = "";
  req.on("data", (d) => (text += d)).on("end", () => {
    const messages = JSON.parse(text);
    pushes.push(...messages);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: messages.map(() => ({ status: "ok" })) }));
  });
});

const BASE = "http://localhost:5083/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_sos_${Date.now()}` });
  await new Promise((r) => pushServer.listen(5084, "127.0.0.1", r));
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5083, () => r(s));
    });
    const join = async (name, email) =>
      (await must("POST", "/auth/register", null, { name, email, password: "Test1234" })).tokens.accessToken;
    const asha = await join("Asha", "a@example.com");
    const circleId = (await must("POST", "/care-circles", asha, { name: "Family", recipient: { fullName: "Amma", dateOfBirth: "1950-01-01", gender: "female" } })).careCircle.id;
    const member = async (name, email, role) => {
      const token = await join(name, email);
      const invite = await must("POST", `/care-circles/${circleId}/invitations`, asha, { email, role });
      await must("POST", `/invitations/${invite.token}/accept`, token);
      return token;
    };
    const ravi = await member("Ravi", "r@example.com", "FAMILY_MEMBER");
    const amma = await member("Amma", "m@example.com", "FAMILY_MEMBER");
    const members = (await must("GET", `/care-circles/${circleId}`, asha)).members;
    const ammaMember = members.find((m) => m.user.name === "Amma");
    await must("PATCH", `/care-circles/${circleId}/members/${ammaMember.id}`, asha, { role: "CARE_RECEIVER" });
    const stranger = await join("Other", "o@example.com");
    for (const [token, n, language] of [[asha, 1, "en"], [ravi, 2, "hi"], [amma, 3, "en"]]) {
      await must("POST", "/notifications/devices", token, { token: `ExponentPushToken[phone${n}]`, language });
    }
    const sos = `/care-circles/${circleId}/sos`;
    const rung = () => pushes.splice(0);
    rung();

    // Patient asks for help
    const first = (await must("POST", sos, amma, {})).sos;
    let p = rung();
    check(p.length === 2 && !p.some((m) => m.to.includes("phone3")), "everyone except the sender is told", p);
    check(p.every((m) => m.channelId === "sos" && m.priority === "high" && m.data.type === "SOS" && m.data.sosId === first.id), "on the loud SOS channel", p);
    check(p.some((m) => m.body.includes("Amma needs help now")) && p.some((m) => m.body.includes("मदद चाहिए")), "in each person's language", p);
    check(first.location === null && first.sentBy.name === "Amma", "sent without waiting for the location", first);

    let r = await must("PATCH", `${sos}/${first.id}/location`, amma, { location: { latitude: 18.52, longitude: 73.85, accuracy: 20 } });
    check(r.sos.location.latitude === 18.52, "location added after", r);
    check((await call("PATCH", `${sos}/${first.id}/location`, ravi, { location: { latitude: 1, longitude: 1 } })).status === 404, "only the sender changes the location");
    check((await call("PATCH", `${sos}/${first.id}/location`, amma, { location: { latitude: 200, longitude: 1 } })).status === 400, "impossible location refused");
    check((await call("PATCH", `${sos}/${first.id}/location`, amma, {})).status === 400, "missing location refused");

    // Pressing many times
    const many = await Promise.all([1, 2, 3].map(() => call("POST", sos, amma, {})));
    check(many.every((m) => m.status === 200 && m.data.sos.id === first.id), "pressing again keeps the same alert", many.map((m) => m.status));
    check(rung().length === 0, "and does not ring again within a minute");
    await SosAlert.updateOne({}, { lastPushAt: new Date(Date.now() - 61e3) });
    r = (await must("POST", sos, amma, { location: null })).sos;
    check(rung().length === 2 && r.location.latitude === 18.52, "after a minute it rings again and keeps the location", r);

    // Others see it and answer
    r = (await must("GET", sos, ravi)).alerts;
    check(r.length === 1 && r[0].sentBy.name === "Amma", "family sees the open alert", r);
    await must("POST", `${sos}/${first.id}/helping`, ravi);
    r = (await must("POST", `${sos}/${first.id}/helping`, ravi)).sos;
    check(r.helpers.length === 1 && r.helpers[0].user.name === "Ravi", '"I am coming" counts once', r.helpers);
    r = (await must("POST", `${sos}/${first.id}/helping`, amma)).sos;
    check(r.helpers.length === 1, "the sender cannot answer themselves");
    for (const [m, path] of [["GET", ""], ["POST", ""], ["GET", `/${first.id}`], ["POST", `/${first.id}/resolve`]]) {
      check((await call(m, sos + path, stranger, m === "POST" ? {} : undefined)).status === 403, `strangers: ${m} ${path ? "one alert" : "alerts"} refused`);
    }

    // In the bell list
    r = (await must("GET", "/notifications?all=1", asha)).notifications.filter((n) => n.type === "SOS");
    check(r.length === 2 && r[0].data.actorName === "Amma", "bell list has it", r);
    r = (await must("GET", "/notifications", asha)).notifications;
    check(!r.some((n) => n.type.startsWith("SOS")), "old app versions do not get the unknown type");

    // Over
    rung();
    r = (await must("POST", `${sos}/${first.id}/resolve`, ravi)).sos;
    check(r.resolvedAt && r.resolvedBy.name === "Ravi", "anyone can mark it as over", r);
    p = rung();
    check(p.length === 1 && p[0].data.type === "SOS_OVER" && p[0].channelId === "family", "the others are told, quietly", p);
    await must("POST", `${sos}/${first.id}/resolve`, asha);
    check(rung().length === 0, "only once");
    check((await must("GET", sos, asha)).alerts.length === 0, "no longer open");

    // New and forgotten alerts
    const atOnce = await Promise.all([1, 2, 3, 4].map(() => call("POST", sos, ravi, { location: { latitude: 10, longitude: 20 } })));
    check(new Set(atOnce.map((m) => m.data?.sos.id)).size === 1 && rung().length === 1, "four presses at the same moment: one alert, one ring", atOnce.map((m) => m.status));
    await SosAlert.updateMany({ resolvedAt: null }, { createdAt: new Date(Date.now() - 25 * 36e5) }, { timestamps: false });
    check((await must("GET", sos, asha)).alerts.length === 0, "a forgotten alert stops showing after a day");
    r = (await must("POST", sos, ravi, {})).sos;
    check(r.id !== atOnce[0].data.sos.id && rung().length === 1, "and does not block a new one");

    await must("DELETE", "/auth/me", ravi, { password: "Test1234" });
    check((await SosAlert.countDocuments({ careCircle: circleId })) === 1, "deleting an account removes its alerts and locations");
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
    pushServer.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
