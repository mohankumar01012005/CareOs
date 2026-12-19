/**
 * Profile photos: add, change, remove, who sees them, deleting the account.
 * node test-profile-photo.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "" });

const app = require("./server");
const User = require("./src/models/User");
const ProfilePhoto = require("./src/models/ProfilePhoto");
const CareCircleMember = require("./src/models/CareCircleMember");

const ROOT = "http://localhost:5090";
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
const formWith = (buffer, name = "me.jpg") => {
  const form = new FormData();
  form.append("file", new Blob([buffer]), name);
  return form;
};

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_photo_${Date.now()}` });
  await Promise.all([User.init(), ProfilePhoto.init(), CareCircleMember.init()]);
  const server = app.listen(5090);
  try {
    const signUp = async (name, email) => (await call("POST", "auth/register", { name, email, password: "Pass1234" })).data;
    const asha = await signUp("Asha Devi", "asha@example.com");
    const token = asha.tokens.accessToken;
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, token)).data.careCircle;
    const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email: "ravi@example.com", role: "FAMILY_MEMBER" }, token);
    const ravi = (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name: "Ravi", password: "Pass1234" })).data.tokens.accessToken;
    const changes = async () => (await call("GET", `care-circles/${circle.id}/changes`, null, ravi)).data.changes.circle;

    let r = await call("POST", "auth/me/photo", formWith(jpeg(2000)));
    check(r.status === 401, "Needs a login", r);

    const before = await changes();
    r = await call("POST", "auth/me/photo", formWith(jpeg(2000)), token);
    const first = r.data?.user.profilePhoto;
    check(r.status === 200 && /^\/api\/photos\/[0-9a-f]{48}$/.test(first), "Photo saved", r);
    check((await changes()) > before, "Open apps of the family are told");

    const image = await fetch(ROOT + first);
    const bytes = Buffer.from(await image.arrayBuffer());
    check(image.status === 200 && image.headers.get("content-type") === "image/jpeg" && bytes.equals(jpeg(2000)), "The address gives back the same photo");
    check(/immutable/.test(image.headers.get("cache-control")), "Phones may keep it");

    r = await call("GET", `care-circles/${circle.id}`, null, ravi);
    check(JSON.stringify(r).includes(first), "Family members get the photo of the person", r);
    r = await call("GET", "auth/me", null, token);
    check(r.data.user.profilePhoto === first && !JSON.stringify(r).includes("passwordHash"), "My profile has it", r);

    r = await call("POST", "auth/me/photo", formWith(jpeg(1000, 2)), token);
    const second = r.data.user.profilePhoto;
    check(second !== first && (await fetch(ROOT + second)).status === 200, "A new photo gets a new address");
    check((await fetch(ROOT + first)).status === 404, "The old photo is gone");
    check((await ProfilePhoto.countDocuments()) === 1, "One photo per person");

    r = await call("POST", "auth/me/photo", formWith(Buffer.from("<script>alert(1)</script>"), "me.jpg"), token);
    check(r.status === 400 && r.code === "UNSUPPORTED_FILE_TYPE", "A file that is not a photo is refused", r);
    r = await call("POST", "auth/me/photo", formWith(jpeg(400 * 1024)), token);
    check(r.status >= 400 && r.status < 500 && r.code === "FILE_TOO_LARGE", "A huge photo is refused", r);
    r = await call("POST", "auth/me/photo", new FormData(), token);
    check(r.status === 400, "No file is refused", r);
    for (const bad of ["abc", "0".repeat(48), "%24ne"]) {
      check((await fetch(`${ROOT}/api/photos/${bad}`)).status === 404, `Unknown address ${bad.slice(0, 8)} gives 404`);
    }

    r = await call("DELETE", "auth/me/photo", null, token);
    check(r.status === 200 && r.data.user.profilePhoto === null && (await ProfilePhoto.countDocuments()) === 0, "Photo removed", r);

    r = await call("POST", "auth/me/photo", formWith(jpeg(500)), ravi);
    const raviPhoto = r.data.user.profilePhoto;
    r = await call("DELETE", "auth/me", { password: "Pass1234" }, ravi);
    check(r.status === 200 && (await fetch(ROOT + raviPhoto)).status === 404, "Deleting the account deletes the photo", r);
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
