const mongoose = require("mongoose");
const ChatMessage = require("../models/ChatMessage");
const ChatRead = require("../models/ChatRead");
const ChatReceipt = require("../models/ChatReceipt");
const CareCircleMember = require("../models/CareCircleMember");
const User = require("../models/User");
const { MEMBERSHIP_STATUS } = require("../constants/roles");
const { createOnce } = require("../utils/phoneEntry.util");
const { notifyChat } = require("../utils/notify.util");
const { bumpChange } = require("../utils/changes.util");
const { readChatReceivedToken, isDeviceKey } = require("../utils/token.util");
const PushDevice = require("../models/PushDevice");
const ChatUpload = require("../models/ChatUpload");
const { startUpload, takeUpload, getFileLink } = require("./chatFile.controller");
const messageActions = require("./chatMessage.controller");
const { EVERYONE, SHARED, chatKey } = ChatMessage;
// Also loads the models a message can point to.
Object.values(SHARED).forEach(({ source: name }) => require(`../models/${name}`));

/** Messages between the people of a care circle: one chat with everyone, and private ones. */

const PAGE = 30;
/** The app shows "99+". */
const MAX_UNREAD = 100;

/** Which messages of this chat I may read. In the group: only those since I joined. Not those I deleted for myself. */
const readable = (req, other) => ({
  careCircle: req.careCircle._id,
  chat: chatKey(req.userId, other),
  hiddenFor: { $ne: req.userId },
  ...(other === EVERYONE && { createdAt: { $gte: req.circleMembership.joinedAt } }),
});

/** What the card of a shared item shows now. `id` and `item` are null when it was deleted, or is not for everybody any more. */
const sharedCard = ({ source, item }) => {
  const [kind, { fields, only = {} }] = Object.entries(SHARED).find(([, s]) => s.source === source);
  const open = !!item?._id && Object.entries(only).every(([field, value]) => item[field] === value);
  return { kind, id: open ? item._id : null, item: open ? Object.fromEntries(fields.map((f) => [f, item[f] ?? null])) : null };
};

const basics = (message) => ({
  id: message._id,
  text: message.text,
  file: message.file
    ? (({ kind, name, mimeType, size, durationSeconds, previewKey }) => ({ kind, name, mimeType, size, durationSeconds, hasPreview: !!previewKey }))(message.file)
    : null,
  shared: message.shared ? sharedCard(message.shared) : null,
  sender: { id: message.sender?._id ?? null, name: message.sender?.name ?? null },
  createdAt: message.createdAt,
  deleted: !!message.deletedAt,
});

/** The answered message; null when it is not for me, because I joined the group after it. */
const quote = ({ replyTo, chat }, req) =>
  replyTo?.createdAt && !(chat === EVERYONE && replyTo.createdAt < req.circleMembership.joinedAt) ? basics(replyTo) : null;

const show = (message, req) => ({
  ...basics(message),
  replyTo: quote(message, req),
  forwarded: !!message.forwarded,
  pinned: !!message.pinnedAt,
  reactions: (message.reactions ?? []).filter((r) => r.user).map(({ user, emoji }) => ({ emoji, id: user._id, name: user.name })),
  starred: (message.starredBy ?? []).some((id) => String(id) === String(req.userId)),
});

const SHARED_ITEM = { path: "shared.item", select: [...new Set(Object.values(SHARED).flatMap((s) => [...s.fields, ...Object.keys(s.only ?? {})]))].join(" ") };
const DETAILS = [
  SHARED_ITEM,
  { path: "sender", select: "name" },
  { path: "reactions.user", select: "name" },
  { path: "replyTo", select: "text file shared sender createdAt deletedAt", populate: [{ path: "sender", select: "name" }, SHARED_ITEM] },
];
const withDetails = (query) => query.populate(DETAILS).lean();

/** Moves my mark in a chat forward, never back, and keeps the time. True when it really moved. */
const moveMark = async (req, chat, upTo, seen) => {
  const me = { careCircle: req.careCircle._id, user: req.userId, chat };
  const save = () =>
    ChatRead.findOneAndUpdate(me, { $max: { deliveredAt: upTo, ...(seen && { readAt: upTo }) } }, { upsert: true, returnDocument: "before" }).lean();
  // Two first marks at once can both try to create the record: the second try finds it.
  const before = await save().catch((error) => (error.code === 11000 ? save() : Promise.reject(error)));
  const at = new Date();
  const readTo = before?.readAt ?? null;
  const gotTo = before?.deliveredAt > readTo ? before.deliveredAt : readTo;
  const steps = [];
  if (!(gotTo >= upTo)) steps.push({ ...me, seen: false, from: gotTo, upTo, at });
  if (seen && !(readTo >= upTo)) steps.push({ ...me, seen: true, from: readTo, upTo, at });
  if (steps.length) await ChatReceipt.insertMany(steps);
  return steps.length > 0;
};

/** What a phone does by itself, also while the app is closed. The slip that came with the push says for whom and which chat. */
const readSlip = (req, res, next) => {
  try {
    req.slip = readChatReceivedToken(req.body.token);
  } catch {
    return res.status(400).json({ success: false, message: "This is not valid any more.", code: "VALIDATION_ERROR", field: "token" });
  }
  return next();
};

/** Is it really the phone of this person, and is it still logged in? Logging out removes the device. */
const isTheirPhone = async ({ slip, body }) =>
  isDeviceKey(body.key, body.device, slip.userId) && !!(await PushDevice.exists({ token: body.device, user: slip.userId }));

/** POST /api/notifications/received: the push reached the phone. That phone also gets the message, to show it in its notification. */
const markReceived = async (req, res, next) => {
  try {
    const { circleId, userId, chat, upTo, messageId } = req.slip;
    const member = await CareCircleMember.exists({ careCircle: circleId, user: userId, membershipStatus: MEMBERSHIP_STATUS.ACTIVE });
    if (member && (await moveMark({ careCircle: { _id: circleId }, userId }, chat, new Date(upTo), false))) await bumpChange(circleId, "chat");
    if (!member || !(await isTheirPhone(req))) return res.json({ success: true });
    const message = await withDetails(ChatMessage.findOne({ _id: messageId, chat, hiddenFor: { $ne: userId }, deletedAt: null }));
    return res.json({ success: true, data: { message: message && basics(message) } });
  } catch (error) {
    return next(error);
  }
};

/** POST /api/notifications/reply: an answer typed into the notification. Goes on to sendMessage like any other message. */
const replyFromPhone = async (req, res, next) => {
  try {
    const { userId, circleId, chatId } = req.slip;
    const user = (await isTheirPhone(req)) && (await User.findOne({ _id: userId, accountStatus: "active" }));
    if (!user) return res.status(403).json({ success: false, message: "Please open CareOS and log in again.", code: "FORBIDDEN" });
    req.user = user;
    req.userId = user._id;
    Object.assign(req.params, { circleId, with: chatId });
    req.body = { id: req.body.id, text: req.body.text };
    return next();
  } catch (error) {
    return next(error);
  }
};

/** Who answers has read it. */
const seenByReply = async (req, res, next) => {
  try {
    const { chat, upTo, circleId } = req.slip;
    await moveMark(req, chat, new Date(upTo), true);
    const send = res.json.bind(res);
    res.json = (body) => {
      bumpChange(circleId, "chat").finally(() => send(body));
      return res;
    };
    return next();
  } catch (error) {
    return next(error);
  }
};

/** Who can have got a message of this chat, with how far they are: the others, or (`others` false) only me. */
const readersOf = async (req, other, others = true) => {
  const who = !others ? req.userId : other === EVERYONE ? { $ne: req.userId } : other;
  const [marks, members] = await Promise.all([
    ChatRead.find({ careCircle: req.careCircle._id, chat: chatKey(req.userId, other), user: who }).lean(),
    others && other !== EVERYONE
      ? User.find({ _id: other }).select("name profilePhoto").lean().then((users) => users.map((user) => ({ user, joinedAt: 0 })))
      : CareCircleMember.find({ careCircle: req.careCircle._id, membershipStatus: MEMBERSHIP_STATUS.ACTIVE, user: who })
          .select("user joinedAt")
          .populate("user", "name profilePhoto")
          .lean(),
  ]);
  const byUser = new Map(marks.map((m) => [String(m.user), m]));
  return members
    .filter((m) => m.user)
    .map(({ user, joinedAt }) => ({
      id: String(user._id),
      name: user.name,
      profilePhoto: user.profilePhoto ?? null,
      joinedAt: other === EVERYONE ? joinedAt : 0,
      mark: byUser.get(String(user._id)),
    }));
};

/**
 * The ticks on my messages: SENT, DELIVERED (their app has it) or SEEN.
 * In the group a tick counts only when it is true for everybody who was there when it was written.
 */
const ticksFor = async (req, other) => {
  const people = await readersOf(req, other);
  return (at) => {
    const readers = people.filter((p) => p.joinedAt <= at).map((p) => p.mark);
    if (!readers.length) return "SENT";
    if (readers.every((m) => m?.readAt >= at)) return "SEEN";
    return readers.every((m) => m?.readAt >= at || m?.deliveredAt >= at) ? "DELIVERED" : "SENT";
  };
};

const activeMembers = (circleId) =>
  CareCircleMember.find({ careCircle: circleId, membershipStatus: MEMBERSHIP_STATUS.ACTIVE })
    .populate("user", "name profilePhoto")
    .lean();

/** GET /chat: everyone first, then each person; the last message and how many I have not read. */
const listChats = async (req, res, next) => {
  try {
    const me = String(req.userId);
    const [members, wroteWith, reads] = await Promise.all([
      activeMembers(req.careCircle._id),
      ChatMessage.distinct("people", { careCircle: req.careCircle._id, people: req.userId }),
      ChatRead.find({ careCircle: req.careCircle._id, user: req.userId }).lean(),
    ]);
    const others = members.filter((m) => m.user && String(m.user._id) !== me);
    // People who left stay in my list when we wrote to each other, so those messages are not lost.
    const here = new Set(others.map((m) => String(m.user._id)));
    const left = await User.find({ _id: { $in: wroteWith.filter((id) => String(id) !== me && !here.has(String(id))) } })
      .select("name profilePhoto")
      .lean();

    const chats = [
      { with: EVERYONE, user: null, role: null, active: others.length > 0 },
      ...others.map(({ user, role }) => ({ with: String(user._id), user, role, active: true })),
      ...left.map((user) => ({ with: String(user._id), user, role: null, active: false })),
    ];
    const marks = new Map(reads.map((r) => [r.chat, r]));
    const full = await Promise.all(
      chats.map(async ({ user, ...chat }) => {
        const mine = readable(req, chat.with);
        const { readAt: seen, deliveredAt } = marks.get(mine.chat) ?? {};
        const [last, unread] = await Promise.all([
          withDetails(ChatMessage.findOne(mine).sort({ createdAt: -1, _id: -1 })),
          ChatMessage.countDocuments({ $and: [mine, { sender: { $ne: req.userId }, deletedAt: null }, seen ? { createdAt: { $gt: seen } } : {}] }, { limit: MAX_UNREAD }),
        ]);
        // Now it is on this phone: the writers get their second tick.
        const arrived = unread > 0 && !(deliveredAt >= last.createdAt) && (await moveMark(req, mine.chat, last.createdAt, false));
        return {
          arrived,
          ...chat,
          name: user?.name ?? null,
          profilePhoto: user?.profilePhoto ?? null,
          lastMessage: last && show(last, req),
          unread,
        };
      })
    );
    if (full.some((c) => c.arrived)) await bumpChange(req.careCircle._id, "chat");
    const [everyone, ...people] = full.map(({ arrived, ...c }) => c);
    const time = (c) => c.lastMessage?.createdAt.getTime() ?? 0;
    people.sort((a, b) => time(b) - time(a) || (a.name || "").localeCompare(b.name || ""));

    res.json({ success: true, data: { chats: [everyone, ...people], unreadCount: full.reduce((n, c) => n + c.unread, 0) } });
  } catch (error) {
    next(error);
  }
};

/** GET /chat/:with/messages?before=<id>: newest first, 30 at a time. The first page also has the pinned ones. With files=1 only photos, videos and documents. */
const listMessages = async (req, res, next) => {
  try {
    const mine = readable(req, req.params.with);
    const { files } = req.query;
    const parts = files ? [mine, { "file.kind": { $in: ["PHOTO", "VIDEO", "DOCUMENT"] } }] : [mine];
    if (req.query.before) {
      const from = await ChatMessage.findOne({ $and: [mine, { _id: req.query.before }] }).select("createdAt").lean();
      if (!from) return res.json({ success: true, data: { messages: [], hasMore: false } });
      parts.push({ $or: [{ createdAt: { $lt: from.createdAt } }, { createdAt: from.createdAt, _id: { $lt: from._id } }] });
    }
    const [found, tick, pinned] = await Promise.all([
      withDetails(
        ChatMessage.find({ $and: parts })
          .sort({ createdAt: -1, _id: -1 })
          .limit(PAGE + 1)
      ),
      ticksFor(req, req.params.with),
      req.query.before || files ? null : withDetails(ChatMessage.find({ ...mine, pinnedAt: { $ne: null } }).sort({ pinnedAt: -1 })),
    ]);
    const messages = found.slice(0, PAGE).map((m) => ({
      ...show(m, req),
      // Only the writer is told whether it was seen.
      ...(String(m.sender?._id) === String(req.userId) && !m.deletedAt && { status: tick(m.createdAt) }),
    }));
    return res.json({ success: true, data: { messages, hasMore: found.length > PAGE, ...(pinned && { pinned: pinned.map((m) => show(m, req)) }) } });
  } catch (error) {
    return next(error);
  }
};

/** The people this message goes to; refuses (404) a person who is not in the care circle. */
const findReceivers = async (req, res, next) => {
  try {
    const other = req.params.with;
    const members = (await activeMembers(req.careCircle._id)).filter((m) => m.user);
    const to = members.map((m) => String(m.user._id)).filter((id) => id !== String(req.userId) && (other === EVERYONE || id === other));
    if (other !== EVERYONE && !to.length) {
      return res.status(404).json({ success: false, message: "This person is not in the care circle.", code: "MEMBER_NOT_FOUND" });
    }
    res.locals.receivers = to;
    return next();
  } catch (error) {
    return next(error);
  }
};

/** What a new message contains: my text, something from this care circle (SHARED), my uploaded file, or a copy of a message I can read ("Forward"). */
const contentOf = async (req) => {
  const { text, file, share, forward } = req.body;
  if (share) {
    const { source, only } = SHARED[share.kind];
    if (!(await mongoose.model(source).exists({ _id: share.id, careCircle: req.careCircle._id, ...only }))) {
      throw Object.assign(new Error("This was deleted meanwhile."), { statusCode: 404, code: "SHARED_ITEM_GONE" });
    }
    return { text, shared: { source, item: share.id } };
  }
  if (!forward) return { text, file: file ? await takeUpload(req) : undefined };
  const source = await ChatMessage.findOne({ $and: [readable(req, forward.from), { _id: forward.messageId, deletedAt: null }] }).lean();
  if (!source) throw Object.assign(new Error("This message is not there any more."), { statusCode: 404, code: "MESSAGE_GONE" });
  return { text: source.text, file: source.file, shared: source.shared, forwarded: true };
};

/**
 * POST /chat/:with/messages  Body: { text, id? }, with `share: { kind, id }` a medicine, task, note, visit, document or reading; after its upload { id, file: true }, or { id?, forward: { from, messageId } };
 * with `replyTo` (a message id) it is an answer. The same id sent again is saved once and pushed once.
 */
const sendMessage = async (req, res, next) => {
  try {
    const other = req.params.with;
    const me = String(req.userId);
    const { id, replyTo } = req.body;
    const sentBefore = id && (await ChatMessage.exists({ _id: id, careCircle: req.careCircle._id, sender: req.userId }));
    const content = sentBefore ? {} : await contentOf(req);
    // Deleted meanwhile: the answer itself must not be lost, it only goes without the quote.
    const answered = replyTo && !sentBefore && (await ChatMessage.exists({ $and: [readable(req, other), { _id: replyTo, deletedAt: null }] }));

    const { doc, isNew } = await createOnce(
      ChatMessage,
      id,
      {
        careCircle: req.careCircle._id,
        chat: chatKey(me, other),
        ...(other !== EVERYONE && { people: [me, other] }),
        sender: req.userId,
        ...content,
        replyTo: answered?._id,
      },
      "sender"
    );
    if (req.body.file) await ChatUpload.deleteOne({ _id: id, sender: req.userId });
    if (isNew) {
      const chatId = other === EVERYONE ? EVERYONE : me;
      await notifyChat({ careCircle: req.careCircle, actor: req.user, userIds: res.locals.receivers, chatId, chat: doc.chat, message: doc });
    }

    await doc.populate(DETAILS);
    return res.status(isNew ? 201 : 200).json({ success: true, data: { message: show(doc.toObject(), req) } });
  } catch (error) {
    return next(error);
  }
};

/** POST /chat/:with/read  Body: { lastId }: I have seen everything up to this message. Never goes back. */
const markRead = async (req, res, next) => {
  try {
    const mine = readable(req, req.params.with);
    const last = await ChatMessage.findOne({ $and: [mine, { _id: req.body.lastId }] }).select("createdAt").lean();
    const moved = !!last && (await moveMark(req, mine.chat, last.createdAt, true));
    res.locals.nothingNew = !moved; // the writers' ticks change only when the mark moved
    return res.json({ success: true, data: { read: !!last } });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  readSlip,
  markReceived,
  replyFromPhone,
  seenByReply,
  ...messageActions({ readable, show, withDetails, readersOf }),
  listChats,
  listMessages,
  findReceivers,
  sendMessage,
  markRead,
  startUpload,
  getFileLink: getFileLink(readable),
};
