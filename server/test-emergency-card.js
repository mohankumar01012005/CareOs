/**
 * Emergency QR card: only the patient makes it, everybody in the family sees it, what a stranger sees, which papers open, new code and turning off.
 * node test-emergency-card.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.USE_MOCK_S3 = "true";
process.env.WEB_APP_URL = "https://web.example.com";

const app = require("./server");
const CareDocument = require("./src/models/CareDocument");
const EmergencyCard = require("./src/models/EmergencyCard");

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const BASE = "http://localhost:5134/api";
const call = async (method, route, token, body) => {
  const res = await fetch(BASE + route, {
    method,
    redirect: "manual",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, location: res.headers.get("location"), ...(text.startsWith("{") ? JSON.parse(text) : {}) };
};
const codeOf = (r) => r.data.card.url.split("/e/")[1];

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_card_${Date.now()}` });
  await EmergencyCard.init();
  const server = await new Promise((r) => {
    const s = app.listen(5134, () => r(s));
  });
  try {
    const main = (await call("POST", "/auth/register", null, { name: "Asha", email: "main@example.com", password: "Test1234" })).data.tokens.accessToken;
    await call("PATCH", "/auth/me", main, { phone: "+91 98765 43210" });
    const circleId = (
      await call("POST", "/care-circles", main, {
        name: "Papa care",
        recipient: { fullName: "Ramesh", dateOfBirth: "1952-01-01", bloodGroup: "B+", allergies: ["Penicillin"], knownConditions: ["Diabetes"], emergencyContact: { name: "Asha D", relationship: "Daughter", phone: "9876543210" } },
      })
    ).data.careCircle.id;
    const circle = `/care-circles/${circleId}`;
    const url = `${circle}/emergency-card`;
    const people = { main };
    for (const [key, role] of [["second", "SUB_CARETAKER"], ["family", "FAMILY_MEMBER"], ["helper", "PAID_CARETAKER"], ["doctor", "PAID_DOCTOR"], ["patient", "FAMILY_MEMBER"]]) {
      const invite = await call("POST", `${circle}/invitations`, main, { email: `${key}@example.com`, role });
      people[key] = (await call("POST", `/invitations/${invite.data.token}/accept-and-register`, null, { name: key, password: "Test1234" })).data.tokens.accessToken;
    }
    await call("PATCH", "/auth/me", people.family, { phone: "9000000001" });
    await call("PATCH", "/auth/me", people.helper, { phone: "9000000002" });
    await call("PATCH", "/auth/me", people.patient, { phone: "9000000003" });
    const member = (await call("GET", circle, main)).data.members.find((m) => m.user.name === "patient").id;
    await call("PATCH", `${circle}/members/${member}`, main, { role: "CARE_RECEIVER" });

    const meds = `${circle}/medications`;
    await call("POST", meds, main, { name: "Metformin", dosage: "500mg", frequency: "twice_daily", schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }, { slot: "night", time: "21:00", doseQuantity: 1 }] });
    const stopped = await call("POST", meds, main, { name: "Stopped pill", dosage: "1mg", schedule: [{ slot: "morning", time: "08:00", doseQuantity: 1 }] });
    await call("PATCH", `${meds}/${stopped.data.medication.id}`, main, { status: "DISCONTINUED" });

    const paper = async (title, privacyLevel, isEmergencyAccessible, who = main) =>
      (await call("POST", `${circle}/documents`, who, { title, category: "OTHER", privacyLevel, isEmergencyAccessible, documentNumber: "SECRET-1", fileUrl: `https://files.example.com/${title}` })).data.document.id;
    const papers = {
      insurance: await paper("insurance", "CIRCLE_WIDE", true),
      familyPaper: await paper("familyPaper", "FAMILY_ONLY", true),
      sos: await paper("sos", "EMERGENCY_SOS", false),
      normal: await paper("normal", "CIRCLE_WIDE", false),
      caretakers: await paper("caretakers", "CARETAKERS_ONLY", true),
      personal: await paper("personal", "PERSONAL", false, people.patient),
      infected: await paper("infected", "CIRCLE_WIDE", true),
      deleted: await paper("deleted", "CIRCLE_WIDE", true),
      stored: await paper("stored", "CIRCLE_WIDE", true),
    };
    await CareDocument.updateOne({ _id: papers.infected }, { scanStatus: "INFECTED" });
    await CareDocument.updateOne({ _id: papers.stored }, { storageProvider: "S3", s3Key: "k/stored.pdf", fileUrl: "s3://x" });
    await call("DELETE", `${circle}/documents/${papers.deleted}`, main);

    // Who may make it, and who sees it
    const others = ["main", "second", "family", "helper", "doctor"];
    const cannotChange = async (key) => {
      const all = await Promise.all([call("POST", url, people[key]), call("POST", `${url}/new`, people[key]), call("DELETE", url, people[key])]);
      check(all.every((r) => r.status === 403), `Cannot make, renew or turn it off: ${key}`, all.map((r) => r.status));
    };
    for (const key of others) {
      await cannotChange(key);
      const seen = await call("GET", url, people[key]);
      check(seen.status === 200 && seen.data.card === null && seen.data.info === null, `Before there is a card, no details for: ${key}`, seen);
    }
    check((await call("GET", url)).status === 401, "Not without a login");

    let r = await call("GET", url, people.patient);
    check(r.status === 200 && r.data.card === null && r.data.info.name === "Ramesh", "No card yet; the patient sees what would be shown", r);
    check((await call("POST", `${url}/new`, people.patient)).status === 404, "No new code without a card");
    const two = await Promise.all([call("POST", url, people.patient), call("POST", url, people.patient)]);
    check(two.every((x) => x.status === 201) && codeOf(two[0]) === codeOf(two[1]), "A double tap makes one card", two.map((x) => x.data));
    const code = codeOf(two[0]);
    check(two[0].data.card.url === `https://web.example.com/e/${code}` && code.length === 22, "The link goes to the website", two[0].data.card);

    for (const key of others) {
      const seen = await call("GET", url, people[key]);
      check(seen.status === 200 && codeOf(seen) === code, `Sees the same code: ${key}`, seen);
      check(seen.data.info.documents.map((d) => d.title).sort().join() === "familyPaper,insurance,sos,stored", `Only the patient's emergency papers: ${key}`, seen.data.info.documents);
      await cannotChange(key);
    }

    // The stranger
    r = await call("GET", `/emergency/${code}`);
    const { info } = r.data;
    check(r.status === 200 && info.name === "Ramesh" && info.bloodGroup === "B+" && info.allergies[0] === "Penicillin" && info.conditions[0] === "Diabetes" && info.age >= 74, "Anybody with the code sees the details", info);
    check(info.medicines.length === 1 && info.medicines[0].name === "Metformin" && info.medicines[0].slots.join() === "morning,night", "Medicines taken now, not the stopped one", info.medicines);
    check(info.contacts.map((c) => c.phone).join() === "9876543210,9000000001", "Emergency contact and family once each; not the helper or the patient", info.contacts);
    check(info.documents.map((d) => d.title).sort().join() === "familyPaper,insurance,sos,stored", "Only emergency papers the patient may see", info.documents);
    check(!/SECRET-1|example\.com|1952|s3/i.test(JSON.stringify(r.data)), "No paper numbers, emails, file addresses or birth date", r.data);
    check(r.headers.get("cache-control") === "no-store" && /noindex/.test(r.headers.get("x-robots-tag")), "Never kept by browsers or search engines");
    check(!!(await call("GET", url, people.patient)).data.card.lastOpenedAt, "The patient sees when it was opened");

    // Opening papers
    r = await call("GET", `/emergency/${code}/documents/${papers.insurance}`);
    check(r.status === 302 && r.location === "https://files.example.com/insurance", "A paper opens", r);
    r = await call("GET", `/emergency/${code}/documents/${papers.stored}`);
    check(r.status === 302 && /X-Amz-Expires=900/.test(r.location), "A stored paper opens with a link for 15 minutes", r.location);
    for (const key of ["normal", "caretakers", "personal", "infected", "deleted"])
      check((await call("GET", `/emergency/${code}/documents/${papers[key]}`)).status === 404, `Does not open: ${key}`);
    check((await call("GET", `/emergency/${code}/documents/nonsense`)).status === 404, "Nonsense paper: not found");
    check((await CareDocument.findById(papers.insurance).lean()).auditLogs.some((l) => l.action === "EMERGENCY_ACCESS"), "Opening is written in the paper's history");
    await call("PATCH", `${circle}/documents/${papers.insurance}`, main, { isEmergencyAccessible: false });
    check((await call("GET", `/emergency/${code}/documents/${papers.insurance}`)).status === 404, "Taken out of Emergency: gone at once");

    // Another family
    const other = (await call("POST", "/auth/register", null, { name: "Other", email: "other@example.com", password: "Test1234" })).data.tokens.accessToken;
    const otherId = (await call("POST", "/care-circles", other, { name: "Other care", recipient: { fullName: "Sita" } })).data.careCircle.id;
    const otherPaper = (await call("POST", `/care-circles/${otherId}/documents`, other, { title: "Other", category: "OTHER", isEmergencyAccessible: true, fileUrl: "https://files.example.com/o" })).data.document.id;
    check((await call("GET", `/emergency/${code}/documents/${otherPaper}`)).status === 404, "Never a paper of another family");
    check((await call("GET", url, other)).status === 403, "Another family cannot see the card");

    // New code, wrong codes, off
    for (const bad of ["x", "A".repeat(22), "%24ne", `${code}x`]) check((await call("GET", `/emergency/${bad}`)).status === 404, `Wrong code: ${bad}`);
    r = await call("POST", `${url}/new`, people.patient);
    const next = codeOf(r);
    check(next !== code && r.data.card.lastOpenedAt === null && Date.now() - Date.parse(r.data.card.createdAt) < 60000, "New code", r.data.card);
    check((await call("GET", `/emergency/${code}`)).status === 404 && (await call("GET", `/emergency/${next}`)).status === 200, "The old one stops, the new one works");
    await call("PATCH", `${circle}/members/${member}`, main, { role: "FAMILY_MEMBER" });
    check((await call("GET", `/emergency/${next}`)).status === 404, "Nobody is the patient any more: the card is closed");
    check((await call("GET", url, main)).data.card === null, "The family is not shown a code that does not work");
    await call("PATCH", `${circle}/members/${member}`, main, { role: "CARE_RECEIVER" });
    check(codeOf(await call("GET", url, people.family)) === next, "The family gets the new code");
    r = await call("DELETE", url, people.patient);
    check((await call("GET", url, people.family)).data.info === null, "Turned off: nothing for the family either");
    check(r.data.card === null && (await call("GET", `/emergency/${next}`)).status === 404, "Turned off", r);
    r = await call("POST", url, people.patient);
    check(![code, next].includes(codeOf(r)), "Turned on again: another code");

    await call("DELETE", "/auth/me", other, { password: "Test1234" });
    process.env.WEB_APP_URL = "";
    process.env.NODE_ENV = "production";
    check((await call("POST", url, people.patient)).code === "WEB_URL_NOT_CONFIGURED", "Online without the website address: says so");
  } catch (error) {
    console.error("Test run stopped:", error);
    failed++;
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
    server.close();
    console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
    process.exit(failed ? 1 : 0);
  }
}

run();
