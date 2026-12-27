/**
 * Chat: what a person can do with one message (reply, forward, star, pin, info, delete). node test-chat-actions.js
 * Uses a temporary database (dropped at the end).
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", MOCK_S3_URL: "http://localhost/mock-files", SMTP_HOST: "", EXPO_PUSH_URL: "http://127.0.0.1:5115" });

const app = require("./server");
const ChatMessage = require("./src/models/ChatMessage");
const ChatRead = require("./src/models/ChatRead");
const ChatReceipt = require("./src/models/ChatReceipt");
const ChatUpload = require("./src/models/ChatUpload");
const { mockFiles } = require("./src/utils/s3.util");

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, token, body) => {
  const res = await fetch(`http://localhost:5114/api${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
};
const must = async (...args) => {
  const r = await call(...args);
  if (r.status >= 300) throw new Error(`${args[1]}: ${JSON.stringify(r)}`);
  return r.data;
};
let pushes = [];
const takePushes = () => pushes.splice(0);
const pushServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const list = JSON.parse(body);
    pushes.push(...list);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: list.map(() => ({ status: "ok" })) }));
  });
});

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_chatact_${Date.now()}` });
  let server;
  try {
    await Promise.all([ChatMessage.init(), ChatRead.init(), ChatReceipt.init(), ChatUpload.init()]);
    await new Promise((r) => pushServer.listen(5115, "127.0.0.1", r));
    server = await new Promise((r) => {
      const s = app.listen(5114, () => r(s));
    });
    const register = async (name) => {
      const d = await must("POST", "/auth/register", null, { name, email: `${name}@example.com`, password: "Test1234" });
      return { id: d.user.id, token: d.tokens.accessToken };
    };
    const asha = await register("Asha");
    const circleId = (await must("POST", "/care-circles", asha.token, { name: "Family", recipient: { fullName: "Ramesh" } })).careCircle.id;
    const c = `/care-circles/${circleId}`;
    const join = async (name, role) => {
      const invite = await must("POST", `${c}/invitations`, asha.token, { email: `${name}@example.com`, role });
      const d = await must("POST", `/invitations/${invite.token}/accept-and-register`, null, { name, password: "Test1234" });
      return { id: d.user.id, token: d.tokens.accessToken };
    };
    const ravi = await join("Ravi", "FAMILY_MEMBER");
    const doctor = await join("Rao", "PAID_DOCTOR");
    const stranger = await register("Stranger");
    for (const [p, language] of [[asha, "hi"], [ravi, "en"], [doctor, "ta"]])
      await must("POST", "/notifications/devices", p.token, { token: `ExponentPushToken[${p.id}]`, language });
    const chats = async (p) => must("GET", `${c}/chat`, p.token);
    const messages = async (p, other, before) => must("GET", `${c}/chat/${other}/messages${before ? `?before=${before}` : ""}`, p.token);
    const say = (p, other, text, id) => call("POST", `${c}/chat/${other}/messages`, p.token, { text, id });
    const changes = async () => (await must("GET", `${c}/changes`, asha.token)).changes.chat;

    const first = (await say(asha, "all", "Papa ate well today")).data.message;
    const secret = (await say(asha, doctor.id, "His sugar was 210 this morning")).data.message.id;
    const meena = await join("Meena", "PAID_CARETAKER");
    // Files
    const pdf = Buffer.from("%PDF-1.4 blood report");
    const start = (p, other, body) => call("POST", `${c}/chat/${other}/files`, p.token, body);
    const newId = () => new mongoose.Types.ObjectId().toString();
    /** What the phone does: ask where to, send the file there, then make it a message. */
    const sendFile = async (p, other, kind, name, content, extra = {}) => {
      const fileId = extra.id ?? newId();
      const began = await start(p, other, { id: fileId, kind, name, size: content.length, ...extra });
      if (began.status >= 300) return began;
      if (began.data.uploadUrl) mockFiles.set(began.data.uploadUrl.split("/mock-files/")[1], { buffer: content, contentType: began.data.headers["Content-Type"] });
      return { ...(await call("POST", `${c}/chat/${other}/messages`, p.token, { id: fileId, file: true })), uploaded: !!began.data.uploadUrl };
    };
    // Holding a message: reply, forward, star, pin, info, delete
    const change = (p, other, m, body) => call("PATCH", `${c}/chat/${other}/messages/${m}`, p.token, body);
    const erase = (p, other, m, who) => call("DELETE", `${c}/chat/${other}/messages/${m}?for=${who}`, p.token);
    const info = (p, other, m) => call("GET", `${c}/chat/${other}/messages/${m}/info`, p.token);
    const send = (p, other, body) => call("POST", `${c}/chat/${other}/messages`, p.token, body);
    const get = async (p, other, m) => (await messages(p, other)).messages.find((x) => x.id === m);
    const starred = async (p) => (await must("GET", `${c}/chat/starred`, p.token)).messages;

    const ask = (await say(asha, "all", "Did he eat?")).data.message.id;
    r = await send(ravi, "all", { text: "Yes, two rotis", replyTo: ask });
    check(r.status === 201 && r.data.message.replyTo.text === "Did he eat?" && r.data.message.replyTo.sender.name === "Asha", "An answer shows what it answers", r);
    const answer = r.data.message.id;
    check((await get(asha, "all", answer)).replyTo.id === ask, "Also for the others");
    const wrongChat = await send(ravi, "all", { text: "Hm", replyTo: secret });
    check(wrongChat.status === 201 && wrongChat.data.message.replyTo === null, "A private message of others cannot be pulled out by answering it", wrongChat);
    check((await send(asha, "all", { text: "Hm", replyTo: "x" })).status === 400, "A strange replyTo is refused");
    const early = await send(ravi, "all", { text: "About the first one", replyTo: first.id });
    check(early.data.message.replyTo.text === "Papa ate well today" && (await get(meena, "all", early.data.message.id)).replyTo === null, "Somebody who joined later does not see an older message inside an answer", early);

    takePushes();
    r = await send(asha, ravi.id, { id: newId(), forward: { from: "all", messageId: answer } });
    check(r.status === 201 && r.data.message.text === "Yes, two rotis" && r.data.message.forwarded === true && r.data.message.replyTo === null, "A forwarded message", r);
    check(takePushes().length === 1, "It is pushed like any other");
    check((await send(ravi, "all", { forward: { from: doctor.id, messageId: secret } })).code === "MESSAGE_GONE", "Nobody can forward what they cannot read");
    check((await send(ravi, asha.id, { forward: { from: "nowhere", messageId: secret } })).status === 400 && (await send(ravi, asha.id, { forward: "x" })).status === 400, "A strange forward is refused");
    const report = (await sendFile(ravi, "all", "DOCUMENT", "Report.pdf", pdf)).data.message.id;
    const copyId = newId();
    const copy = (await send(asha, ravi.id, { id: copyId, forward: { from: "all", messageId: report } })).data.message;
    check(copy.file.name === "Report.pdf" && (await call("GET", `${c}/chat/${asha.id}/files/${copyId}`, ravi.token)).status === 200, "A file is forwarded without sending it again", copy);
    const shared = (await must("GET", `${c}/chat/all/messages?files=1`, asha.token)).messages;
    check(shared.length === 1 && shared[0].id === report, "Only the files of a chat", shared);
    check((await must("GET", `${c}/chat/${asha.id}/messages?files=1`, ravi.token)).messages[0].id === copyId && (await must("GET", `${c}/chat/${ravi.id}/messages?files=1`, doctor.token)).messages.length === 0, "Each chat has its own files, others see none");
    const stored = () => [...mockFiles.keys()].some((k) => k.includes(report));

    let mark = await changes();
    await change(ravi, "all", ask, { starred: true });
    await change(ravi, asha.id, copyId, { starred: true });
    check((await get(ravi, "all", ask)).starred === true && (await get(asha, "all", ask)).starred === false && (await changes()) === mark, "A star is only for me");
    let stars = await starred(ravi);
    check(stars.map((m) => [m.id, m.with].join()).join("|") === [[copyId, asha.id].join(), [ask, "all"].join()].join("|") && (await starred(asha)).length === 0, "My starred messages of all chats", stars);
    await change(ravi, "all", ask, { starred: false });
    check((await starred(ravi)).length === 1, "Taking the star away");
    check((await change(doctor, asha.id, copyId, { starred: true })).code === "MESSAGE_GONE", "Not a message of others");
    check((await change(ravi, "all", ask, {})).status === 400 && (await change(ravi, "all", ask, { pinned: "yes" })).status === 400, "A strange change is refused");

    mark = await changes();
    for (const m of [ask, answer, report, early.data.message.id]) await change(ravi, "all", m, { pinned: true });
    const top = (await messages(asha, "all")).pinned.map((m) => m.id);
    check(top.join() === [early.data.message.id, report, answer].join() && (await changes()) > mark, "Pinned for everybody, newest first; the fourth takes the place of the oldest", top);
    await change(asha, "all", report, { pinned: false });
    check((await messages(ravi, "all")).pinned.length === 2 && (await messages(ravi, asha.id)).pinned.length === 0, "Everybody can unpin; other chats are not touched");

    const q = (await say(asha, "all", "Who is at home?")).data.message.id;
    let i = (await info(asha, "all", q)).data;
    check(i.people.length === 3 && i.people.every((p) => p.status === "SENT" && !p.seenAt && !p.deliveredAt), "Info: just sent", i);
    await chats(doctor);
    await must("POST", `${c}/chat/all/read`, ravi.token, { lastId: q });
    const seenFirst = (await info(asha, "all", q)).data.people.find((p) => p.id === ravi.id).seenAt;
    await new Promise((r) => setTimeout(r, 30));
    const later = (await say(asha, "all", "Anybody?")).data.message.id;
    await must("POST", `${c}/chat/all/read`, ravi.token, { lastId: later });
    i = (await info(asha, "all", q)).data;
    const of = (p) => i.people.find((x) => x.id === p.id);
    check(of(ravi).status === "SEEN" && of(ravi).seenAt === seenFirst && new Date(seenFirst) >= new Date(i.sentAt) && of(ravi).deliveredAt, "Info: when each person saw it, not changed by later messages", i);
    check(of(doctor).status === "DELIVERED" && of(doctor).deliveredAt && !of(doctor).seenAt && of(meena).status === "SENT", "Info: only reached the phone, or nothing yet", i);
    i = (await info(ravi, "all", q)).data;
    check(i.people.length === 1 && i.people[0].id === ravi.id && i.people[0].seenAt === seenFirst, "About a message of somebody else I only learn my own times", i);
    check((await info(ravi, doctor.id, secret)).code === "MESSAGE_GONE" && (await info(stranger, "all", q)).status === 403, "No info about messages of others");
    await ChatReceipt.deleteMany({ user: ravi.id });
    i = (await info(asha, "all", q)).data;
    check(of(ravi).status === "SEEN" && of(ravi).seenAt === null, "Seen before times were kept: no invented time", i);

    mark = await changes();
    await erase(ravi, "all", q, "me");
    check(!(await get(ravi, "all", q)) && (await get(asha, "all", q)).text === "Who is at home?" && (await changes()) === mark, "Delete for me: the others keep it");
    check((await erase(ravi, "all", later, "everyone")).code === "NOT_YOUR_MESSAGE", "Nobody deletes the message of another person for everyone");
    check((await erase(ravi, "all", later, "all")).status === 400, "It has to be said for whom");
    await erase(asha, "all", later, "me");
    check((await chats(asha)).chats[0].lastMessage.id === q, "The list then shows the message before it");

    await erase(ravi, "all", report, "everyone");
    check(stored() && (await call("GET", `${c}/chat/${asha.id}/files/${copyId}`, ravi.token)).status === 200, "The forwarded copy keeps its file");
    let ghost = await get(asha, "all", report);
    check(ghost.deleted && !ghost.text && !ghost.file && (await call("GET", `${c}/chat/all/files/${report}`, asha.token)).status === 404, "Deleted for everyone: only that is left", ghost);
    await erase(asha, ravi.id, copyId, "everyone");
    check(!stored() && (await starred(ravi)).length === 0, "With the last copy the file is deleted too, and the star");
    await erase(asha, "all", ask, "everyone");
    const left = await get(ravi, "all", answer);
    check(left.replyTo.deleted && !left.replyTo.text, "Answers do not keep the text of a deleted message", left);
    check((await ChatMessage.findById(ask).lean()).text === "", "It is really gone from the database");
    for (const x of [await change(asha, "all", ask, { pinned: true }), await info(asha, "all", ask), await send(ravi, asha.id, { forward: { from: "all", messageId: ask } })])
      check(x.status === 404 && x.code === "MESSAGE_GONE", "Nothing more can be done with it", x);
    check((await send(ravi, "all", { text: "Too late", replyTo: ask })).data.message.replyTo === null, "An answer to it still arrives, without the quote");
    check((await erase(asha, "all", ask, "everyone")).status === 200, "Deleting it twice is fine");
    const oops = (await say(asha, "all", "Wrong group")).data.message.id;
    const many = (await chats(ravi)).chats[0].unread;
    await erase(asha, "all", oops, "everyone");
    check((await chats(ravi)).chats[0].unread === many - 1, "A deleted message is not a new message");

    // The phone confirms the push by itself, also while the app is closed and without a login.
    const slip = (p) => takePushes().find((m) => m.to.includes(p.id))?.data.received;
    const got = (token) => call("POST", "/notifications/received", null, { token });
    const status = async (p, chat, id) => (await get(p, chat, id)).status;
    takePushes();
    const closed = (await say(asha, ravi.id, "Are you there?")).data.message.id;
    const mine = slip(ravi);
    check(!!mine && (await status(asha, ravi.id, closed)) === "SENT", "Sent: one tick until the phone answers");
    mark = await changes();
    check((await got(mine)).status === 200 && (await status(asha, ravi.id, closed)) === "DELIVERED" && (await changes()) > mark, "The push reached the closed app: two ticks, and the writer's screen is told");
    check((await chats(ravi)).chats.find((x) => x.with === asha.id).unread > 0, "It is still a new message for the reader");
    mark = await changes();
    check((await got(mine)).status === 200 && (await changes()) === mark, "Confirmed twice changes nothing");
    const next = (await say(asha, ravi.id, "Hello?")).data.message.id;
    takePushes();
    await got(mine);
    check((await status(asha, ravi.id, next)) === "SENT", "An old slip does not count for a newer message");
    const toAll = (await say(asha, "all", "Hello all")).data.message.id;
    const slips = new Map(takePushes().map((m) => [m.to, m.data.received]));
    await got(slips.get(`ExponentPushToken[${ravi.id}]`));
    check(slips.size === 2 && (await status(asha, "all", toAll)) === "SENT" && (await info(asha, "all", toAll)).data.people.find((p) => p.id === ravi.id).status === "DELIVERED", "Group: one phone is not everybody, Info shows who has it");
    for (const bad of [undefined, "", "abc", { $gt: "" }, mine.slice(0, -3) + "abc", asha.token]) check((await got(bad)).status === 400, "A false slip is refused", bad);
    check((await call("GET", `${c}/chat`, mine)).status === 401, "A slip is not a login");
    await say(asha, ravi.id, "One more");
    const late = slip(ravi);
    await mongoose.connection.collection("carecirclemembers").updateOne({ user: new mongoose.Types.ObjectId(ravi.id) }, { $set: { membershipStatus: "INACTIVE" } });
    mark = await changes();
    check((await got(late)).status === 200 && (await changes()) === mark, "Somebody who left confirms nothing");
    await mongoose.connection.collection("carecirclemembers").updateOne({ user: new mongoose.Types.ObjectId(ravi.id) }, { $set: { membershipStatus: "ACTIVE" } });


    // Reactions
    const reactions = async (p, id) => (await get(p, "all", id)).reactions.map((r) => `${r.name} ${r.emoji}`).sort().join();
    const react = (p, id, reaction) => change(p, "all", id, { reaction });
    takePushes();
    mark = await changes();
    await react(ravi, toAll, "👍");
    check((await reactions(asha, toAll)) === "Ravi 👍" && (await changes()) > mark && takePushes().length === 0, "A reaction shows for the others, without a push");
    await Promise.all([react(ravi, toAll, "❤️"), react(ravi, toAll, "🙏"), react(doctor, toAll, "😂")]);
    check((await reactions(asha, toAll)).split(",").length === 2, "One reaction per person, also with two taps at once", await reactions(asha, toAll));
    await react(ravi, toAll, null);
    check((await reactions(ravi, toAll)) === "Rao 😂", "Taken away again");
    for (const bad of ["🍕", "", 1, { $gt: "" }]) check((await react(ravi, toAll, bad)).status === 400, "Only the six reactions", bad);
    check((await react(stranger, toAll, "👍")).status === 403, "Not by a stranger");
    const gone = (await say(asha, "all", "Oops")).data.message.id;
    await react(ravi, gone, "👍");
    await erase(asha, "all", gone, "everyone");
    check((await reactions(ravi, gone)) === "" && (await react(ravi, gone, "👍")).status === 404, "Nothing stays on a deleted message");

    // The phone shows the message in its notification and answers from there, without a login.
    const phone = (p) => `ExponentPushToken[${p.id}]`;
    const key = async (p) => (await must("POST", "/notifications/devices", p.token, { token: phone(p), language: "en" })).replyKey;
    const ravisKey = await key(ravi);
    takePushes();
    const secretText = (await say(asha, ravi.id, "Papa has fever")).data.message.id;
    const push = takePushes().find((m) => m.to === phone(ravi));
    check(!JSON.stringify(push).includes("fever") && !JSON.stringify(push).includes(ravisKey), "Neither the text nor the key is in the push", push);
    const token = push.data.received;
    const load = (more) => call("POST", "/notifications/received", null, { token, ...more });
    const loaded = (await load({ device: phone(ravi), key: ravisKey })).data?.message;
    check(loaded?.text === "Papa has fever" && loaded.sender.name === "Asha", "Ravi's own phone gets the text", loaded);
    for (const bad of [{}, { device: phone(ravi) }, { device: phone(ravi), key: "0".repeat(64) }, { device: phone(doctor), key: await key(doctor) }, { device: phone(ravi), key: { $gt: "" } }]) check(!(await load(bad)).data, "No text for anybody else", bad);
    const answerNow = (more) => call("POST", "/notifications/reply", null, { token, device: phone(ravi), key: ravisKey, id: replyId, text: "I am coming", ...more });
    const replyId = String(new mongoose.Types.ObjectId());
    for (const bad of [{ key: undefined }, { key: "x" }, { device: phone(doctor) }]) check((await answerNow(bad)).status === 403, "No answer from another phone", bad);
    for (const bad of [{ token: "x" }, { text: " " }, { text: "a".repeat(2001) }, { id: "x" }]) check((await answerNow(bad)).status === 400, "A wrong answer is refused", Object.keys(bad));
    mark = await changes();
    const sentNow = await answerNow();
    check(sentNow.status === 201 && (await changes()) > mark, "The answer is sent", sentNow);
    check((await answerNow()).status === 200 && (await ChatMessage.countDocuments({ text: "I am coming" })) === 1, "Sent twice, saved once");
    const seenThere = await get(asha, ravi.id, replyId);
    check(seenThere?.sender.name === "Ravi" && (await status(asha, ravi.id, secretText)) === "SEEN" && takePushes().filter((m) => m.to === phone(asha)).length === 1, "It comes from Ravi in the same chat, Asha gets one push and sees that Ravi has read hers", seenThere);
    await say(asha, "all", "Who buys milk?");
    const groupSlip = takePushes().find((m) => m.to === phone(ravi)).data.received;
    await answerNow({ token: groupSlip, id: String(new mongoose.Types.ObjectId()), text: "Me" });
    check((await chats(asha)).chats[0].lastMessage.text === "Me", "In the group the answer goes to the group");
    await erase(asha, ravi.id, secretText, "everyone");
    check((await load({ device: phone(ravi), key: ravisKey })).data.message === null, "A deleted message is not shown any more");
    await must("DELETE", "/notifications/devices", ravi.token, { token: phone(ravi) });
    check((await answerNow({ id: String(new mongoose.Types.ObjectId()) })).status === 403 && !(await load({ device: phone(ravi), key: ravisKey })).data, "After logging out the phone can do neither");

    check((await change(stranger, "all", q, { pinned: true })).status === 403 && (await erase(stranger, "all", q, "everyone")).status === 403 && (await call("GET", `${c}/chat/starred`, stranger.token)).status === 403, "A stranger can do none of this");
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    server?.close();
    pushServer.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
run().catch((error) => {
  console.error(error);
  process.exit(1);
});
