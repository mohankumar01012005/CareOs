const mongoose = require("mongoose");
const CareCircleMember = require("../models/CareCircleMember");
const Expense = require("../models/Expense");
const User = require("../models/User");
const { CAREOS_ROLES, CARETAKER_ROLES, FAMILY_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");
const { claimEdit } = require("../utils/changes.util");
const { sharesOf, balancesOf, settlementsOf } = require("../utils/expense.util");
const { notifyExpense } = require("../utils/notify.util");
const { createOnce } = require("../utils/phoneEntry.util");
const { S3_DOCUMENT_BUCKET, detectMedia, uploadFileToS3, getPresignedDownloadUrl, deleteFileFromS3 } = require("../utils/s3.util");

/** What the care costs: who paid, who shares it, and who owes whom. Only for the family and the patient. */

const FIELDS = ["amount", "category", "paidBy", "splitBetween", "date", "note"];
const BILL_LINK_SECONDS = 900;

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });
const notFound = (res) => refuse(res, 404, "EXPENSE_NOT_FOUND", "This expense was deleted.");
const forbidden = (res) => refuse(res, 403, "FORBIDDEN", "Only a caretaker, the person who paid or the person who added this can change it.");
const notMember = (res) => refuse(res, 400, "PERSON_NOT_IN_FAMILY", "This person is not in the family.");
const filterOf = (req) => ({ _id: req.params.expenseId, careCircle: req.careCircle._id });
const isCaretaker = (req) => CARETAKER_ROLES.includes(req.circleMembership.role);
const mayChange = (req, entry) => isCaretaker(req) || [entry.createdBy, entry.paidBy].some((id) => String(id) === String(req.userId));
const pick = (body) => Object.fromEntries(FIELDS.filter((f) => body[f] !== undefined).map((f) => [f, body[f] === "" ? null : body[f]]));

const badShares = (res) => refuse(res, 400, "SHARES_DO_NOT_ADD_UP", "The parts must add up to the whole amount.");

/**
 * Sharing is optional: without `shares` (own parts) or `splitBetween` (equal parts) the payer carries the whole cost.
 * `before` is the saved entry when it is being changed; what the body leaves out stays as it is.
 */
const shareFields = (body, before) => {
  if (body.shares) {
    return {
      splitBetween: body.shares.map((s) => s.user),
      customShares: body.shares.map(({ user, amount }) => ({ user, amount })),
    };
  }
  if (body.splitBetween) return { splitBetween: body.splitBetween, customShares: null };
  const notShared = !before || (before.splitBetween.length === 1 && String(before.splitBetween[0]) === String(before.paidBy));
  if (notShared) return { splitBetween: [body.paidBy ?? before.paidBy], customShares: null };
  return body.shares === null ? { customShares: null } : {};
};
const addsUp = ({ amount, customShares }) => !customShares?.length || customShares.reduce((sum, s) => sum + s.amount, 0) === amount;

const show = (entry) => ({
  id: String(entry._id),
  kind: entry.kind,
  amount: entry.amount,
  category: entry.category,
  paidBy: String(entry.paidBy),
  shares: sharesOf(entry),
  equalParts: !entry.customShares?.length,
  date: entry.date,
  note: entry.note,
  bill: entry.bill?.s3Key ? { id: entry.bill.id } : null,
  createdBy: String(entry.createdBy),
  editVersion: entry.editVersion || 0,
});

/** The family now, plus everybody who is in one of the entries (also people who left). */
const peopleOf = async (req, entries) => {
  const members = await CareCircleMember.find({
    careCircle: req.careCircle._id,
    role: { $in: FAMILY_ROLES },
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
  }).select("user role").lean();
  const active = new Map(members.map((m) => [String(m.user), m.role]));
  const ids = new Set(active.keys());
  for (const entry of entries) for (const id of [entry.paidBy, entry.createdBy, ...entry.splitBetween]) ids.add(String(id));
  const users = await User.find({ _id: { $in: [...ids] } }).select("name profilePhoto").lean();
  return users.map((u) => ({
    id: String(u._id),
    name: u.name,
    profilePhoto: u.profilePhoto || null,
    active: active.has(String(u._id)),
    isPatient: active.get(String(u._id)) === CAREOS_ROLES.CARE_RECEIVER,
  }));
};

const answer = async (req, res, status, entry) =>
  res.status(status).json({ success: true, data: { expense: show(entry), people: await peopleOf(req, [entry]) } });

/** New people must be in the family now; people who were already in the entry may stay. */
const allInFamily = async (req, ids, before = []) => {
  const known = new Set(before.map(String));
  const check = [...new Set(ids.map(String))].filter((id) => !known.has(id));
  if (!check.length) return true;
  const found = await CareCircleMember.countDocuments({
    careCircle: req.careCircle._id,
    user: { $in: check },
    role: { $in: FAMILY_ROLES },
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
  });
  return found === check.length;
};

/** The others hear about a new expense; about money given back only the two people. Never fails the save. */
const tellFamily = async (req, entry) => {
  const payment = entry.kind === "PAYMENT";
  const ids = payment ? [entry.paidBy, entry.splitBetween[0]] : [entry.paidBy];
  const users = await User.find({ _id: { $in: ids } }).select("name").lean().catch(() => []);
  const nameOf = (id) => users.find((u) => String(u._id) === String(id))?.name ?? null;
  await notifyExpense({
    careCircle: req.careCircle,
    actor: req.user,
    entry,
    payerName: nameOf(entry.paidBy),
    receiverName: payment ? nameOf(entry.splitBetween[0]) : null,
  });
};

/** GET /?month=YYYY-MM  The entries and totals of the month; who owes whom is from all months together. */
const listExpenses = async (req, res, next) => {
  try {
    const { month } = req.query;
    const careCircle = req.careCircle._id;
    const [entries, all] = await Promise.all([
      Expense.find({ careCircle, date: { $gte: `${month}-01`, $lte: `${month}-31` } }).sort({ date: -1, _id: -1 }).lean(),
      Expense.find({ careCircle }).select("amount paidBy splitBetween customShares createdBy date").lean(),
    ]);
    const byCategory = {};
    const paid = {};
    let total = 0;
    for (const { kind, category, paidBy, amount } of entries) {
      if (kind !== "EXPENSE") continue;
      total += amount;
      byCategory[category] = (byCategory[category] || 0) + amount;
      paid[paidBy] = (paid[paidBy] || 0) + amount;
    }
    return res.json({
      success: true,
      data: {
        month,
        firstMonth: all.reduce((first, e) => (e.date < first ? e.date : first), `${month}-01`).slice(0, 7),
        total,
        byCategory: Object.entries(byCategory).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
        paidBy: Object.entries(paid).map(([user, amount]) => ({ user, amount })).sort((a, b) => b.amount - a.amount),
        settle: settlementsOf(balancesOf(all)),
        expenses: entries.map(show),
        people: await peopleOf(req, all),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const getExpense = async (req, res, next) => {
  try {
    const entry = await Expense.findOne(filterOf(req));
    return entry ? await answer(req, res, 200, entry) : notFound(res);
  } catch (error) {
    return next(error);
  }
};

const createExpense = async (req, res, next) => {
  try {
    const fields = { ...pick(req.body), ...shareFields(req.body) };
    if (!addsUp(fields)) return badShares(res);
    if (!(await allInFamily(req, [fields.paidBy, ...fields.splitBetween]))) return notMember(res);
    const { doc, isNew } = await createOnce(
      Expense,
      req.body.id,
      { ...fields, kind: "EXPENSE", careCircle: req.careCircle._id, createdBy: req.userId },
      "createdBy"
    );
    if (isNew) await tellFamily(req, doc);
    else res.locals.nothingNew = true;
    return await answer(req, res, 201, doc);
  } catch (error) {
    return next(error);
  }
};

/** POST /payments  Body: { from, to, amount, date, id? }. `from` gave this money back to `to`. */
const createPayment = async (req, res, next) => {
  try {
    const { id, from, to, amount, date } = req.body;
    if (!isCaretaker(req) && ![from, to].includes(String(req.userId))) {
      return refuse(res, 403, "FORBIDDEN", "Only the two people or a caretaker can write this down.");
    }
    const careCircle = req.careCircle._id;
    // Somebody who left the family can still pay back or be paid back.
    const known = await Expense.find({ careCircle, $or: [{ paidBy: { $in: [from, to] } }, { splitBetween: { $in: [from, to] } }] })
      .select("paidBy splitBetween")
      .lean();
    if (!(await allInFamily(req, [from, to], known.flatMap((e) => [e.paidBy, ...e.splitBetween])))) return notMember(res);
    const { doc, isNew } = await createOnce(
      Expense,
      id,
      { kind: "PAYMENT", amount, date, paidBy: from, splitBetween: [to], careCircle, createdBy: req.userId },
      "createdBy"
    );
    if (isNew) await tellFamily(req, doc);
    else res.locals.nothingNew = true;
    return await answer(req, res, 201, doc);
  } catch (error) {
    return next(error);
  }
};

const updateExpense = async (req, res, next) => {
  try {
    const entry = await Expense.findOne({ ...filterOf(req), kind: "EXPENSE" });
    if (!entry) return notFound(res);
    if (!mayChange(req, entry)) return forbidden(res);
    const fields = { ...pick(req.body), ...shareFields(req.body, entry) };
    const people = [fields.paidBy, ...(fields.splitBetween || [])].filter(Boolean);
    if (!(await allInFamily(req, people, [entry.paidBy, ...entry.splitBetween]))) return notMember(res);
    entry.set(fields);
    if (!addsUp(entry)) return badShares(res);
    await entry.validate();
    await claimEdit(entry, req.body.editVersion);
    await entry.save();
    return await answer(req, res, 200, entry);
  } catch (error) {
    return next(error);
  }
};

const dropBill = async (bill) => {
  if (!bill?.s3Key) return;
  // The entry is already right; a file that stays behind is only a log line, not an error for the person.
  await deleteFileFromS3({ bucket: bill.s3Bucket, key: bill.s3Key }).catch((error) => console.error("Bill photo not deleted:", error.code || error.name));
};

const deleteExpense = async (req, res, next) => {
  try {
    const entry = await Expense.findOne(filterOf(req));
    if (!entry) return notFound(res);
    if (!mayChange(req, entry)) return forbidden(res);
    await entry.deleteOne();
    await dropBill(entry.bill);
    return res.json({ success: true, message: "Expense deleted." });
  } catch (error) {
    return next(error);
  }
};

/** Only the photo changes, so it cannot undo an edit that is saved at the same moment. */
const setBill = async (req, res, bill) => {
  const before = await Expense.findOneAndUpdate({ ...filterOf(req), kind: "EXPENSE" }, { $set: { bill } });
  if (!before) {
    await dropBill(bill);
    return notFound(res);
  }
  await dropBill(before.bill);
  return await answer(req, res, 200, await Expense.findById(before._id) ?? before);
};

const billAllowed = async (req, res) => {
  const entry = await Expense.findOne({ ...filterOf(req), kind: "EXPENSE" });
  if (!entry) return void notFound(res);
  if (!mayChange(req, entry)) return void forbidden(res);
  return entry;
};

/** POST /:expenseId/bill  (multipart: file) */
const saveBill = async (req, res, next) => {
  try {
    if (!(await billAllowed(req, res))) return undefined;
    if (!req.file) return refuse(res, 400, "FILE_REQUIRED", "No photo was uploaded.");
    const media = detectMedia(req.file.buffer);
    if (media?.kind !== "PHOTO") return refuse(res, 400, "UNSUPPORTED_FILE_TYPE", "Only JPEG and PNG photos can be used.");
    const id = String(new mongoose.Types.ObjectId());
    const key = `circles/${req.careCircle._id}/expenses/${req.params.expenseId}/${id}${media.extension}`;
    await uploadFileToS3({ key, buffer: req.file.buffer, contentType: media.mimeType });
    return await setBill(req, res, { id, s3Key: key, s3Bucket: S3_DOCUMENT_BUCKET, mimeType: media.mimeType });
  } catch (error) {
    return next(error);
  }
};

const removeBill = async (req, res, next) => {
  try {
    return (await billAllowed(req, res)) ? await setBill(req, res, null) : undefined;
  } catch (error) {
    return next(error);
  }
};

/** GET /:expenseId/bill  A link that works for 15 minutes. */
const getBillLink = async (req, res, next) => {
  try {
    const bill = (await Expense.findOne(filterOf(req)))?.bill;
    if (!bill?.s3Key) return refuse(res, 404, "FILE_NOT_FOUND", "This photo was deleted.");
    const link = await getPresignedDownloadUrl({
      bucket: bill.s3Bucket,
      key: bill.s3Key,
      contentType: bill.mimeType,
      expiresInSeconds: BILL_LINK_SECONDS,
      isInline: true,
    });
    return res.json({ success: true, data: { url: link.downloadUrl, expiresAt: link.expiresAt } });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  EXPENSE_ROLES: FAMILY_ROLES,
  listExpenses,
  getExpense,
  createExpense,
  createPayment,
  updateExpense,
  deleteExpense,
  saveBill,
  removeBill,
  getBillLink,
};
