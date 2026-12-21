/**
 * Patient photo: only the main caretaker and the patient may set or remove it; everyone in the family sees it.
 * node test-patient-photo.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "" });

const app = require("./server");
const User = require("./src/models/User");
const PatientPhoto = require("./src/models/PatientPhoto");
const CareCircleMember = require("./src/models/CareCircleMember");

const ROOT = "http://localhost:5102";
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
  form.append("file", new Blob([buffer]), "photo.jpg");
  return form;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_patientphoto_${Date.now()}` });
  await Promise.all([User.init(), PatientPhoto.init(), CareCircleMember.init()]);
  const server = app.listen(5102);
  try {
    const signUp = async (name, email) =>
      (await call("POST", "auth/register", { name, email, password: "Pass1234" })).data.tokens.accessToken;
    const asha = await signUp("Asha Devi", "asha@example.com");
    const stranger = await signUp("Other", "other@example.com");
    const circle = (
      await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh", profilePhoto: "https://evil.example/x.png" } }, asha)
    ).data.careCircle;
    const other = (await call("POST", "care-circles", { name: "Other", recipient: { fullName: "Sita" } }, stranger)).data.careCircle;
    const join = async (email, role, name) => {
      const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email, role }, asha);
      return (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data.tokens.accessToken;
    };
    const sub = await join("ravi@example.com", "SUB_CARETAKER", "Ravi");
    const helper = await join("meena@example.com", "PAID_CARETAKER", "Meena");
    const doctor = await join("doc@example.com", "PAID_DOCTOR", "Dr Rao");
    const papa = await join("papa@example.com", "FAMILY_MEMBER", "Ramesh");
    const details = (await call("GET", `care-circles/${circle.id}`, null, asha)).data;
    const papaMember = (details.members || details.careCircle?.members || []).find((m) => m.user?.email === "papa@example.com");
    const made = await call("PATCH", `care-circles/${circle.id}/members/${papaMember?.id || papaMember?._id}`, { role: "CARE_RECEIVER" }, asha);
    if (made.status !== 200) throw new Error("Could not make the patient: " + JSON.stringify(made));

    const patientPhoto = async (token) => {
      const list = (await call("GET", "care-circles", null, token)).data;
      const entry = (list.careCircles || list.circles || list).find((c) => String(c.id || c._id || c.careCircle?.id) === String(circle.id)) || {};
      return (entry.careRecipient || entry.careCircle?.careRecipient || {}).profilePhoto;
    };
    check((await patientPhoto(asha)) === null, "An address cannot be typed in when creating the patient", await patientPhoto(asha));

    const route = `care-circles/${circle.id}/patient-photo`;
    const changes = async () => (await call("GET", `care-circles/${circle.id}/changes`, null, helper)).data.changes.circle;

    let r = await call("POST", route, formWith(jpeg(2000)));
    check(r.status === 401, "Needs a login", r);
    for (const [who, token] of [["second caretaker", sub], ["helper", helper], ["doctor", doctor], ["stranger", stranger]]) {
      r = await call("POST", route, formWith(jpeg(2000)), token);
      check(r.status === 403, `The ${who} cannot set it`, r);
    }
    check((await PatientPhoto.countDocuments()) === 0, "Nothing saved by them");

    const before = await changes();
    r = await call("POST", route, formWith(jpeg(2000)), asha);
    const first = r.data?.careRecipient?.profilePhoto;
    check(r.status === 200 && /^\/api\/photos\/[0-9a-f]{48}$/.test(first), "The main caretaker sets it", r);
    check((await changes()) > before, "Open apps of the family are told");
    const image = await fetch(ROOT + first);
    check(image.status === 200 && Buffer.from(await image.arrayBuffer()).equals(jpeg(2000)), "The address gives back the same photo");
    check((await patientPhoto(helper)) === first, "The helper sees it in the family list", await patientPhoto(helper));

    r = await call("POST", route, formWith(jpeg(1000, 2)), papa);
    const second = r.data?.careRecipient?.profilePhoto;
    check(r.status === 200 && second !== first, "The patient changes it", r);
    check((await fetch(ROOT + first)).status === 404 && (await fetch(ROOT + second)).status === 200, "The new photo replaces the old one");
    check((await PatientPhoto.countDocuments()) === 1, "One photo per patient");

    r = await call("PATCH", `care-circles/${circle.id}`, { recipient: { fullName: "Ramesh Kumar" } }, sub);
    check(r.status === 200 && (await patientPhoto(asha)) === second, "Editing the patient's details keeps the photo", r);

    r = await call("POST", route, formWith(Buffer.from("<script>alert(1)</script>")), asha);
    check(r.status === 400 && r.code === "UNSUPPORTED_FILE_TYPE", "A file that is not a photo is refused", r);
    r = await call("POST", route, formWith(jpeg(400 * 1024)), asha);
    check(r.code === "FILE_TOO_LARGE", "A huge photo is refused", r);
    r = await call("POST", route, new FormData(), asha);
    check(r.status === 400 && r.code === "FILE_REQUIRED", "No file is refused", r);

    r = await call("DELETE", route, null, helper);
    check(r.status === 403, "A helper cannot remove it", r);
    r = await call("DELETE", route, null, papa);
    check(r.status === 200 && r.data.careRecipient.profilePhoto === null && (await PatientPhoto.countDocuments()) === 0, "The patient removes it", r);

    await call("POST", `care-circles/${other.id}/patient-photo`, formWith(jpeg(500)), stranger);
    const had = await PatientPhoto.countDocuments();
    r = await call("DELETE", "auth/me", { password: "Pass1234" }, stranger);
    check(had === 1 && r.status === 200 && (await PatientPhoto.countDocuments()) === 0, "Deleted together with the family", r);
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
