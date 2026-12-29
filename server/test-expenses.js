/**
 * Care expenses: who may see them, sharing the cost, who owes whom, money given back, the photo of the bill.
 * node test-expenses.js — uses a temporary database (dropped at the end).
 */
const path = require("path");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
Object.assign(process.env, { USE_MOCK_S3: "true", WEB_APP_URL: "", EXPO_PUSH_URL: "http://127.0.0.1:9" });

const app = require("./server");
const User = require("./src/models/User");
const Notification = require("./src/models/Notification");
const CareCircleMember = require("./src/models/CareCircleMember");
const Expense = require("./src/models/Expense");
const { sharesOf, balancesOf, settlementsOf } = require("./src/utils/expense.util");

const ROOT = "http://localhost:5120";
let passed = 0;
let failed = 0;
const check = (ok, name, details) => {
  console.log(`${ok ? "[PASS]" : "[FAIL]"} ${name}${ok ? "" : ` - ${JSON.stringify(details)}`}`);
  ok ? passed++ : failed++;
};
const call = async (method, route, body, token) => {
  const res = await fetch(`${ROOT}/api/${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
const day = (plus) => new Date(Date.now() + 330 * 60 * 1000 + plus * 86400000).toISOString().slice(0, 10);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function run() {
  await mongoose.connect(process.env.MONGO_URI, { dbName: `careos_test_expenses_${Date.now()}` });
  await Promise.all([User.init(), Notification.init(), CareCircleMember.init(), Expense.init()]);
  const server = app.listen(5120);
  try {
    const asha = (await call("POST", "auth/register", { name: "Asha Devi", email: "asha@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const circle = (await call("POST", "care-circles", { name: "Family", recipient: { fullName: "Ramesh" } }, asha)).data.careCircle;
    const join = async (email, role, name) => {
      const invite = await call("POST", `care-circles/${circle.id}/invitations`, { email, role }, asha);
      return (await call("POST", `invitations/${invite.data.token}/accept-and-register`, { name, password: "Pass1234" })).data;
    };
    const meena = await join("meena@example.com", "PAID_CARETAKER", "Meena");
    const url = `care-circles/${circle.id}/expenses`;
    const ravi = await join("ravi@example.com", "FAMILY_MEMBER", "Ravi");
    const sita = await join("sita@example.com", "FAMILY_MEMBER", "Sita");
    const [A, R, S] = [(await call("GET", "auth/me", null, asha)).data.user.id, ravi.user.id, sita.user.id];
    const tokens = { [A]: asha, [R]: ravi.tokens.accessToken, [S]: sita.tokens.accessToken };
    const month = day(0).slice(0, 7);
    const list = async (token = asha, m = month) => call("GET", `${url}?month=${m}`, null, token);
    const add = (body, token = asha) => call("POST", url, { amount: 30000, category: "MEDICINES", paidBy: A, splitBetween: [A, R, S], date: day(0), ...body }, token);
    const settle = async () => (await list()).data.settle;

    // The sums themselves, with many made-up families
    let good = true;
    for (let i = 0; i < 500; i++) {
      const people = Array.from({ length: 1 + (i % 6) }, (_, n) => String(n).padStart(24, "0"));
      const entries = Array.from({ length: 12 }, (_, n) => ({
        _id: new mongoose.Types.ObjectId(),
        amount: 1 + Math.floor(Math.random() * 1e6) * (n % 2 ? 100 : 1),
        paidBy: people[Math.floor(Math.random() * people.length)],
        splitBetween: people.filter((_, k) => k === n % people.length || Math.random() < 0.6),
      }));
      good &&= entries.every((e) => sharesOf(e).reduce((t, x) => t + x.amount, 0) === e.amount);
      const balance = balancesOf(entries);
      for (const { from, to, amount } of settlementsOf(balance)) {
        good &&= amount > 0 && from !== to;
        balance.set(from, balance.get(from) + amount);
        balance.set(to, balance.get(to) - amount);
      }
      good &&= [...balance.values()].every((x) => x === 0);
    }
    check(good, "500 made-up families: shares add up, and after the payments everyone is at zero");

    // Who may see it
    let r = await list(meena.tokens.accessToken);
    check(r.status === 403, "A helper cannot see the expenses", r);
    r = await add({}, meena.tokens.accessToken);
    check(r.status === 403, "Nor add one", r);
    r = await list();
    check(r.status === 200 && r.data.total === 0 && r.data.settle.length === 0 && r.data.people.length === 3, "Empty at first, with the family to choose from", r);

    // Adding
    const id = new mongoose.Types.ObjectId().toString();
    r = await add({ id, note: "Metformin" });
    const first = r.data?.expense;
    check(r.status === 201 && first.shares.every((x) => x.amount === 10000), "₹300 between three is ₹100 each", r);
    r = await add({ id, note: "Metformin" });
    check(r.status === 201 && (await Expense.countDocuments()) === 1, "Sent twice by a phone: saved once", r);
    let s = await settle();
    check(s.length === 2 && s.every((x) => x.to === A && x.amount === 10000), "Ravi and Sita each owe Asha ₹100", s);
    await add({ amount: 15000, category: "TRAVEL", paidBy: R, splitBetween: [A, R, S] }, tokens[R]);
    s = await settle();
    check(same(s, [{ from: S, to: A, amount: 15000 }]), "Ravi paid ₹150 too: only Sita owes, ₹150 to Asha", s);
    r = await add({ amount: 10000, splitBetween: [A, R, S] });
    check(same(r.data.expense.shares.map((x) => x.amount).sort(), [3300, 3300, 3400]), "₹100 between three stays in whole rupees", r.data.expense.shares);
    await call("DELETE", `${url}/${r.data.expense.id}`, null, asha);
    const alone = (await add({ amount: 99900, category: "HELPER", splitBetween: [A] })).data.expense;
    check(same(await settle(), s), "Shared by nobody else: nobody owes anything for it", await settle());

    for (const [body, why] of [[{ amount: 0 }, "no amount"], [{ amount: 10.5 }, "half a paisa"], [{ category: "PARTY" }, "unknown category"], [{ splitBetween: [] }, "nobody shares"], [{ splitBetween: [A, A] }, "somebody twice"], [{ date: day(5) }, "a future day"], [{ date: "2026-02-31" }, "no real day"], [{ paidBy: meena.user.id }, "the helper paid"], [{ splitBetween: [A, meena.user.id] }, "the helper shares"]]) {
      r = await add(body);
      check(r.status === 400, `Refused: ${why}`, r);
    }

    // Sharing is optional, and the parts can be different
    const before70 = await settle();
    r = await add({ amount: 77700, splitBetween: undefined });
    check(r.status === 201 && same(r.data.expense.shares, [{ user: A, amount: 77700 }]) && same(await settle(), before70), "Not shared: Asha carries it, and nobody owes more", r);
    r = await call("PATCH", `${url}/${r.data.expense.id}`, { paidBy: R }, asha);
    check(same(r.data.expense.shares, [{ user: R, amount: 77700 }]) && same(await settle(), before70), "Still not shared after changing who paid", r);
    await call("DELETE", `${url}/${r.data.expense.id}`, null, asha);
    r = await add({ amount: 100000, splitBetween: undefined, shares: [{ user: A, amount: 70000 }, { user: S, amount: 30000 }] });
    const uneven = r.data?.expense;
    check(r.status === 201 && uneven.equalParts === false && (await settle()).find((x) => x.from === S).amount === before70.find((x) => x.from === S).amount + 30000, "₹1,000 as 70 / 30: Sita owes ₹300 more", r);
    r = await call("PATCH", `${url}/${uneven.id}`, { amount: 50000 }, asha);
    check(r.status === 400 && r.code === "SHARES_DO_NOT_ADD_UP", "A new amount needs new parts", r);
    r = await call("PATCH", `${url}/${uneven.id}`, { amount: 50000, splitBetween: [A, S] }, asha);
    check(r.data?.expense.equalParts && r.data.expense.shares.every((x) => x.amount === 25000), "Changed to equal parts", r);
    for (const [shares, why] of [[[{ user: A, amount: 20000 }], "parts below the amount"], [[{ user: A, amount: 30000 }, { user: A, amount: 0 }], "an empty part"], [[{ user: A, amount: 15000 }, { user: A, amount: 15000 }], "the same person twice"], [[{ user: meena.user.id, amount: 30000 }], "a part for the helper"]]) {
      r = await add({ shares });
      check(r.status === 400, `Refused: ${why}`, r);
    }
    await call("DELETE", `${url}/${uneven.id}`, null, asha);

    // Alerts
    const alerts = async (token) => (await call("GET", "notifications?all=1&limit=200", null, token)).data.notifications.filter((n) => n.type === "EXPENSE_ADDED");
    const mine = (await alerts(tokens[S])).find((n) => n.data.expenseId === id);
    check(mine?.data.amount === 30000 && mine.data.payerName === "Asha Devi" && mine.data.category === "MEDICINES", "Sita is told what was added and who paid", mine);
    check((await alerts(tokens[S])).filter((n) => n.data.expenseId === id).length === 1, "Only once, though the phone sent it twice");
    check(!(await alerts(asha)).some((n) => n.data.expenseId === id), "Not the person who added it");
    check((await alerts(meena.tokens.accessToken)).length === 0, "Never the helper");

    // Months
    const old = `${Number(month.slice(0, 4)) - 1}-03`;
    await add({ amount: 60000, category: "TESTS", date: `${old}-31`, splitBetween: [A, R] });
    r = await list();
    check(r.data.total === 144900 && r.data.byCategory[0].category === "HELPER" && r.data.firstMonth === old, "The month counts only its own expenses", r.data);
    check((await list(asha, old)).data.total === 60000, "The old month has its own");
    check(r.data.settle.reduce((t, x) => t + x.amount, 0) === 45000, "Who owes whom counts all months", r.data.settle);
    check((await list(asha, "2026-13")).status === 400, "Refused: no such month");

    // Money given back
    const pay = (body, token) => call("POST", `${url}/payments`, { from: S, to: A, amount: 5000, date: day(0), ...body }, token);
    r = await pay({}, tokens[R]);
    check(r.status === 403, "Somebody else cannot say that Sita paid", r);
    r = await pay({ to: S }, tokens[S]);
    check(r.status === 400, "Nobody pays themselves", r);
    r = await pay({}, tokens[S]);
    const paid = r.data?.expense;
    check(r.status === 201 && paid.kind === "PAYMENT", "Sita gives ₹50 back", r);
    const told = (list) => list.find((n) => n.data.expenseId === paid.id);
    check(told(await alerts(asha))?.data.receiverName === "Asha Devi" && !told(await alerts(tokens[R])), "Asha is told about the money, Ravi is not");
    r = await list();
    check(r.data.settle.find((x) => x.from === S)?.amount === 10000 && r.data.total === 144900, "She owes ₹100 now, and the total of the month is the same", r.data.settle);
    r = await call("PATCH", `${url}/${paid.id}`, { amount: 1 }, asha);
    check(r.status === 404, "A payment cannot be changed", r);

    // Changing
    r = await call("PATCH", `${url}/${first.id}`, { amount: 60000 }, tokens[S]);
    check(r.status === 403, "Sita cannot change what Asha paid", r);
    r = await call("PATCH", `${url}/${first.id}`, { amount: 60000, editVersion: 0 }, asha);
    check(r.status === 200 && r.data.expense.shares[0].amount === 20000, "Asha corrects the amount", r);
    r = await call("PATCH", `${url}/${first.id}`, { amount: 70000, editVersion: 0 }, asha);
    check(r.status === 409 && r.code === "EDIT_CONFLICT", "An older form cannot overwrite it", r);

    // Photo of the bill
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0"), Buffer.alloc(400)]);
    const bill = async (token, data = jpeg) => {
      const form = new FormData();
      form.append("file", new Blob([data], { type: "image/jpeg" }), "bill.jpg");
      const res = await fetch(`${ROOT}/api/${url}/${first.id}/bill`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, ...(await res.json()) };
    };
    check((await bill(tokens[S])).status === 403, "Sita cannot add a photo to it");
    check((await bill(asha, Buffer.from("not a photo at all, only text"))).status === 400, "Only a photo");
    r = await bill(asha);
    const billId = r.data?.expense.bill?.id;
    check(r.status === 200 && billId && !JSON.stringify(r).includes("s3Key"), "The bill is saved; its place in the storage is not shown", r);
    r = await call("GET", `${url}/${first.id}/bill`, null, tokens[S]);
    check(r.status === 200 && r.data.url, "The family gets a link", r);
    check((await call("GET", `${url}/${first.id}/bill`, null, meena.tokens.accessToken)).status === 403, "The helper does not");
    r = await bill(asha);
    check(r.data.expense.bill.id !== billId && r.data.expense.amount === 60000, "A new photo replaces it, and nothing else changes", r);
    r = await call("DELETE", `${url}/${first.id}/bill`, null, asha);
    check(r.status === 200 && r.data.expense.bill === null && (await call("GET", `${url}/${first.id}/bill`, null, asha)).status === 404, "Removed again", r);

    // Live updates, and another family
    const before = (await call("GET", `care-circles/${circle.id}/changes`, null, asha)).data.changes;
    await call("DELETE", `${url}/${alone.id}`, null, asha);
    const after = (await call("GET", `care-circles/${circle.id}/changes`, null, asha)).data.changes;
    check(after.expenses === before.expenses + 1 && after.circle === before.circle, "Open apps notice the change", { before, after });
    const stranger = (await call("POST", "auth/register", { name: "Stranger", email: "x@example.com", password: "Pass1234" })).data.tokens.accessToken;
    const other = (await call("POST", "care-circles", { name: "Other", recipient: { fullName: "Gita" } }, stranger)).data.careCircle;
    check((await call("GET", `care-circles/${other.id}/expenses/${first.id}`, null, stranger)).status === 404, "Another family cannot open it");

    // Somebody leaves, then the family is deleted
    await CareCircleMember.updateOne({ careCircle: circle.id, user: S }, { membershipStatus: "INACTIVE" });
    r = await list();
    check(r.data.people.find((p) => p.id === S)?.active === false && r.data.settle.some((x) => x.from === S), "Somebody who left still has their name and debt", r.data);
    check((await add({ splitBetween: [A, S] })).status === 400, "But gets no new costs");
    check((await pay({}, asha)).status === 201, "And can still pay back");
    r = await call("PATCH", `${url}/${first.id}`, { note: "Two strips", splitBetween: [A, R, S] }, asha);
    check(r.status === 200, "An old expense with them can still be corrected", r);
    await CareCircleMember.updateMany({ careCircle: circle.id, user: { $ne: A } }, { membershipStatus: "INACTIVE" });
    r = await call("DELETE", "auth/me", { password: "Pass1234" }, asha);
    check(r.status === 200 && (await Expense.countDocuments()) === 0, "Deleting the family deletes its expenses", r);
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
