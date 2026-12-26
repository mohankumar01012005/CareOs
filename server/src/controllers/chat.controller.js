const ChatMessage = require("../models/ChatMessage");
const ChatRead = require("../models/ChatRead");
const CareCircleMember = require("../models/CareCircleMember");
const User = require("../models/User");
const { MEMBERSHIP_STATUS } = require("../constants/roles");
const { createOnce } = require("../utils/phoneEntry.util");
const { notifyChat } = require("../utils/notify.util");
const { bumpChange } = require("../utils/changes.util");
const ChatUpload = require("../models/ChatUpload");
const { startUpload, takeUpload, getFileLink } = require("./chatFile.controller");
const { EVERYONE, chatKey } = ChatMessage;

/** Messages between the people of a care circle: one chat with everyone, and private ones. */

const PAGE = 30;
/** The app shows "99+". */
const MAX_UNREAD = 100;

/** Which messages of this chat I may read. In the group: only those since I joined. */
const readable = (req, other) => ({
  careCircle: req.careCircle._id,
  chat: chatKey(req.userId, other),
  ...(other === EVERYONE && { createdAt: { $gte: req.circleMembership.joinedAt } }),
});

const show = (message) => ({
  id: message._id,
  text: message.text,
  file: message.file
    ? (({ kind, name, mimeType, size, durationSeconds, previewKey }) => ({ kind, name, mimeType, size, durationSeconds, hasPreview: !!previewKey }))(message.file)
    : null,
  sender: { id: message.sender?._id ?? null, name: message.sender?.name ?? null },
  createdAt: message.createdAt,
});

/** Moves my mark in a chat forward, never back. True when it really moved. */
const moveMark = async (req, chat, marks) => {
  const save = () =>
    ChatRead.updateOne({ careCircle: req.careCircle._id, user: req.userId, chat }, { $max: marks }, { upsert: true });
  // Two first marks at once can both try to create the record: the second try finds it.
  const result = await save().catch((error) => (error.code === 11000 ? save() : Promise.reject(error)));
  return result.modifiedCount + result.upsertedCount > 0;
};

/**
 * The ticks on my messages: SENT, DELIVERED (their app has it) or SEEN.
 * In the group a tick counts only when it is true for everybody who was there when it was written.
 */
const ticksFor = async (req, other) => {
  const [marks, members] = await Promise.all([
    ChatRead.find({ careCircle: req.careCircle._id, chat: chatKey(req.userId, other), user: { $ne: req.userId } }).lean(),
    other === EVERYONE
      ? CareCircleMember.find({ careCircle: req.careCircle._id, membershipStatus: MEMBERSHIP_STATUS.ACTIVE, user: { $ne: req.userId } })
          .select("user joinedAt")
          .lean()
      : [{ user: other, joinedAt: 0 }],
  ]);
  const byUser = new Map(marks.map((m) => [String(m.user), m]));
  return (at) => {
    const readers = members.filter((m) => m.joinedAt <= at).map((m) => byUser.get(String(m.user)));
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
          ChatMessage.findOne(mine).sort({ createdAt: -1, _id: -1 }).populate("sender", "name").lean(),
          ChatMessage.countDocuments({ $and: [mine, { sender: { $ne: req.userId } }, seen ? { createdAt: { $gt: seen } } : {}] }, { limit: MAX_UNREAD }),
        ]);
        // Now it is on this phone: the writers get their second tick.
        const arrived = unread > 0 && !(deliveredAt >= last.createdAt) && (await moveMark(req, mine.chat, { deliveredAt: last.createdAt }));
        return {
          arrived,
          ...chat,
          name: user?.name ?? null,
          profilePhoto: user?.profilePhoto ?? null,
          lastMessage: last && show(last),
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

/** GET /chat/:with/messages?before=<id>: newest first, 30 at a time. */
const listMessages = async (req, res, next) => {
  try {
    const mine = readable(req, req.params.with);
    const parts = [mine];
    if (req.query.before) {
      const from = await ChatMessage.findOne({ $and: [mine, { _id: req.query.before }] }).select("createdAt").lean();
      if (!from) return res.json({ success: true, data: { messages: [], hasMore: false } });
      parts.push({ $or: [{ createdAt: { $lt: from.createdAt } }, { createdAt: from.createdAt, _id: { $lt: from._id } }] });
    }
    const [found, tick] = await Promise.all([
      ChatMessage.find({ $and: parts })
        .sort({ createdAt: -1, _id: -1 })
        .limit(PAGE + 1)
        .populate("sender", "name")
        .lean(),
      ticksFor(req, req.params.with),
    ]);
    const messages = found.slice(0, PAGE).map((m) => ({
      ...show(m),
      // Only the writer is told whether it was seen.
      ...(String(m.sender?._id) === String(req.userId) && { status: tick(m.createdAt) }),
    }));
    return res.json({ success: true, data: { messages, hasMore: found.length > PAGE } });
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

/** POST /chat/:with/messages  Body: { text, id? } or, after its upload, { id, file: true }. The same id sent again is saved once and pushed once. */
const sendMessage = async (req, res, next) => {
  try {
    const other = req.params.with;
    const me = String(req.userId);
    const sentBefore = req.body.file && (await ChatMessage.exists({ _id: req.body.id, careCircle: req.careCircle._id, sender: req.userId }));
    const file = req.body.file && !sentBefore ? await takeUpload(req) : undefined;

    const { doc, isNew } = await createOnce(
      ChatMessage,
      req.body.id,
      {
        careCircle: req.careCircle._id,
        chat: chatKey(me, other),
        ...(other !== EVERYONE && { people: [me, other] }),
        sender: req.userId,
        text: req.body.text,
        file,
      },
      "sender"
    );
    if (file) await ChatUpload.deleteOne({ _id: req.body.id });
    if (isNew) await notifyChat({ careCircle: req.careCircle, actor: req.user, userIds: res.locals.receivers, chatId: other === EVERYONE ? EVERYONE : me });

    await doc.populate("sender", "name");
    return res.status(isNew ? 201 : 200).json({ success: true, data: { message: show(doc) } });
  } catch (error) {
    return next(error);
  }
};

/** POST /chat/:with/read  Body: { lastId }: I have seen everything up to this message. Never goes back. */
const markRead = async (req, res, next) => {
  try {
    const mine = readable(req, req.params.with);
    const last = await ChatMessage.findOne({ $and: [mine, { _id: req.body.lastId }] }).select("createdAt").lean();
    const moved = !!last && (await moveMark(req, mine.chat, { readAt: last.createdAt, deliveredAt: last.createdAt }));
    res.locals.nothingNew = !moved; // the writers' ticks change only when the mark moved
    return res.json({ success: true, data: { read: !!last } });
  } catch (error) {
    return next(error);
  }
};

module.exports = { listChats, listMessages, findReceivers, sendMessage, markRead, startUpload, getFileLink: getFileLink(readable) };
