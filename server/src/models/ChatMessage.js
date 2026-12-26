const mongoose = require("mongoose");

const MAX_CHAT_TEXT = 2000;
/** The chat of the whole care circle. A private chat is named after its two people, see chatKey. */
const EVERYONE = "all";

/** One text message in a care circle: to everyone, or private between two people. */
const chatMessageSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  chat: { type: String, required: true },
  /** Private chats only: the two people. */
  people: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }], default: undefined },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, required: true, trim: true, maxlength: MAX_CHAT_TEXT },
  createdAt: { type: Date, default: Date.now },
});

chatMessageSchema.index({ careCircle: 1, chat: 1, createdAt: -1, _id: -1 });
chatMessageSchema.index({ careCircle: 1, people: 1 });

/** The same name for both people, whoever asks. */
const chatKey = (me, other) => (other === EVERYONE ? EVERYONE : [String(me), String(other)].sort().join("_"));

module.exports = mongoose.model("ChatMessage", chatMessageSchema);
Object.assign(module.exports, { MAX_CHAT_TEXT, EVERYONE, chatKey });
