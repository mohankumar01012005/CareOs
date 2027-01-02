/**
 * Log in with Facebook, with a pretend Facebook: node test-facebook-login.js
 * Uses a temporary database (dropped at the end). What Google and Facebook share is tested in test-google-login.js too.
 */
const path = require("path");
const crypto = require("crypto");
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
const SocialTicket = require("./src/models/SocialTicket");

const CALLBACK = "http://localhost:5089/api/auth/facebook/callback";
process.env.FACEBOOK_GRAPH_URL = "http://127.0.0.1:5090";
process.env.FACEBOOK_APP_ID = "app-1";
process.env.FACEBOOK_REDIRECT_URI = CALLBACK;
process.env.GOOGLE_TOKEN_URL = "http://127.0.0.1:5090/google";
process.env.GOOGLE_CLIENT_ID = "client-1";
process.env.GOOGLE_CLIENT_SECRET = "google-secret";
process.env.GOOGLE_REDIRECT_URI = "http://localhost:5089/api/auth/google/callback";

let person = null; // what Facebook says about the person; null = Facebook refuses the code
let googleClaims = null;
let asked = null;
let askedMe = null;
const facebookNow = () => Date.now() - 60_000; // our clock is a minute ahead of Facebook's
const companies = require("http").createServer((req, res) => {
  let text = "";
  req.on("data", (d) => (text += d)).on("end", () => {
    const url = new URL(req.url, "http://x");
    res.setHeader("Date", new Date(facebookNow()).toUTCString());
    const send = (data) => res.setHeader("Content-Type", "application/json").end(JSON.stringify(data));
    if (url.pathname === "/google") return send({ id_token: jwt.sign(googleClaims, "x") });
    if (url.pathname === "/me") {
      askedMe = Object.fromEntries(url.searchParams);
      if (Number(askedMe.appsecret_time) * 1000 > facebookNow()) return send({ error: { message: "The appsecret_time is a future timestamp" } });
      return send(person.error ? person : { id: person.id, name: person.name, ...(person.email && { email: person.email }) });
    }
    asked = Object.fromEntries(new URLSearchParams(text));
    return send(person ? { access_token: "token-1", token_type: "bearer" } : { error: { message: "This code has been used.", code: 100 } });
  });
});

const BASE = "http://localhost:5089/api";
const APP = "careosmobile://facebook-login";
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

const start = async (provider = "facebook") => {
  const { data } = await post(`/${provider}/start`, { returnTo: `careosmobile://${provider}-login` });
  const url = new URL(data.url);
  return { secret: data.secret, url, state: url.searchParams.get("state"), nonce: url.searchParams.get("nonce") };
};
const callback = async (query, provider = "facebook") => {
  const res = await fetch(`${BASE}/auth/${provider}/callback?${new URLSearchParams(query)}`, { redirect: "manual" });
  return { status: res.status, location: res.headers.get("location") || "" };
};
/** The whole trip to Facebook and back. */
const visit = async (id, email, name = "Asha Devi") => {
  const s = await start();
  person = { id, email, name };
  const back = await callback({ state: s.state, code: "c1" });
  const params = new URL(back.location).searchParams;
  return { ticket: params.get("ticket"), error: params.get("error"), secret: s.secret, location: back.location };
};
const visitGoogle = async (sub, email) => {
  const s = await start("google");
  googleClaims = { iss: "https://accounts.google.com", aud: "client-1", exp: Math.floor(Date.now() / 1000) + 3600, sub, email, email_verified: true, name: "Asha Devi", nonce: s.nonce };
  const back = await callback({ state: s.state, code: "c1" }, "google");
  return { ticket: new URL(back.location).searchParams.get("ticket"), secret: s.secret };
};
const proofOf = ({ ticket, secret }) => ({ ticket, secret });

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_facebook_${Date.now()}` });
  await new Promise((r) => companies.listen(5090, "127.0.0.1", r));
  let server;
  try {
    server = await new Promise((r) => {
      const s = app.listen(5089, () => r(s));
    });
    await Promise.all([User.init(), SocialTicket.init()]);

    // Settings
    delete process.env.FACEBOOK_APP_SECRET;
    check((await call("GET", "/auth/options")).data.facebookLogin === false, "without the settings Facebook login is hidden");
    check((await post("/facebook/start", { returnTo: APP })).code === "FACEBOOK_NOT_CONFIGURED", "and cannot be started");
    process.env.FACEBOOK_APP_SECRET = "top-secret";
    check((await call("GET", "/auth/options")).data.facebookLogin === true, "with them it is offered");

    // Where the answer may go
    for (const bad of [undefined, "https://evil.test/facebook-login", "careosmobile://google-login", "https://web.careos.test.evil/facebook-login", "https://web.careos.test/google-login", "exp://evil/x/--/facebook-login"]) {
      check((await post("/facebook/start", { returnTo: bad })).code === "FACEBOOK_RETURN_NOT_ALLOWED", `refused: ${bad}`);
    }
    for (const good of [APP, "https://web.careos.test/facebook-login", "http://localhost:5173/facebook-login", "exp://127.0.0.1:8081/--/facebook-login"]) {
      check((await post("/facebook/start", { returnTo: good })).status === 200, `allowed: ${good}`);
    }

    // Facebook's page
    const s = await start();
    const q = Object.fromEntries(s.url.searchParams);
    check(/^https:\/\/www\.facebook\.com\/v\d+\.0\/dialog\/oauth$/.test(s.url.origin + s.url.pathname) && q.client_id === "app-1" && q.redirect_uri === CALLBACK && q.response_type === "code" && q.scope === "public_profile,email", "opens Facebook's page", q);
    check(!s.url.href.includes("top-secret") && !s.url.href.includes(s.secret), "no secret in the address");

    // Things that go wrong on the way back
    check((await callback({ state: "x", code: "c" })).status === 400, "a made-up state goes nowhere");
    check((await callback({ state: (await start("google")).state, code: "c" })).status === 400, "nor does a login that was started for Google");
    check((await callback({ state: s.state, error: "access_denied", error_reason: "user_denied" })).location === `${APP}?error=cancelled`, "cancelled at Facebook");
    person = null;
    check((await callback({ state: s.state, code: "c" })).location === `${APP}?error=failed`, "Facebook refuses the code");
    person = { error: { message: "Invalid appsecret_proof" } };
    check((await callback({ state: s.state, code: "c" })).location === `${APP}?error=failed`, "Facebook does not say who it is");

    // New person
    let v = await visit("f1", "Asha@Example.com");
    check(v.ticket && !v.location.includes("sha@"), "back in the app with a ticket, no personal data in the link", v);
    check(asked.client_secret === "top-secret" && asked.redirect_uri === CALLBACK && asked.code === "c1", "the server asked Facebook properly", asked);
    const proof = crypto.createHmac("sha256", "top-secret").update(`token-1|${askedMe.appsecret_time}`).digest("hex");
    check(askedMe.fields === "id,name,email" && askedMe.appsecret_proof === proof, "and signed its question", askedMe);
    check((await post("/facebook/exchange", { ticket: v.ticket, secret: "wrong" })).code === "FACEBOOK_LOGIN_EXPIRED", "a stolen ticket is worth nothing without the secret");
    check((await post("/google/exchange", proofOf(v))).code === "GOOGLE_LOGIN_EXPIRED", "a Facebook ticket does not work for Google");
    let r = await post("/facebook/exchange", proofOf(v));
    check(r.data?.next === "register" && r.data.email === "asha@example.com" && r.data.name === "Asha Devi" && !r.data.tokens, "a new person is asked to agree first", r);
    const signUp = { ...proofOf(v), name: "Asha Devi", termsVersion: "2026-12-30" };
    r = await post("/facebook/register", signUp);
    const asha = r.data;
    check(r.status === 201 && asha.tokens.accessToken && asha.user.email === "asha@example.com" && asha.user.hasPassword === false && asha.user.facebookLogin === true && asha.user.googleLogin === false, "account made", r);
    check(!("facebookId" in asha.user), "Facebook's number is not shown", asha.user);
    r = await post("/facebook/register", signUp);
    check(r.data?.user?.id === asha.user.id && (await User.countDocuments()) === 1, "sending it again (weak network) logs in to the same account", r);
    r = await post("/facebook/exchange", proofOf(await visit("f1", null)));
    check(r.data?.user?.id === asha.user.id, "next time it logs in, also when Facebook gives no email", r);
    check((await post("/facebook/exchange", proofOf(await visit("f9", "asha@example.com")))).code === "FACEBOOK_EMAIL_IN_USE", "another Facebook account with that email does not");

    // Facebook has no email for this person
    v = await visit("f2", null, "Kamla");
    r = await post("/facebook/exchange", proofOf(v));
    check(r.data?.next === "register" && r.data.email === null, "without an email it is a new person, not somebody else's account", r);
    check((await post("/facebook/link", { ...proofOf(v), password: "x" })).data?.next === "register", "and there is nothing to connect");
    r = await post("/facebook/register", { ...proofOf(v), name: "Kamla" });
    const kamla = r.data;
    check(r.status === 201 && kamla.user.email === null, "account without an email", r);
    r = await post("/facebook/register", { ...proofOf(await visit("f3", null, "Suresh")), name: "Suresh" });
    check(r.status === 201 && r.data.user.id !== kamla.user.id, "a second one gets an account of their own", r);
    check((await post("/facebook/exchange", proofOf(await visit("f2", "asha@example.com")))).data?.user?.id === kamla.user.id, "a later email at Facebook does not move it to another account");

    // The email already has an account with a password
    const ravi = (await post("/register", { name: "Ravi", email: "ravi@example.com", password: "Test1234" })).data;
    v = await visit("f4", "ravi@example.com");
    r = await post("/facebook/exchange", proofOf(v));
    check(r.data?.next === "link" && !r.data.tokens, "Facebook alone does not open it", r);
    check((await post("/facebook/register", { ...proofOf(v), name: "Thief" })).data?.next === "link", "nor does signing up");
    check((await post("/facebook/link", { ...proofOf(v), password: "wrong" })).code === "PASSWORD_INCORRECT", "nor a wrong password");
    r = await post("/facebook/link", { ...proofOf(v), password: "Test1234" });
    check(r.data?.user?.id === ravi.user.id && r.data.user.facebookLogin && r.data.user.hasPassword, "the right password connects it", r);
    check((await post("/facebook/exchange", proofOf(await visit("f4", "ravi@example.com")))).data?.user?.id === ravi.user.id, "from then on Facebook is enough");
    r = await post("/google/link", { ...proofOf(await visitGoogle("g4", "ravi@example.com")), password: "Test1234" });
    check(r.data?.user?.googleLogin && r.data.user.facebookLogin, "Google can be connected as well", r);

    // Made with the other company, so there is no password to ask for
    r = await post("/google/exchange", proofOf(await visitGoogle("g1", "asha@example.com")));
    check(r.code === "USE_OTHER_LOGIN" && r.data.provider === "Facebook" && !r.data.tokens, "Google does not open an account made with Facebook", r);
    const bina = (await post("/google/register", { ...proofOf(await visitGoogle("g5", "bina@example.com")), name: "Bina" })).data;
    r = await post("/facebook/exchange", proofOf(await visit("f5", "bina@example.com")));
    check(r.code === "USE_OTHER_LOGIN" && r.data.provider === "Google", "nor the other way round", r);

    // Delete an account made with Facebook
    const remove = (body, who = kamla) => call("DELETE", "/auth/me", who.tokens.accessToken, body);
    check((await remove({ password: "Test1234" })).status === 400, "a password does not delete it");
    const other = await visit("f6", null);
    check((await remove({ facebookTicket: other.ticket, facebookSecret: other.secret })).code === "FACEBOOK_ACCOUNT_WRONG", "nor another Facebook account");
    v = await visit("f2", null);
    check((await remove({ facebookTicket: v.ticket })).status === 400, "nor half a proof");
    check((await remove({ facebookTicket: v.ticket, facebookSecret: v.secret }, bina)).code === "FACEBOOK_ACCOUNT_WRONG", "nor does it delete an account made with Google");
    check((await remove({ facebookTicket: v.ticket, facebookSecret: v.secret })).status === 200, "logging in at Facebook again does");
    check((await SocialTicket.countDocuments({ personId: "f2" })) === 0 && !(await User.findById(kamla.user.id)).facebookId, "nothing from Facebook is left");
    check((await post("/facebook/exchange", proofOf(await visit("f2", null)))).data?.next === "register", "and a new account can be made");
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
    companies.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
