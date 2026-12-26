/**
 * Chat: everyone in the care circle, and private between two people. node test-chat.js
 * Uses a temporary database (dropped at the end).
 */
const http = require("http");
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", SMTP_HOST: "", EXPO_PUSH_URL: "http://127.0.0.1:5119" });

const app = require("./server");
const ChatMessage = require("./src/models/ChatMessage");
const ChatRead = require("./src/models/ChatRead");
const Notification = require("./src/models/Notification");
const { PUSH_TEXT } = require("./src/utils/notify.util");

let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, token, body) => {
  const res = await fetch(`http://localhost:5118/api${route}`, {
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
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_chat_${Date.now()}` });
  let server;
  try {
    await Promise.all([ChatMessage.init(), ChatRead.init()]);
    await new Promise((r) => pushServer.listen(5119, "127.0.0.1", r));
    server = await new Promise((r) => {
      const s = app.listen(5118, () => r(s));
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

    let list = await chats(asha);
    check(list.chats[0].with === "all" && list.chats.length === 3 && list.unreadCount === 0, "Everyone first, then each person; nothing unread", list);

    // Everyone
    takePushes();
    const before = await changes();
    let r = await say(asha, "all", "  Papa ate well today  ");
    check(r.status === 201 && r.data.message.text === "Papa ate well today" && r.data.message.sender.name === "Asha", "A message to everyone is saved", r);
    const first = r.data.message;
    check((await changes()) === before + 1, "Open apps see that there is something new");
    let sent = takePushes();
    check(sent.map((m) => m.to).sort().join() === [ravi, doctor].map((p) => `ExponentPushToken[${p.id}]`).sort().join(), "The others get a push, not the sender", sent);
    check(sent.every((m) => !JSON.stringify(m).includes("ate well")), "The push does not contain the message", sent);
    const english = sent.find((m) => m.to.includes(ravi.id));
    check(english.body === "Asha wrote to everyone in Ramesh's group." && english.data.type === "CHAT_MESSAGE" && english.data.chatId === "all" && english.data.circleId === circleId && !("id" in english.data), "The push says who and which chat", english);
    check((await Notification.countDocuments({ type: "CHAT_MESSAGE" })) === 0, "Nothing is added behind the bell");
    check((await messages(doctor, "all")).messages[0].id === first.id, "The doctor reads it");
    list = await chats(ravi);
    check(list.unreadCount === 1 && list.chats[0].unread === 1 && list.chats[0].lastMessage.text === "Papa ate well today", "It counts as unread for the others", list);
    check((await chats(asha)).unreadCount === 0, "My own message is never unread for me");

    // Private
    r = await say(asha, doctor.id, "His sugar was 210 this morning");
    check(r.status === 201, "A private message to the doctor", r);
    sent = takePushes();
    check(sent.length === 1 && sent[0].to.includes(doctor.id) && sent[0].data.chatId === asha.id, "Only the doctor is told, and the push opens the chat with Asha", sent);
    const secret = r.data.message.id;
    check((await messages(doctor, asha.id)).messages[0].id === secret && (await messages(asha, doctor.id)).messages[0].id === secret, "Both see it");
    const everythingRavi = JSON.stringify([await chats(ravi), await messages(ravi, "all"), await messages(ravi, asha.id), await messages(ravi, doctor.id)]);
    check(!everythingRavi.includes("sugar"), "Nobody else can read it", everythingRavi);
    check((await messages(ravi, doctor.id, secret)).messages.length === 0, "Nor find it by its id");
    const peek = await call("POST", `${c}/chat/all/read`, ravi.token, { lastId: secret });
    check(peek.data.read === false, "Nor mark it as read", peek);

    // Read
    const now = await changes();
    await must("POST", `${c}/chat/${asha.id}/read`, doctor.token, { lastId: secret });
    list = await chats(doctor);
    check(list.unreadCount === 1 && list.chats.find((x) => x.with === asha.id).unread === 0, "Reading one chat leaves the other unread", list);
    check((await changes()) > now, "Reading tells the writer's phone to load the new ticks");
    const quiet = await changes();
    await must("POST", `${c}/chat/${asha.id}/read`, doctor.token, { lastId: secret });
    await chats(doctor);
    check((await changes()) === quiet, "Reading or loading the same again makes no phone load anything");
    const newer = (await say(ravi, "all", "Good to hear")).data.message;
    await must("POST", `${c}/chat/all/read`, doctor.token, { lastId: newer.id });
    await must("POST", `${c}/chat/all/read`, doctor.token, { lastId: first.id });
    check((await chats(doctor)).unreadCount === 0, "An older mark that arrives late changes nothing");
    await say(asha, "all", "Dinner at 8");
    check((await chats(doctor)).unreadCount === 1, "A new message is unread again");
    const both = await Promise.all([1, 2].map(() => call("POST", `${c}/chat/all/read`, ravi.token, { lastId: newer.id })));
    check(both.every((x) => x.status === 200), "Two first reads at the same moment both work", both);

    // Ticks
    const tick = async (p, other, messageId) => (await messages(p, other)).messages.find((m) => m.id === messageId).status;
    const t1 = (await say(asha, ravi.id, "One")).data.message.id;
    check((await tick(asha, ravi.id, t1)) === "SENT", "One tick: sent");
    const beforeLoad = await changes();
    await chats(ravi);
    check((await tick(asha, ravi.id, t1)) === "DELIVERED" && (await changes()) > beforeLoad, "Two ticks when their app has loaded it");
    check((await chats(ravi)).chats.find((x) => x.with === asha.id).unread === 1, "Loading it does not count as reading it");
    await must("POST", `${c}/chat/${asha.id}/read`, ravi.token, { lastId: t1 });
    check((await tick(asha, ravi.id, t1)) === "SEEN", "Coloured ticks when they opened the chat");
    check((await tick(ravi, asha.id, t1)) === undefined, "Only the writer gets the ticks");
    const t2 = (await say(asha, ravi.id, "Two")).data.message.id;
    check((await tick(asha, ravi.id, t2)) === "SENT" && (await tick(asha, ravi.id, t1)) === "SEEN", "The next message starts at one tick");
    const g = (await say(asha, "all", "To both")).data.message.id;
    await chats(ravi);
    check((await tick(asha, "all", g)) === "SENT", "Group: one tick until it reached everybody");
    await chats(doctor);
    check((await tick(asha, "all", g)) === "DELIVERED", "Group: two ticks when everybody has it");
    await must("POST", `${c}/chat/all/read`, ravi.token, { lastId: g });
    check((await tick(asha, "all", g)) === "DELIVERED", "Group: not coloured while somebody has not seen it");
    await must("POST", `${c}/chat/all/read`, doctor.token, { lastId: g });
    check((await tick(asha, "all", g)) === "SEEN", "Group: coloured when everybody has seen it");

    // Sent again after a lost reply
    takePushes();
    const id = new mongoose.Types.ObjectId().toString();
    const again = await Promise.all([1, 2, 3].map(() => say(ravi, asha.id, "Can you call me?", id)));
    check(again.every((x) => x.status < 300 && x.data.message.id === id), "The same message sent three times succeeds", again);
    check((await ChatMessage.countDocuments({ _id: id })) === 1 && takePushes().length === 1, "It is saved once and pushed once");
    check((await say(doctor, asha.id, "Not mine", id)).status === 409, "Another person's id is refused");

    // What is refused
    for (const [name, text] of [["empty", "   "], ["too long", "x".repeat(2001)], ["not a text", { $gt: "" }]])
      check((await say(asha, "all", text)).status === 400, `A message that is ${name} is refused`);
    check((await say(asha, "someone", "Hi")).status === 400, "A strange address is refused");
    check((await say(asha, asha.id, "Hi")).status === 404, "Not to myself");
    check((await say(asha, stranger.id, "Hi")).status === 404, "Not to somebody outside the care circle");
    for (const [method, route, body] of [["GET", "/chat"], ["GET", "/chat/all/messages"], ["POST", "/chat/all/messages", { text: "Hi" }], ["POST", "/chat/all/read", { lastId: first.id }]])
      check((await call(method, c + route, stranger.token, body)).status === 403, `A stranger cannot: ${method} ${route}`);
    check((await call("GET", `${c}/chat`)).status === 401, "Not without logging in");

    // Older messages, also when several have the same time
    const at = new Date(Date.now() - 1000);
    await ChatMessage.insertMany(Array.from({ length: 65 }, (_, i) => ({
      careCircle: circleId, chat: ChatMessage.chatKey(asha.id, ravi.id), people: [asha.id, ravi.id], sender: ravi.id,
      text: `m${i}`, createdAt: i < 40 ? at : new Date(at.getTime() + i),
    })));
    const seen = [];
    let page;
    do {
      page = await messages(asha, ravi.id, seen.at(-1)?.id);
      seen.push(...page.messages);
    } while (page.hasMore && seen.length < 200);
    check(seen.length === 68 && new Set(seen.map((m) => m.id)).size === 68, "All pages together: every message once", seen.length);
    check(seen.every((m, i) => !i || m.createdAt <= seen[i - 1].createdAt), "Newest first");

    // Somebody new
    const meena = await join("Meena", "PAID_CARETAKER");
    check((await messages(meena, "all")).messages.length === 0 && (await chats(meena)).unreadCount === 0, "Somebody new does not see what was written before");
    await say(asha, "all", "Welcome Meena");
    check((await messages(meena, "all")).messages.length === 1, "But everything from now on");
    check((await tick(asha, "all", g)) === "SEEN", "Somebody new does not take away the ticks of older messages");

    // Somebody leaves
    const members = (await must("GET", c, asha.token)).members;
    await must("DELETE", `${c}/members/${members.find((m) => m.user.id === doctor.id).id}`, asha.token);
    takePushes();
    check((await call("GET", `${c}/chat/${asha.id}/messages`, doctor.token)).status === 403, "A removed person cannot read any more");
    check((await say(asha, doctor.id, "Hello?")).status === 404, "And cannot be written to");
    await say(asha, "all", "The doctor left");
    check(!takePushes().some((m) => m.to.includes(doctor.id)), "And gets no push");
    const gone = (await chats(asha)).chats.find((x) => x.with === doctor.id);
    check(gone?.active === false && gone.lastMessage.id === secret, "Asha still finds what they wrote to each other", gone);

    // Deleted account
    await must("DELETE", "/auth/me", ravi.token, { password: "Test1234" });
    check((await ChatRead.countDocuments({ user: ravi.id })) === 0, "Deleting the account removes the read marks");
    check((await messages(asha, "all")).messages.some((m) => m.text === "Good to hear" && m.sender.name === "Deleted user"), "The messages stay, as Deleted user");
    await must("DELETE", `${c}/members/${(await must("GET", c, asha.token)).members.find((m) => m.user.id === meena.id).id}`, asha.token);
    await must("DELETE", "/auth/me", asha.token, { password: "Test1234" });
    check((await ChatMessage.countDocuments()) === 0 && (await ChatRead.countDocuments()) === 0, "The last person deletes their account: the chat is gone");

    for (const [language, texts] of Object.entries(PUSH_TEXT))
      check(["all", "x"].every((chatId) => /Asha/.test(texts.CHAT_MESSAGE[1]({ actorName: "Asha", patientName: "Ramesh", chatId }))), `Push text in ${language}`);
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
