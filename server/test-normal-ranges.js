/**
 * The patient's own normal ranges and the alerts they decide: node test-normal-ranges.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";

const app = require("./server");

const BASE = "http://localhost:5087/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_ranges_${Date.now()}` });
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5087, () => r(s));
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

    const url = `${c}/health/baseline`;
    const put = (body, token = asha) => call("PUT", url, token, body);
    const read = (systolic, diastolic) =>
      must("POST", `${c}/health/vitals`, meena, { vitalType: "BLOOD_PRESSURE", measurements: { systolic, diastolic } });
    const last = async () => (await call("GET", `${c}/health/vitals?limit=1`, asha)).vitalReadings[0];

    check((await call("GET", url, ravi)).isDefault === true, "starts with the standard ranges");
    await read(150, 85);
    check((await last()).alertSeverity === "WARNING", "150/85 is high with the standard range");

    let r = await put({ bpSystolicMax: 160, bpDiastolicMax: 95 });
    check(r.status === 200 && r.baseline.bpSystolicMax === 160 && r.baseline.bpSystolicMin === 90, "a caretaker changes one range, the others stay", r);
    check(r.baseline.configuredBy?.name === "Asha", "it says who set it", r.baseline?.configuredBy);
    await read(150, 85);
    check((await last()).alertSeverity === "NORMAL", "150/85 is normal for this patient now");
    await read(165, 85);
    check((await last()).alertSeverity === "WARNING", "165/85 is still high");
    await read(185, 85);
    check((await last()).alertSeverity === "CRITICAL", "danger limits stay");

    const refused = async (name, body, field) => {
      r = await put(body);
      check(r.status === 400 && r.code === "VALIDATION_ERROR" && r.field === field, name, r);
    };
    await refused("lowest above highest", { bpDiastolicMin: 96 }, "bpDiastolicMin");
    await refused("lowest equal to highest", { heartRateMin: 80, heartRateMax: 80 }, "heartRateMin");
    await refused("highest inside the danger zone", { bpSystolicMax: 180 }, "bpSystolicMax");
    await refused("oxygen inside the danger zone", { spO2Min: 88 }, "spO2Min");
    await refused("sugar below the danger limit", { bloodSugarFastingMin: 50 }, "bloodSugarFastingMin");
    await refused("an impossible number", { temperatureMax: 120 }, "temperatureMax");
    r = await call("GET", url, asha);
    check(r.baseline.bpDiastolicMin === 60 && r.baseline.bpSystolicMax === 160, "a refused change saves nothing", r.baseline);
    check((await put({ bpSystolicMax: 150 }, meena)).status === 403, "a helper cannot change ranges");
    check((await put({ bpSystolicMax: 150 }, ravi)).status === 403, "family cannot change ranges");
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
