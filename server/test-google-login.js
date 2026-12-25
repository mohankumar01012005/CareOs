/**
 * Log in with Google, with a pretend Google: node test-google-login.js
 * Uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
process.env.EXPO_PUSH_URL = "http://127.0.0.1:9";
process.env.SMTP_HOST = "";
process.env.NODE_ENV = "development";
process.env.WEB_APP_URL = "https://web.careos.test";
delete process.env.CLIENT_URL;

const app = require("./server");
const User = require("./src/models/User");
const GoogleTicket = require("./src/models/GoogleTicket");
const PasswordReset = require("./src/models/PasswordReset");
const { hashResetCode } = require("./src/utils/token.util");

const CALLBACK = "http://localhost:5087/api/auth/google/callback";
process.env.GOOGLE_TOKEN_URL = "http://127.0.0.1:5088/token";
process.env.GOOGLE_CLIENT_ID = "client-1";
process.env.GOOGLE_REDIRECT_URI = CALLBACK;

let claims = null; // what Google says about the person; null = Google refuses the code
let asked = null;
const google = require("http").createServer((req, res) => {
  let text = "";
  req.on("data", (d) => (text += d)).on("end", () => {
    asked = Object.fromEntries(new URLSearchParams(text));
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(claims ? { id_token: jwt.sign(claims, "x") } : { error: "invalid_grant" }));
  });
});

const BASE = "http://localhost:5087/api";
const APP = "careosmobile://google-login";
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
const post = (route, body, token) => call("POST", `/auth${route}`, token, body);

const start = async (returnTo = APP) => {
  const { data } = await post("/google/start", { returnTo });
  const url = new URL(data.url);
  return { secret: data.secret, url, state: url.searchParams.get("state"), nonce: url.searchParams.get("nonce") };
};
const callback = async (query) => {
  const res = await fetch(`${BASE}/auth/google/callback?${new URLSearchParams(query)}`, { redirect: "manual" });
  return { status: res.status, location: res.headers.get("location") || "" };
};
const person = (sub, email, extra) => ({
  iss: "https://accounts.google.com", aud: "client-1", exp: Math.floor(Date.now() / 1000) + 3600, sub, email, email_verified: true, name: "Asha Devi", ...extra,
});
/** The whole trip to Google and back. */
const visit = async (sub, email, extra) => {
  const s = await start();
  claims = person(sub, email, { nonce: s.nonce, ...extra });
  const back = await callback({ state: s.state, code: "c1" });
  const params = new URL(back.location).searchParams;
  return { ticket: params.get("ticket"), error: params.get("error"), secret: s.secret, location: back.location };
};
const proofOf = ({ ticket, secret }) => ({ ticket, secret });

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_google_${Date.now()}` });
  await new Promise((r) => google.listen(5088, "127.0.0.1", r));
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5087, () => r(s));
    });
    await Promise.all([User.init(), GoogleTicket.init()]);

    // Settings
    delete process.env.GOOGLE_CLIENT_SECRET;
    check((await call("GET", "/auth/options")).data.googleLogin === false, "without the settings Google login is hidden");
    check((await post("/google/start", { returnTo: APP })).code === "GOOGLE_NOT_CONFIGURED", "and cannot be started");
    process.env.GOOGLE_CLIENT_SECRET = "top-secret";
    check((await call("GET", "/auth/options")).data.googleLogin === true, "with them it is offered");

    // Where the answer may go
    for (const bad of [undefined, "https://evil.test/google-login", "careosmobile://google-login@evil", "https://web.careos.test.evil/google-login", "https://web.careos.test/other", "javascript:alert(1)"]) {
      check((await post("/google/start", { returnTo: bad })).status === 400, `refused: ${bad}`);
    }
    for (const good of [APP, "https://web.careos.test/google-login", "http://localhost:5173/google-login", "exp://127.0.0.1:8081/--/google-login"]) {
      check((await post("/google/start", { returnTo: good })).status === 200, `allowed: ${good}`);
    }
    process.env.NODE_ENV = "production";
    check((await post("/google/start", { returnTo: "exp://127.0.0.1:8081/--/google-login" })).status === 400, "Expo Go links are refused in production");
    process.env.NODE_ENV = "development";

    // Google's page
    const s = await start();
    const q = Object.fromEntries(s.url.searchParams);
    check(s.url.host === "accounts.google.com" && q.client_id === "client-1" && q.redirect_uri === CALLBACK && q.response_type === "code" && q.prompt === "select_account", "opens Google's page", q);
    check(!s.url.href.includes("top-secret") && !s.url.href.includes(s.secret), "no secret in the address");

    // Things that go wrong on the way back
    check((await callback({ state: "x", code: "c" })).status === 400, "a made-up state goes nowhere");
    check((await callback({ state: s.state, error: "access_denied" })).location === `${APP}?error=cancelled`, "cancelled at Google");
    claims = null;
    check((await callback({ state: s.state, code: "c" })).location === `${APP}?error=failed`, "Google refuses the code");
    for (const [name, extra] of [["another app", { aud: "client-2" }], ["another login", { nonce: "other" }], ["another issuer", { iss: "https://evil.test" }], ["an unverified email", { email_verified: false }], ["an old token", { exp: 1000 }]]) {
      check((await visit("g0", "x@gmail.com", extra)).error === "failed", `refused: token for ${name}`);
    }

    // New person
    let v = await visit("g1", "Asha@Googlemail.com");
    check(v.ticket && !v.location.includes("sha@"), "back in the app with a ticket, no personal data in the link", v);
    check(asked.client_secret === "top-secret" && asked.redirect_uri === CALLBACK && asked.grant_type === "authorization_code", "the server asked Google properly");
    check((await post("/google/exchange", { ticket: v.ticket, secret: "wrong" })).code === "GOOGLE_LOGIN_EXPIRED", "a stolen ticket is worth nothing without the secret");
    check((await post("/google/exchange", { ticket: v.ticket })).status === 400, "nor with no secret");
    check((await post("/google/exchange", { ticket: { $ne: null }, secret: { $ne: null } })).status === 400, "database tricks are refused");
    let r = await post("/google/exchange", proofOf(v));
    check(r.data?.next === "register" && r.data.email === "asha@gmail.com" && r.data.name === "Asha Devi" && !r.data.tokens, "a new person is asked to agree first", r);
    check((await User.countDocuments()) === 0, "no account yet");
    const signUp = { ...proofOf(v), name: "Asha Devi", termsVersion: "2026-12-25" };
    check((await post("/google/register", { ...signUp, name: "A" })).status === 400, "a name is needed");
    r = await post("/google/register", signUp);
    const asha = r.data;
    check(r.status === 201 && asha.tokens.accessToken && asha.user.email === "asha@gmail.com" && asha.user.hasPassword === false && asha.user.googleLogin === true, "account made", r);
    check(asha.user.termsVersion === "2026-12-25", "agreement saved");
    check(!JSON.stringify(asha.user).includes("g1"), "Google's number is not shown");
    r = await post("/google/register", signUp);
    check(r.data?.user?.id === asha.user.id && (await User.countDocuments()) === 1, "sending it again (weak network) logs in to the same account", r);
    check((await call("GET", "/auth/me", asha.tokens.accessToken)).data.user.id === asha.user.id, "the login works");
    r = await post("/google/exchange", proofOf(await visit("g1", "new-address@gmail.com")));
    check(r.data?.user?.id === asha.user.id, "next time it logs in, also after the email changed at Google", r);
    check((await post("/google/exchange", proofOf(await visit("g9", "asha@gmail.com")))).code === "GOOGLE_EMAIL_IN_USE", "another Google account with that email does not");

    // The email already has an account with a password
    const ravi = (await post("/register", { name: "Ravi", email: "ravi@gmail.com", password: "Test1234" })).data;
    check(ravi.user.googleLogin === false, "a normal account is not connected");
    v = await visit("g2", "ravi@gmail.com");
    r = await post("/google/exchange", proofOf(v));
    check(r.data?.next === "link" && !r.data.tokens, "Google alone does not open it", r);
    r = await post("/google/register", { ...proofOf(v), name: "Thief" });
    check(r.data?.next === "link" && !r.data.tokens, "nor does signing up", r);
    r = await post("/google/link", { ...proofOf(v), password: "wrong" });
    check(r.status === 400 && r.code === "PASSWORD_INCORRECT", "nor a wrong password", r);
    r = await post("/google/link", { ...proofOf(v), password: "Test1234" });
    check(r.data?.user?.id === ravi.user.id && r.data.user.googleLogin && r.data.user.hasPassword, "the right password connects it", r);
    r = await post("/google/exchange", proofOf(await visit("g2", "ravi@gmail.com")));
    check(r.data?.user?.id === ravi.user.id, "from then on Google is enough", r);
    check((await post("/login", { email: "ravi@gmail.com", password: "Test1234" })).status === 200, "the password still works too");
    await post("/register", { name: "Mina", email: "mina@gmail.com", password: "Test1234" });
    v = await visit("g3", "mina@gmail.com");
    for (let i = 0; i < 5; i++) await post("/google/link", { ...proofOf(v), password: "guess" });
    check((await post("/google/link", { ...proofOf(v), password: "Test1234" })).code === "GOOGLE_LOGIN_EXPIRED", "five wrong passwords end the ticket");

    // Too late, suspended
    v = await visit("g4", "late@gmail.com");
    await GoogleTicket.updateMany({ googleId: "g4" }, { expiresAt: new Date(Date.now() - 1000) });
    check((await post("/google/exchange", proofOf(v))).code === "GOOGLE_LOGIN_EXPIRED", "an old ticket is refused");
    await User.updateOne({ _id: ravi.user.id }, { accountStatus: "suspended" });
    check((await post("/google/exchange", proofOf(await visit("g2", "ravi@gmail.com")))).code === "ACCOUNT_INACTIVE", "a suspended account stays closed");

    // A first password for an account made with Google
    await PasswordReset.create({ userId: asha.user.id, codeHash: hashResetCode(asha.user.id, "123456"), codeExpiresAt: new Date(Date.now() + 60e3), windowEndsAt: new Date(Date.now() + 60e3) });
    r = await post("/reset-password", { email: "asha@gmail.com", code: "123456", password: "Fresh1234" });
    check(r.data?.user?.hasPassword === true && r.data.user.googleLogin, "forgot password gives it a password", r);

    // Delete an account made with Google
    v = await visit("g5", "bina@gmail.com");
    const bina = (await post("/google/register", { ...proofOf(v), name: "Bina" })).data;
    const remove = (body) => call("DELETE", "/auth/me", bina.tokens.accessToken, body);
    check((await remove({ password: "Test1234" })).status === 400, "a password does not delete it");
    check((await remove({ code: "123456" })).status === 400, "nor an SMS code");
    const other = await visit("g6", "other@gmail.com");
    check((await remove({ googleTicket: other.ticket, googleSecret: other.secret })).code === "GOOGLE_ACCOUNT_WRONG", "nor another Google account");
    check((await remove({ googleTicket: v.ticket })).status === 400, "nor half a proof");
    v = await visit("g5", "bina@gmail.com");
    check((await remove({ googleTicket: v.ticket, googleSecret: v.secret })).status === 200, "logging in at Google again does");
    check((await GoogleTicket.countDocuments({ googleId: "g5" })) === 0 && !(await User.findById(bina.user.id)).googleId, "nothing from Google is left");
    r = await post("/google/exchange", proofOf(await visit("g5", "bina@gmail.com")));
    check(r.data?.next === "register", "and a new account can be made", r);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
    google.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
