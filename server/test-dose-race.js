/**
 * Doses recorded at the same moment: node test-dose-race.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

const app = require("./server");
const DoseLog = require("./src/models/DoseLog");
const Medication = require("./src/models/Medication");

const BASE = "http://localhost:5094/api";
let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};

const post = async (route, token, body) => {
  const res = await fetch(BASE + route, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const must = async (...args) => {
  const r = await post(...args);
  if (r.status >= 300) throw new Error(`${args[0]}: ${JSON.stringify(r)}`);
  return r;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_dose_${Date.now()}` });
  let server;
  try {
    const indexError = await DoseLog.init().then(() => null, (e) => e.message);
    const unique = (await DoseLog.collection.indexes()).filter((i) => i.unique && i.key.slot);
    check(!indexError && unique.length === 1, "The one-record-per-slot index exists in MongoDB", indexError);

    server = await new Promise((r) => {
      const s = app.listen(5094, () => r(s));
    });
    const reg = await must("/auth/register", null, { name: "Asha", email: "a@example.com", password: "Test1234" });
    const token = reg.data.tokens.accessToken;
    const circle = await must("/care-circles", token, {
      name: "Family",
      recipient: { fullName: "Amma", dateOfBirth: "1950-01-01", gender: "female" },
    });
    const circleId = circle.data.careCircle.id || circle.data.careCircle._id;
    const meds = `/care-circles/${circleId}/medications`;
    const med = await must(meds, token, {
      name: "Metformin",
      dosage: "500 mg",
      startDate: "2026-01-01",
      schedule: [
        { slot: "morning", time: "08:00" },
        { slot: "night", time: "20:30" },
      ],
      stock: { tracked: true, currentQuantity: 20 },
    });
    const medId = med.data.medication.id || med.data.medication._id;
    const dose = (body) => post(`${meds}/${medId}/doses`, token, body);
    const stock = async () => (await Medication.findById(medId)).stock.currentQuantity;
    const count = (filter) => DoseLog.countDocuments({ medication: medId, ...filter });

    const day = "2026-12-01";
    const same = await Promise.all(Array.from({ length: 8 }, () => dose({ slot: "morning", scheduledDate: day })));
    const lost = same.filter((r) => r.status === 409);
    check(same.filter((r) => r.status === 201).length === 1 && lost.length === 7, "8 taps at once: one saved, seven refused", same.map((r) => r.status));
    check(lost.every((r) => r.code === "DOSE_ALREADY_LOGGED" && r.data.existingLog), "Refused taps get DOSE_ALREADY_LOGGED with the saved dose", lost[0]);
    check((await count({ slot: "morning" })) === 1, "Only one dose in the database");
    check((await stock()) === 19, "Stock reduced once (20 to 19)", await stock());

    // Straight into the database, so the index is tested without the controller's own check.
    const doc = (await DoseLog.findOne({ medication: medId })).toObject();
    delete doc._id;
    const direct = await DoseLog.create(doc).then(() => null, (e) => e.code);
    check(direct === 11000, "The database itself refuses a second record", direct);

    const different = await Promise.all(
      ["2026-12-02", "2026-12-03", "2026-12-04"].flatMap((scheduledDate) =>
        ["morning", "night"].map((slot) => dose({ slot, scheduledDate }))
      )
    );
    check(different.every((r) => r.status === 201), "6 different doses at once are all saved", different.map((r) => r.status));
    check((await stock()) === 13, "All 6 are counted in stock (19 to 13)", await stock());

    const prn = await Promise.all([1, 2].map(() => dose({ slot: "as_needed", scheduledDate: day })));
    check(prn.every((r) => r.status === 201) && (await count({ slot: "as_needed" })) === 2, "\"As needed\" can repeat on one day", prn.map((r) => r.status));

    const skip = await dose({ slot: "night", scheduledDate: day, status: "SKIPPED", skipReason: "Asleep" });
    check(skip.status === 201 && skip.data.stockRemaining === 11, "A skipped dose does not reduce stock", skip);

    const big = await dose({ slot: "night", scheduledDate: "2026-12-05", quantityTaken: 50 });
    check(big.status === 201 && big.data.stockRemaining === 0 && (await stock()) === 0, "Stock never goes below 0", big);
  } finally {
    await mongoose.connection.dropDatabase();
    if (server) await new Promise((r) => server.close(r));
    await mongoose.disconnect();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
