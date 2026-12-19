/**
 * Photos and voice messages on notes: node test-note-files.js
 * Uses a temporary database (dropped at the end) and in-memory file storage.
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { EXPO_PUSH_URL: "http://127.0.0.1:9", SMTP_HOST: "", USE_MOCK_S3: "true", MOCK_S3_URL: "http://files.test" });

const app = require("./server");
const { mockFiles, detectMedia } = require("./src/utils/s3.util");

const BASE = "http://localhost:5078/api";
let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, token, body) => {
  const form = body instanceof FormData;
  const res = await fetch(BASE + route, {
    method,
    headers: { ...(!form && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: form ? body : JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const must = async (...args) => {
  const r = await call(...args);
  if (r.status >= 300) throw new Error(`${args[1]}: ${JSON.stringify(r)}`);
  return r.data;
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const box = (brand, rest = "soun") => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(40), Buffer.from(rest)]);
const M4A = box("mp42");
const form = (buffer, name, fields = {}) => {
  const f = new FormData();
  if (buffer) f.append("file", new Blob([buffer]), name);
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  return f;
};

async function run() {
  // Unit: what counts as a photo or a voice message
  check(detectMedia(JPG)?.kind === "PHOTO", "unit: JPEG is a photo");
  check(detectMedia(M4A)?.kind === "VOICE", "unit: M4A is a voice message");
  check(detectMedia(box("heic")) === null && detectMedia(box("mp42", "vide")) === null, "unit: HEIC and video are refused");
  check(detectMedia(Buffer.from("<html>not a photo</html>")) === null && detectMedia(Buffer.alloc(0)) === null, "unit: other content is refused");

  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_files_${Date.now()}` });
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5078, () => r(s));
    });
    const asha = (await must("POST", "/auth/register", null, { name: "Asha", email: "a@example.com", password: "Test1234" })).tokens.accessToken;
    const stranger = (await must("POST", "/auth/register", null, { name: "Other", email: "o@example.com", password: "Test1234" })).tokens.accessToken;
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
    const made = (await must("POST", `${c}/notes`, meena, { content: "Swollen foot" })).note;
    check(Array.isArray(made.files) && made.files.length === 0, "a new note has no files", made.files);
    const files = `${c}/notes/${made.id}/files`;
    const changesBefore = (await must("GET", `${c}/changes`, ravi)).changes.notes;

    const id = new mongoose.Types.ObjectId().toString();
    let r = await call("POST", files, meena, form(JPG, "foot.jpg", { id }));
    check(r.status === 201 && r.data.note.files[0]?.kind === "PHOTO" && r.data.note.files[0].id === id, "the writer adds a photo", r);
    check(!JSON.stringify(r).includes("s3Key") && !JSON.stringify(r).includes("bucket"), "storage details are not sent to phones", r.data.note.files);
    r = await call("POST", files, meena, form(JPG, "foot.jpg", { id }));
    check(r.status === 200 && r.data.note.files.length === 1 && mockFiles.size === 1, "sending it again saves it once", r);
    const twinId = new mongoose.Types.ObjectId().toString();
    const twins = await Promise.all([1, 2].map(() => call("POST", files, meena, form(JPG, "x.jpg", { id: twinId }))));
    check(twins.every((t) => t.status < 300) && twins.some((t) => t.data.note.files.length === 2), "two sends at the same moment save it once", twins.map((t) => t.status));
    r = await call("POST", files, asha, form(M4A, "voice.m4a", { durationSeconds: 12.4 }));
    const voice = r.data?.note.files.at(-1);
    check(r.status === 201 && voice.kind === "VOICE" && voice.durationSeconds === 12.4, "a caretaker adds a voice message with its length", r);
    check((await must("GET", `${c}/changes`, ravi)).changes.notes > changesBefore, "open apps are told to reload notes");

    const listed = (await must("GET", `${c}/notes`, ravi)).notes[0];
    check(listed.files.length === 3 && !listed.editedAt, "the family sees the files; adding is not an edit", listed);
    r = await call("GET", `${files}/${id}`, ravi);
    check(r.status === 200 && r.data.url.startsWith("http://files.test/circles/") && r.data.expiresAt, "family gets a link", r);
    check((await call("GET", `${files}/${id}`, stranger)).status === 403, "a stranger gets no link");
    check((await call("POST", files, ravi, form(JPG, "x.jpg"))).status === 403, "family cannot add to another person's note");
    check((await call("DELETE", `${files}/${id}`, ravi)).status === 403, "family cannot delete from it");

    r = await call("POST", files, meena, form(Buffer.from("<script>alert(1)</script>"), "photo.jpg"));
    check(r.status === 400 && r.code === "UNSUPPORTED_FILE_TYPE", "a disguised file is refused", r);
    check((await call("POST", files, meena, form(null))).code === "FILE_REQUIRED", "no file is refused");
    check((await call("POST", files, meena, form(JPG, "x.jpg", { id: "../../etc" }))).status === 400, "a strange id is refused");
    check((await call("POST", `${c}/notes/${new mongoose.Types.ObjectId()}/files`, meena, form(JPG, "x.jpg"))).code === "NOTE_NOT_FOUND", "unknown note");

    for (let i = 0; i < 3; i++) await must("POST", files, meena, form(JPG, "x.jpg"));
    r = await call("POST", files, meena, form(JPG, "x.jpg"));
    check(r.status === 409 && r.code === "TOO_MANY_FILES" && mockFiles.size === 6, "at most 6 files", r);

    r = await call("DELETE", `${files}/${id}`, meena);
    check(r.status === 200 && r.data.note.files.length === 5 && r.data.note.editedAt && mockFiles.size === 5, "deleting a photo removes the file and shows as an edit", r);
    check((await call("GET", `${files}/${id}`, meena)).code === "FILE_NOT_FOUND", "a deleted photo has no link");
    r = await call("PATCH", `${c}/notes/${made.id}`, meena, { content: "Foot is better" });
    check(r.data.note.files.length === 5, "editing the words keeps the files", r);

    await must("DELETE", `${c}/notes/${made.id}`, meena);
    check(mockFiles.size === 0, "deleting the note deletes its files", mockFiles.size);

    const solo = (await must("POST", "/care-circles", stranger, { name: "Solo", recipient: { fullName: "Baba", dateOfBirth: "1950-01-01" } })).careCircle.id;
    const n = (await must("POST", `/care-circles/${solo}/notes`, stranger, { content: "Hello" })).note.id;
    await must("POST", `/care-circles/${solo}/notes/${n}/files`, stranger, form(JPG, "x.jpg"));
    await must("DELETE", "/auth/me", stranger, { password: "Test1234" });
    check(mockFiles.size === 0, "deleting the account deletes the files of its own family", mockFiles.size);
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
