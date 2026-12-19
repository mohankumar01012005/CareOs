/**
 * Phone login with SMS codes, and invites by phone number, with a pretend MSG91: node test-phone-login.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";

const app = require("./server");
const User = require("./src/models/User");
const PhoneCode = require("./src/models/PhoneCode");

process.env.MSG91_SMS_URL = "http://127.0.0.1:5086/flow";
process.env.MSG91_OTP_TEMPLATE_ID = "tpl";
delete process.env.SMS_DAILY_LIMIT;
const sent = [];
let failing = false;
const lastCode = () => sent.at(-1).body.recipients[0].otp;
const msg91 = require("http").createServer((req, res) => {
  let text = "";
  req.on("data", (d) => (text += d)).on("end", () => {
    if (!failing) sent.push({ key: req.headers.authkey, body: JSON.parse(text) });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(failing ? { type: "error", message: "template not approved" } : { type: "success" }));
  });
});

const BASE = "http://localhost:5085/api";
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_phone_login_${Date.now()}` });
  await new Promise((r) => msg91.listen(5086, "127.0.0.1", r));
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5085, () => r(s));
    });
    await User.init();
    const ok = (body) => call("POST", "/auth/phone/send-code", null, body);
    const P = "+919876543210";
    const again = (phone) => PhoneCode.updateOne({ phone }, { lastSentAt: new Date(Date.now() - 61e3) });
    const login = async (phone) => {
      await again(phone);
      await must("POST", "/auth/phone/send-code", null, { phone });
      return must("POST", "/auth/phone/verify", null, { phone, code: lastCode() });
    };

    // Not set up yet
    delete process.env.MSG91_AUTH_KEY;
    check((await must("GET", "/auth/options")).phoneLogin === false, "without MSG91 the app hides phone login");
    check((await ok({ phone: P })).code === "SMS_NOT_CONFIGURED", "and no code can be asked for");
    process.env.MSG91_AUTH_KEY = "test-key";
    check((await must("GET", "/auth/options")).phoneLogin === true, "with MSG91 it is offered");

    // Asking for a code
    let r = await ok({ phone: "12345" });
    check(r.status === 400 && r.field === "phone", "a wrong number is refused", r);
    r = await ok({ phone: "+1 202 555 0123" });
    check(r.status === 400, "only Indian numbers (cost and fraud)", r);
    r = await ok({ phone: "098765 43210" });
    check(r.status === 200 && sent.length === 1, "a code is sent", r);
    check(sent[0].key === "test-key" && sent[0].body.template_id === "tpl" && sent[0].body.recipients[0].mobiles === "919876543210", "in the form MSG91 expects", sent[0]);
    check(/^\d{6}$/.test(lastCode()), "with 6 digits");
    check(!JSON.stringify(await PhoneCode.findOne().lean()).includes(lastCode()), "the code itself is not stored");
    r = await ok({ phone: P });
    check(r.status === 200 && sent.length === 1, "asking again at once sends no second text", sent.length);

    // New person
    const first = lastCode();
    const bad = first === "000000" ? "000001" : "000000";
    r = await call("POST", "/auth/phone/verify", null, { phone: P, code: bad });
    check(r.status === 400 && r.code === "PHONE_CODE_INVALID", "a wrong code is refused", r);
    r = await must("POST", "/auth/phone/verify", null, { phone: "9876543210", code: first });
    check(r.isNew && r.signupToken && !r.tokens, "a new number has to give a name first", r);
    check((await call("POST", "/auth/phone/verify", null, { phone: P, code: first })).status === 400, "a code works once");
    const signupToken = r.signupToken;
    check((await call("GET", "/auth/me", signupToken)).status === 401, "the sign-up token is not a login");
    check((await call("POST", "/auth/phone/register", null, { signupToken: "x", name: "Meena" })).code === "PHONE_SIGNUP_EXPIRED", "a made-up token is refused");
    const body = { signupToken, name: "Meena", termsVersion: "2026-12-18" };
    const meena = await must("POST", "/auth/phone/register", null, body);
    check(meena.user.loginPhone === P && meena.user.email === null && meena.user.hasPassword === false, "account made, no email shown", meena.user);
    check(meena.user.termsVersion === "2026-12-18", "agreement saved");
    const repeat = await must("POST", "/auth/phone/register", null, body);
    check(repeat.user.id === meena.user.id, "sending it again (weak network) logs in to the same account");
    r = await login(P);
    check(r.user?.id === meena.user.id && r.tokens.accessToken, "next time the code logs in", r);

    // Limits
    await again(P);
    await must("POST", "/auth/phone/send-code", null, { phone: P });
    const right = lastCode();
    const guess = right === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i++) await call("POST", "/auth/phone/verify", null, { phone: P, code: guess });
    check((await call("POST", "/auth/phone/verify", null, { phone: P, code: right })).status === 400, "after 5 wrong tries even the right code is refused");
    await PhoneCode.updateOne({ phone: P }, { sentCount: 6, lastSentAt: new Date(Date.now() - 61e3) });
    check((await ok({ phone: P })).code === "PHONE_CODE_LIMIT", "at most 6 codes a day for one number");
    process.env.SMS_DAILY_LIMIT = "6";
    check((await ok({ phone: "9000000001" })).code === "PHONE_CODE_LIMIT", "and a limit for the whole server");
    delete process.env.SMS_DAILY_LIMIT;
    await PhoneCode.updateOne({ phone: P }, { sentCount: 1 });
    failing = true;
    r = await ok({ phone: "9000000002" });
    check(r.status === 503 && r.code === "SMS_SEND_FAILED", "a failed text is reported", r);
    failing = false;
    const before = sent.length;
    await ok({ phone: "9000000002" });
    check(sent.length === before + 1, "and can be tried again at once");

    // Email account
    const asha = await must("POST", "/auth/register", null, { name: "Asha", email: "a@example.com", password: "Test1234", phone: "9811111111" });
    const at = asha.tokens.accessToken;
    r = await login("+919811111111");
    check(r.isNew && r.hasEmailAccount, "a number typed in a profile does not log in, but gives a hint", r);
    await again("+919811111111");
    await ok({ phone: "9811111111" });
    r = await must("POST", "/auth/phone/link", at, { phone: "9811111111", code: lastCode() });
    check(r.user.loginPhone === "+919811111111" && r.user.email === "a@example.com", "phone login can be turned on");
    check((await login("+919811111111")).user?.id === asha.user.id, "then the code opens the same account");
    await again(P);
    await ok({ phone: P });
    r = await call("POST", "/auth/phone/link", at, { phone: P, code: lastCode() });
    check(r.status === 409 && r.code === "PHONE_IN_USE", "a number of another account is refused", r);
    const mt = (await login(P)).tokens.accessToken;
    check((await call("DELETE", "/auth/phone/link", mt)).code === "ONLY_LOGIN_METHOD", "the only way in cannot be turned off");
    r = await must("DELETE", "/auth/phone/link", at);
    check(!r.user.loginPhone, "with a password it can");

    // Invite by phone number
    const circleId = (await must("POST", "/care-circles", at, { name: "Family", recipient: { fullName: "Amma", dateOfBirth: "1950-01-01", gender: "female" } })).careCircle.id;
    const invites = `/care-circles/${circleId}/invitations`;
    r = await call("POST", invites, at, { role: "PAID_CARETAKER" });
    check(r.status === 400, "an invite needs an email or a phone", r);
    const inv = await must("POST", invites, at, { phone: "98765-43210", role: "PAID_CARETAKER" });
    check(inv.invitation.phone === P && inv.invitation.email === "" && !inv.emailSent, "invite by phone", inv);
    r = await must("GET", `/invitations/${inv.token}`);
    check(r.phone === P && r.email === "", "the invite page knows the number", r);
    const ravi = (await must("POST", "/auth/register", null, { name: "Ravi", email: "r@example.com", password: "Test1234", phone: "9876543210" })).tokens.accessToken;
    check((await call("POST", `/invitations/${inv.token}/accept`, ravi)).code === "INVITATION_PHONE_MISMATCH", "nobody else can use it");
    check((await call("POST", `/invitations/${inv.token}/accept-and-register`, null, { name: "Xyz", password: "Test1234" })).code === "PHONE_LOGIN_REQUIRED", "not with a password either");
    await must("POST", `/invitations/${inv.token}/accept`, mt);
    const members = (await must("GET", `/care-circles/${circleId}`, at)).members;
    check(members.some((m) => m.user.name === "Meena" && m.role === "PAID_CARETAKER"), "Meena joined", members);
    check(!JSON.stringify(members).includes("careos.invalid"), "the made-up email never leaves the server", members);
    check((await call("POST", invites, at, { phone: P, role: "FAMILY_MEMBER" })).code === "MEMBERSHIP_ALREADY_EXISTS", "a member cannot be invited again");
    const work = await call("GET", `/care-circles/${circleId}/tasks/workload`, at);
    check(!JSON.stringify(work).includes("careos.invalid"), "also not in other lists", work);

    // Password ways in do not open it
    check((await call("POST", "/auth/forgot-password", null, { email: `${meena.user.id}@phone.careos.invalid` })).code === "EMAIL_NOT_CONFIGURED", "no password email for it");

    // Delete an account without a password
    r = await call("DELETE", "/auth/me", mt, { password: "Test1234" });
    check(r.status === 400 && r.code === "PHONE_CODE_INVALID", "a password does not delete it", r);
    await again(P);
    await ok({ phone: P });
    check((await call("DELETE", "/auth/me", mt, { code: lastCode() })).status === 200, "a code from the phone does");
    await ok({ phone: P });
    r = await must("POST", "/auth/phone/verify", null, { phone: P, code: lastCode() });
    check(r.isNew, "the number can be used for a new account", r);
    check((await call("DELETE", "/auth/me", at, { password: "wrong" })).code === "PASSWORD_INCORRECT", "accounts with a password still need it");
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
    msg91.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
