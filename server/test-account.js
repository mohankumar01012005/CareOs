/**
 * Account test suite: edit profile, hand over main caretaker, delete account.
 * node test-account.js — uses a temporary database (dropped at the end) and mock file storage.
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });

Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "", REFRESH_REUSE_GRACE_SECONDS: "0" });

const app = require("./server");
const User = require("./src/models/User");
const CareCircle = require("./src/models/CareCircle");
const CareCircleMember = require("./src/models/CareCircleMember");
const CareRecipient = require("./src/models/CareRecipient");
const CareDocument = require("./src/models/CareDocument");
const CareNote = require("./src/models/CareNote");
const Medication = require("./src/models/Medication");
const VitalReading = require("./src/models/VitalReading");
const RefreshToken = require("./src/models/RefreshToken");
const PushDevice = require("./src/models/PushDevice");

const BASE = "http://localhost:5097/api";
let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};

const call = async (method, route, body, token) => {
  const res = await fetch(`${BASE}/${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};

const PASSWORD = "Pass1234";
const register = async (name, email) => {
  const r = await call("POST", "auth/register", { name, email, password: PASSWORD });
  return { token: r.data.tokens.accessToken, refresh: r.data.tokens.refreshToken, id: r.data.user.id };
};
const createCircle = async (token, patient) => {
  const r = await call("POST", "care-circles", { name: `${patient} family`, recipient: { fullName: patient } }, token);
  return { id: r.data.careCircle.id, recipientId: r.data.careRecipient.id };
};
/** Invite + accept-and-register: returns the new member's login and membership id. */
const join = async (mainToken, circleId, name, email, role) => {
  const inv = await call("POST", `care-circles/${circleId}/invitations`, { email, role }, mainToken);
  const r = await call("POST", `invitations/${inv.data.token}/accept-and-register`, { name, password: PASSWORD });
  return { token: r.data.tokens.accessToken, id: r.data.user.id, memberId: String(r.data.membership.id || r.data.membership._id) };
};
const roleOf = async (circleId, userId) =>
  (await CareCircleMember.findOne({ careCircle: circleId, user: userId }).lean())?.role;

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_account_${Date.now()}` });
  await Promise.all([User.init(), CareCircleMember.init(), RefreshToken.init()]);
  const server = await new Promise((r) => {
    const s = app.listen(5097, () => r(s));
  });

  try {
    // ---------------------------------------------------------------- Agreeing to the terms
    const signUp = (email, extra) => call("POST", "auth/register", { name: "Terms Test", email, password: PASSWORD, ...extra });
    const termsOf = (email) => User.findOne({ email }).lean();
    let c = await signUp("agreed@example.com", { termsVersion: "2026-12-18", termsAcceptedAt: "2001-01-01" });
    let saved = await termsOf("agreed@example.com");
    check(c.status === 201 && saved.termsVersion === "2026-12-18" && Date.now() - saved.termsAcceptedAt < 60000, "Sign-up saves which terms were agreed to, with the server's time", c);
    c = await signUp("oldapp@example.com");
    saved = await termsOf("oldapp@example.com");
    check(c.status === 201 && saved.termsVersion === null && saved.termsAcceptedAt === null, "Older app without terms version can still sign up", c);
    for (const bad of ["yes", "", { $ne: null }, true]) {
      c = await signUp("bad@example.com", { termsVersion: bad });
      check(c.status === 400 && c.field === "termsVersion" && !(await termsOf("bad@example.com")), `Bad terms version refused: ${JSON.stringify(bad)}`, c);
    }
    const host = await register("Terms Host", "host@example.com");
    const hostCircle = await createCircle(host.token, "Terms Patient");
    const invited = await call("POST", `care-circles/${hostCircle.id}/invitations`, { email: "invited@example.com", role: "FAMILY_MEMBER" }, host.token);
    c = await call("POST", `invitations/${invited.data.token}/accept-and-register`, { name: "Invited", password: PASSWORD, termsVersion: "2026-12-18" });
    saved = await termsOf("invited@example.com");
    check(c.status === 201 && saved.termsVersion === "2026-12-18" && saved.termsAcceptedAt, "Account from an invite saves the agreement too", c);

    // ---------------------------------------------------------------- Edit profile
    const asha = await register("Asha Devi", "asha@example.com");
    let r = await call("PATCH", "auth/me", { name: "  Asha Sharma ", phone: "+919876543210" }, asha.token);
    check(r.status === 200 && r.data.user.name === "Asha Sharma" && r.data.user.phone === "+919876543210", "Name and phone saved", r);
    r = await call("GET", "auth/me", null, asha.token);
    check(r.data.user.name === "Asha Sharma", "GET /me shows the new name", r);
    r = await call("PATCH", "auth/me", { name: "A" }, asha.token);
    check(r.status === 400 && r.code === "VALIDATION_ERROR" && r.field === "name", "Too short name refused", r);
    r = await call("PATCH", "auth/me", { phone: "12ab" }, asha.token);
    check(r.status === 400 && r.field === "phone", "Bad phone refused", r);
    r = await call("PATCH", "auth/me", { name: { $ne: null } }, asha.token);
    check(r.status === 400 && r.field === "name", "Object as name refused", r);
    r = await call("PATCH", "auth/me", { phone: "" }, asha.token);
    check(r.status === 200 && r.data.user.phone === null, "Empty phone clears it", r);
    r = await call("PATCH", "auth/me", { email: "other@example.com", accountStatus: "suspended", passwordHash: "x" }, asha.token);
    const ashaDb = await User.findById(asha.id).select("+passwordHash").lean();
    check(r.status === 200 && ashaDb.email === "asha@example.com" && ashaDb.accountStatus === "active" && ashaDb.passwordHash !== "x", "Email, status and password cannot be changed here", r);
    r = await call("PATCH", "auth/me", { name: "Nobody" });
    check(r.status === 401, "Not logged in: refused", r);

    // ---------------------------------------------------------------- Hand over
    const circle = await createCircle(asha.token, "Ramesh");
    const ravi = await join(asha.token, circle.id, "Ravi Kumar", "ravi@example.com", "FAMILY_MEMBER");
    const patient = await join(asha.token, circle.id, "Ramesh Phone", "ramesh@example.com", "FAMILY_MEMBER");
    await CareCircleMember.updateOne({ _id: patient.memberId }, { role: "CARE_RECEIVER" });
    const ashaMember = String((await CareCircleMember.findOne({ careCircle: circle.id, user: asha.id }))._id);

    r = await call("POST", `care-circles/${circle.id}/members/${ashaMember}/make-main`, null, ravi.token);
    check(r.status === 403, "Family member cannot hand over", r);
    r = await call("POST", `care-circles/${circle.id}/members/${ashaMember}/make-main`, null, asha.token);
    check(r.status === 400 && r.code === "CANNOT_MODIFY_SELF", "Cannot hand over to yourself", r);
    r = await call("POST", `care-circles/${circle.id}/members/${patient.memberId}/make-main`, null, asha.token);
    check(r.status === 400 && r.code === "CANNOT_BE_MAIN_CARETAKER", "Patient's phone cannot become main caretaker", r);
    r = await call("POST", `care-circles/${circle.id}/members/507f1f77bcf86cd799439011/make-main`, null, asha.token);
    check(r.status === 404 && r.code === "MEMBER_NOT_FOUND", "Unknown member: 404", r);

    // ---------------------------------------------------------------- Delete: blocked until hand-over
    const note = await call("POST", `care-circles/${circle.id}/notes`, { content: "Ate well today", noteType: "GENERAL" }, asha.token);
    r = await call("DELETE", "auth/me", { password: "Wrong1234" }, asha.token);
    check(r.status === 400 && r.code === "PASSWORD_INCORRECT", "Wrong password: not deleted", r);
    r = await call("DELETE", "auth/me", {}, asha.token);
    check(r.status === 400 && r.field === "password", "No password: refused", r);
    r = await call("DELETE", "auth/me", { password: PASSWORD }, asha.token);
    check(
      r.status === 409 && r.code === "HAND_OVER_FIRST" && r.data.circles.length === 1 && r.data.circles[0].patientName === "Ramesh",
      "Main caretaker with family: asked to hand over first",
      r
    );
    check((await User.findById(asha.id).lean()).accountStatus === "active", "Nothing deleted when refused");

    r = await call("POST", `care-circles/${circle.id}/members/${ravi.memberId}/make-main`, null, asha.token);
    check(r.status === 200 && r.data.yourRole === "SUB_CARETAKER", "Hand over to Ravi", r);
    check((await roleOf(circle.id, ravi.id)) === "MAIN_CARETAKER" && (await roleOf(circle.id, asha.id)) === "SUB_CARETAKER", "Roles swapped");
    r = await call("POST", `care-circles/${circle.id}/invitations`, { email: "x@example.com", role: "FAMILY_MEMBER" }, asha.token);
    check(r.status === 403, "Old main caretaker can no longer invite", r);
    r = await call("POST", `care-circles/${circle.id}/invitations`, { email: "x@example.com", role: "FAMILY_MEMBER" }, ravi.token);
    check(r.status === 201, "New main caretaker can invite", r);
    r = await call("POST", `care-circles/${circle.id}/members/${ashaMember}/make-main`, null, asha.token);
    check(r.status === 403, "Old main caretaker cannot take it back", r);

    // ---------------------------------------------------------------- Delete: shared family keeps records
    const ashaLogin = await call("POST", "auth/login", { email: "asha@example.com", password: PASSWORD });
    await PushDevice.create({ user: asha.id, token: "ExponentPushToken[test-asha]", platform: "android" }).catch(() => {});
    r = await call("DELETE", "auth/me", { password: PASSWORD }, asha.token);
    check(r.status === 200 && r.data.deletedFamilies === 0, "Account deleted (shared family kept)", r);
    const gone = await User.findById(asha.id).lean();
    check(
      gone.name === "Deleted user" && gone.email !== "asha@example.com" && gone.phone === null && gone.accountStatus === "deleted",
      "Name, email and phone wiped",
      gone
    );
    check((await RefreshToken.countDocuments({ userId: asha.id })) === 0, "All logins removed");
    check((await PushDevice.countDocuments({ user: asha.id })) === 0, "Phones removed from push");
    const m = await CareCircleMember.findOne({ careCircle: circle.id, user: asha.id }).lean();
    check(m.membershipStatus === "INACTIVE", "Left the shared family");
    check(Boolean(await CareCircle.findById(circle.id)), "Shared family still exists");
    if (note.status === 201) {
      const notes = await call("GET", `care-circles/${circle.id}/notes`, null, ravi.token);
      check(JSON.stringify(notes).includes("Ate well today") && JSON.stringify(notes).includes("Deleted user"), "Note stays, author shows as Deleted user", notes.status);
    } else check(false, "Note created for the shared-family check", note);
    r = await call("GET", "auth/me", null, asha.token);
    check(r.status === 403 || r.status === 401, "Old access token stops working", r);
    r = await call("POST", "auth/refresh", { refreshToken: ashaLogin.data.tokens.refreshToken });
    check(r.status === 401, "Old refresh token stops working", r);
    r = await call("POST", "auth/login", { email: "asha@example.com", password: PASSWORD });
    check(r.status === 401, "Cannot log in with the old email", r);
    const again = await call("POST", "auth/register", { name: "Asha New", email: "asha@example.com", password: PASSWORD });
    check(again.status === 201, "Same email can register again", again);
    const fresh = await call("GET", "care-circles", null, again.data.tokens.accessToken);
    check(fresh.status === 200 && (fresh.data?.length ?? fresh.count ?? 0) === 0, "New account sees no old families", fresh);

    // ---------------------------------------------------------------- Delete: member (not main)
    r = await call("DELETE", "auth/me", { password: PASSWORD }, patient.token);
    check(r.status === 200, "Patient phone account deleted", r);
    check((await roleOf(circle.id, ravi.id)) === "MAIN_CARETAKER", "Family untouched");

    // ---------------------------------------------------------------- Delete: alone → family and records deleted
    const solo = await register("Kiran Solo", "kiran@example.com");
    const soloCircle = await createCircle(solo.token, "Lakshmi");
    const med = await call("POST", `care-circles/${soloCircle.id}/medications`, { name: "Amlodipine", dosage: "5mg", frequency: "once_daily", schedule: [{ slot: "morning", time: "08:00" }] }, solo.token);
    const vit = await call("POST", `care-circles/${soloCircle.id}/health/vitals`, { vitalType: "BLOOD_PRESSURE", measurements: { systolic: 120, diastolic: 80 } }, solo.token);
    const doc = await call("POST", `care-circles/${soloCircle.id}/documents`, { title: "Aadhaar", category: "GOVERNMENT_ID", privacyLevel: "CIRCLE_WIDE", fileUrl: "https://example.com/a.pdf", fileName: "a.pdf", fileType: "application/pdf", fileSizeBytes: 1000 }, solo.token);
    await call("POST", `care-circles/${soloCircle.id}/notes`, { content: "Slept well", noteType: "GENERAL" }, solo.token);
    if (doc.status === 201) await CareDocument.updateOne({ _id: doc.data.document.id }, { s3Key: "care-circles/test/a.pdf", storageProvider: "S3" });
    const made = {
      med: await Medication.countDocuments({ careCircle: soloCircle.id }),
      vit: await VitalReading.countDocuments({ careCircle: soloCircle.id }),
      doc: await CareDocument.countDocuments({ careCircle: soloCircle.id }),
      note: await CareNote.countDocuments({ careCircle: soloCircle.id }),
    };
    check(made.med && made.vit && made.doc && made.note, "Solo family has medicine, reading, document and note", { made, med: med.status, vit: vit.status, doc: doc.status });
    r = await call("DELETE", "auth/me", { password: PASSWORD }, solo.token);
    check(r.status === 200 && r.data.deletedFamilies === 1, "Solo account deleted with its family", r);
    const left = {
      circle: await CareCircle.countDocuments({ _id: soloCircle.id }),
      patient: await CareRecipient.countDocuments({ _id: soloCircle.recipientId }),
      members: await CareCircleMember.countDocuments({ careCircle: soloCircle.id }),
      med: await Medication.countDocuments({ careCircle: soloCircle.id }),
      vit: await VitalReading.countDocuments({ careCircle: soloCircle.id }),
      doc: await CareDocument.countDocuments({ careCircle: soloCircle.id }),
      note: await CareNote.countDocuments({ careCircle: soloCircle.id }),
    };
    check(Object.values(left).every((n) => n === 0), "Patient, records and documents all deleted", left);
    check(Boolean(await CareCircle.findById(circle.id)), "Other families untouched");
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
