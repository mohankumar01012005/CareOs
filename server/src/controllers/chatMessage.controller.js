const ChatMessage = require("../models/ChatMessage");
const ChatReceipt = require("../models/ChatReceipt");
const ChatUpload = require("../models/ChatUpload");
const { deleteChatFile } = require("../jobs/chatUploads");
const { EVERYONE } = ChatMessage;

/** What a person can do with one message: star, pin, delete, and see when it was seen. */

/** The oldest one makes room for a new one. */
const MAX_PINNED = 3;
const MAX_STARRED = 200;

const gone = (res) => res.status(404).json({ success: false, message: "This message is not there any more.", code: "MESSAGE_GONE" });

/** `readable`, `show`, `withDetails` and `readersOf` come from the chat controller. */
module.exports = ({ readable, show, withDetails, readersOf }) => {
  const find = (req) => ChatMessage.findOne({ $and: [readable(req, req.params.with), { _id: req.params.messageId }] });

  /** PATCH /chat/:with/messages/:messageId  Body: { starred? (only for me), pinned? (for everybody in this chat), reaction? (one of six, null takes mine away) } */
  const changeMessage = async (req, res, next) => {
    try {
      const message = await find(req).select("deletedAt pinnedAt").lean();
      if (!message || message.deletedAt) return gone(res);
      const { starred, pinned, reaction } = req.body;
      // `deletedAt: null`: somebody may delete it at this very moment.
      const still = { _id: message._id, deletedAt: null };
      if (starred !== undefined) await ChatMessage.updateOne(still, { [starred ? "$addToSet" : "$pull"]: { starredBy: req.userId } });
      if (pinned === true && !message.pinnedAt) {
        await ChatMessage.updateOne(still, { $set: { pinnedAt: new Date() } });
        const inChat = readable(req, req.params.with);
        const all = await ChatMessage.find({ careCircle: inChat.careCircle, chat: inChat.chat, pinnedAt: { $ne: null } })
          .sort({ pinnedAt: -1, _id: -1 })
          .select("_id")
          .lean();
        await ChatMessage.updateMany({ _id: { $in: all.slice(MAX_PINNED).map((m) => m._id) } }, { $unset: { pinnedAt: 1 } });
      }
      if (pinned === false) await ChatMessage.updateOne(still, { $unset: { pinnedAt: 1 } });
      if (reaction !== undefined) {
        await ChatMessage.updateOne(still, { $pull: { reactions: { user: req.userId } } });
        // The condition: two taps at once must not leave two reactions of one person.
        if (reaction) await ChatMessage.updateOne({ ...still, "reactions.user": { $ne: req.userId } }, { $push: { reactions: { user: req.userId, emoji: reaction } } });
      }
      res.locals.nothingNew = pinned === undefined && reaction === undefined; // my stars are nobody else's business
      return res.json({ success: true });
    } catch (error) {
      return next(error);
    }
  };

  /** A forwarded file is stored once: it goes when the last message with it goes. */
  const dropFile = async ({ _id, careCircle, sender, file }) => {
    if (await ChatMessage.exists({ careCircle, "file.s3Key": file.s3Key })) return;
    try {
      await deleteChatFile(file);
    } catch (error) {
      console.error("Chat file not deleted, the daily job tries again:", error.name);
      const { kind, name, mimeType, size, s3Key, s3Bucket, previewKey } = file;
      await ChatUpload.create({ _id, careCircle, sender, kind, name, mimeType, size, s3Key, s3Bucket, previewKey, createdAt: new Date(0) });
    }
  };

  /** DELETE /chat/:with/messages/:messageId?for=me|everyone. For everyone: only what I wrote; the others see "deleted". */
  const deleteMessage = async (req, res, next) => {
    try {
      const message = await find(req).lean();
      if (!message) return res.json({ success: true }); // already gone for me
      if (req.query.for === "me") {
        await ChatMessage.updateOne({ _id: message._id }, { $addToSet: { hiddenFor: req.userId }, $pull: { starredBy: req.userId } });
        res.locals.nothingNew = true;
        return res.json({ success: true });
      }
      if (String(message.sender) !== String(req.userId)) {
        return res.status(403).json({ success: false, message: "You can only delete your own messages for everyone.", code: "NOT_YOUR_MESSAGE" });
      }
      const before = await ChatMessage.findOneAndUpdate(
        { _id: message._id, deletedAt: null },
        { $set: { deletedAt: new Date(), text: "", forwarded: false, starredBy: [], reactions: [] }, $unset: { file: 1, shared: 1, replyTo: 1, pinnedAt: 1 } },
        { returnDocument: "before" }
      ).lean();
      if (before?.file) await dropFile(before);
      res.locals.nothingNew = !before;
      return res.json({ success: true });
    } catch (error) {
      return next(error);
    }
  };

  /** GET /chat/:with/messages/:messageId/info: when it was sent, and when it reached and was seen by each person. About a message from somebody else I only learn my own times. */
  const messageInfo = async (req, res, next) => {
    try {
      const message = await find(req).lean();
      if (!message || message.deletedAt) return gone(res);
      const at = message.createdAt;
      const mine = String(message.sender) === String(req.userId);
      const readers = (await readersOf(req, req.params.with, mine)).filter((r) => r.joinedAt <= at);
      const receipts = await ChatReceipt.find({
        careCircle: message.careCircle,
        chat: message.chat,
        user: { $in: readers.map((r) => r.id) },
        upTo: { $gte: at },
        $or: [{ from: null }, { from: { $lt: at } }],
      }).lean();
      const people = readers.map(({ id, name, profilePhoto, mark }) => {
        const when = (seen) => receipts.find((r) => r.seen === seen && String(r.user) === id)?.at ?? null;
        const seen = mark?.readAt >= at;
        return {
          id,
          name,
          profilePhoto,
          status: seen ? "SEEN" : mark?.deliveredAt >= at ? "DELIVERED" : "SENT",
          // Null with SEEN or DELIVERED: it happened before these times were kept.
          deliveredAt: when(false),
          seenAt: when(true),
        };
      });
      return res.json({ success: true, data: { sentAt: at, people } });
    } catch (error) {
      return next(error);
    }
  };

  /** GET /chat/starred: my starred messages of all chats of this care circle, newest first. */
  const listStarred = async (req, res, next) => {
    try {
      const { careCircle, hiddenFor, createdAt } = readable(req, EVERYONE);
      const found = await withDetails(
        ChatMessage.find({ careCircle, hiddenFor, starredBy: req.userId, $or: [{ chat: EVERYONE, createdAt }, { people: req.userId }] })
          .sort({ createdAt: -1, _id: -1 })
          .limit(MAX_STARRED)
      );
      const messages = found.map((m) => ({
        ...show(m, req),
        with: m.chat === EVERYONE ? EVERYONE : String(m.people.find((id) => String(id) !== String(req.userId))),
      }));
      return res.json({ success: true, data: { messages } });
    } catch (error) {
      return next(error);
    }
  };

  return { changeMessage, deleteMessage, messageInfo, listStarred };
};
