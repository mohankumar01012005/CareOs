/**
 * When somebody last opened the app, shown to their family: node test-last-active.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";

const app = require("./server");
const User = require("./src/models/User");

const BASE = "http://localhost:5092/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_active_${Date.now()}` });
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5092, () => r(s));
    });
    const signUp = async (name) =>
      (await must("POST", "/auth/register", null, { name, email: `${name.toLowerCase()}@example.com`, password: "Test1234" })).tokens.accessToken;
    const asha = await signUp("Asha");
    const newCircle = async (token, fullName) =>
      (await must("POST", "/care-circles", token, { name: `${fullName} care`, recipient: { fullName, dateOfBirth: "1950-01-01", gender: "female" } })).careCircle.id;
    const circleId = await newCircle(asha, "Amma");
    const c = `/care-circles/${circleId}`;
    const join = async (name, role) => {
      const invite = await must("POST", `${c}/invitations`, asha, { email: `${name.toLowerCase()}@example.com`, role });
      return (await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name, password: "Test1234" })).tokens.accessToken;
    };
    const ravi = await join("Ravi", "FAMILY_MEMBER");
    const raviUser = () => User.findOne({ email: "ravi@example.com" });
    const seen = async () => (await must("GET", c, asha)).members.find((m) => m.user.name === "Ravi").user.lastActiveAt;
    const setSeen = (minutesAgo) => User.updateOne({ email: "ravi@example.com" }, { lastActiveAt: new Date(Date.now() - minutesAgo * 60000) }, { timestamps: false });

    await User.updateOne({ email: "ravi@example.com" }, { lastActiveAt: null });
    check((await seen()) === null, "nothing is shown for somebody who has not opened the app yet");

    const before = await raviUser();
    await must("GET", "/auth/me", ravi);
    check(Date.now() - new Date(await seen()) < 10000, "opening the app is seen by the family", await seen());
    check(+(await raviUser()).updatedAt === +before.updatedAt, "it does not count as a change of the account");

    await setSeen(2);
    let saved = await seen();
    await must("GET", `${c}/changes`, ravi);
    check((await seen()) === saved, "not saved again within 5 minutes", await seen());
    await setSeen(6);
    saved = await seen();
    await must("GET", `${c}/changes`, ravi);
    check((await seen()) > saved, "saved again after 5 minutes", await seen());

    await setSeen(60);
    saved = await seen();
    check((await call("GET", "/auth/me", "not-a-token")).status === 401 && (await seen()) === saved, "a wrong login does not count");

    await must("POST", `${c}/notes`, ravi, { content: "Hello there", category: "GENERAL" });
    const notes = await must("GET", `${c}/notes`, asha);
    check(!JSON.stringify(notes).includes("lastActiveAt"), "only in the family list, not on every note", notes);
    const stranger = await signUp("Stranger");
    check((await call("GET", c, stranger)).status === 403, "other families cannot see it");

    await must("DELETE", "/auth/me", ravi, { password: "Test1234" });
    const gone = await User.findOne({ accountStatus: "deleted" });
    check(gone && gone.lastActiveAt === null, "wiped when the account is deleted", gone);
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
