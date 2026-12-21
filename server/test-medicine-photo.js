/**
 * Medicine photos: add, change, remove, who may, shown in today's list, deleted with the family.
 * node test-medicine-photo.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "" });

const app = require("./server");
const User = require("./src/models/User");
const MedicinePhoto = require("./src/models/MedicinePhoto");
const CareCircleMember = require("./src/models/CareCircleMember");

const ROOT = "http://localhost:5101";
let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, body, token) => {
  const form = body instanceof FormData;
  const res = await fetch(`${ROOT}/api/${route}`, {
    method,
    headers: { ...(!form && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: form ? body : body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
const jpeg = (size, fill = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, fill)]);
const formWith = (buffer) => {
  const form = new FormData();
  form.append("file", new Blob([buffer]), "strip.jpg");
  return form;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_medphoto_${Date.now()}` });
  await Promise.all([User.init(), MedicinePhoto.init(), CareCircleMember.init()]);
  const server = app.listen(5101);
  try {
    const signUp = async (name, email) =>
      (await call("POST", "auth/register", { name, email, password: "Pass1234" })).data.tokens.accessToken;
    const asha = await signUp("Asha Devi", "asha@example.com");
    const stranger = await signUp("Other", "other@example.com");
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, asha)).data.careCircle;
    const other = (await call("POST", "care-circles", { name: "Other", recipient: { fullName: "Sita" } }, stranger)).data.careCircle;
    const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email: "meena@example.com", role: "PAID_CARETAKER" }, asha);
    const helper = (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name: "Meena", password: "Pass1234" })).data.tokens.accessToken;
    const meds = `care-circles/${circle.id}/medications`;
    const med = (
      await call("POST", meds, { name: "Metformin", dosage: "500mg", photo: "https://evil.example/x.png", schedule: [{ slot: "morning", time: "08:00" }] }, asha)
    ).data.medication;
    check(med.photo === null, "An address cannot be set when adding a medicine", med.photo);
    const changes = async () => (await call("GET", `care-circles/${circle.id}/changes`, null, helper)).data.changes.medications;
    const photoRoute = `${meds}/${med.id}/photo`;

    let r = await call("POST", photoRoute, formWith(jpeg(2000)));
    check(r.status === 401, "Needs a login", r);
    r = await call("POST", photoRoute, formWith(jpeg(2000)), helper);
    check(r.status === 403, "A helper cannot change the photo", r);
    r = await call("POST", photoRoute, formWith(jpeg(2000)), stranger);
    check(r.status === 403, "A stranger cannot add a photo", r);
    r = await call("POST", `care-circles/${other.id}/medications/${med.id}/photo`, formWith(jpeg(2000)), stranger);
    check(r.status === 404 && (await MedicinePhoto.countDocuments()) === 0, "Not through another family either", r);

    const before = await changes();
    r = await call("POST", photoRoute, formWith(jpeg(2000)), asha);
    const first = r.data?.medication.photo;
    check(r.status === 200 && /^\/api\/photos\/[0-9a-f]{48}$/.test(first), "Photo saved", r);
    check((await changes()) > before, "Open apps of the family are told");
    const image = await fetch(ROOT + first);
    check(image.status === 200 && Buffer.from(await image.arrayBuffer()).equals(jpeg(2000)), "The address gives back the same photo");

    r = await call("GET", `${meds}/schedule/today`, null, helper);
    check(r.data.timeline.morning.items[0].photo === first, "The helper sees it in today's medicines", r);
    r = await call("GET", meds, null, helper);
    check(r.data.medications[0].photo === first, "And in the list of medicines", r);

    r = await call("PATCH", `${meds}/${med.id}`, { name: "Metformin SR", photo: null }, asha);
    check(r.status === 200 && r.data.medication.photo === first, "Editing the medicine keeps the photo", r);

    r = await call("POST", photoRoute, formWith(jpeg(1000, 2)), asha);
    const second = r.data.medication.photo;
    check(second !== first && (await fetch(ROOT + second)).status === 200 && (await fetch(ROOT + first)).status === 404, "A new photo replaces the old one");
    check((await MedicinePhoto.countDocuments()) === 1, "One photo per medicine");

    r = await call("POST", photoRoute, formWith(Buffer.from("<script>alert(1)</script>")), asha);
    check(r.status === 400 && r.code === "UNSUPPORTED_FILE_TYPE", "A file that is not a photo is refused", r);
    r = await call("POST", photoRoute, formWith(jpeg(400 * 1024)), asha);
    check(r.code === "FILE_TOO_LARGE", "A huge photo is refused", r);
    r = await call("POST", photoRoute, new FormData(), asha);
    check(r.status === 400, "No file is refused", r);

    r = await call("DELETE", photoRoute, null, helper);
    check(r.status === 403, "A helper cannot remove it", r);
    r = await call("DELETE", photoRoute, null, asha);
    check(r.status === 200 && r.data.medication.photo === null && (await MedicinePhoto.countDocuments()) === 0, "Photo removed", r);

    const otherMed = (await call("POST", `care-circles/${other.id}/medications`, { name: "Crocin", dosage: "650mg" }, stranger)).data.medication;
    await call("POST", `care-circles/${other.id}/medications/${otherMed.id}/photo`, formWith(jpeg(500)), stranger);
    const had = await MedicinePhoto.countDocuments();
    r = await call("DELETE", "auth/me", { password: "Pass1234" }, stranger);
    check(had === 1 && r.status === 200 && (await MedicinePhoto.countDocuments()) === 0, "Deleted together with the family", r);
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
