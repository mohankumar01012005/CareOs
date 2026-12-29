const mongoose = require("mongoose");

const MAX_CHAT_TEXT = 2000;
/** The chat of the whole care circle. A private chat is named after its two people, see chatKey. */
const EVERYONE = "all";
/** The app shows these six. */
const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
/**
 * What can be shared into a chat: where it is saved, and what its card shows. All of it is open to every member of the
 * care circle. `only`: what must be true for that; checked when it is sent and each time the card is shown.
 */
const SHARED = {
  MEDICINE: { source: "Medication", fields: ["name", "dosage", "form", "foodTiming", "schedule", "status"] },
  TASK: { source: "CareTask", fields: ["title", "category", "status", "dueDate", "timeSlot", "exactTime"] },
  NOTE: { source: "CareNote", fields: ["content", "category", "urgency", "vitalsSnapshot", "createdAt"] },
  VISIT: { source: "DoctorVisit", fields: ["doctorName", "date", "time", "place", "status"] },
  DOCUMENT: { source: "CareDocument", fields: ["title", "category", "privacyLevel"], only: { privacyLevel: "CIRCLE_WIDE", isArchived: false } },
  READING: { source: "VitalReading", fields: ["vitalType", "measurements", "recordedAt", "alertSeverity", "abnormalReasons"], only: { isArchived: false } },
};

/** One message (text, or one file) in a care circle: to everyone, or private between two people. */
const chatMessageSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  chat: { type: String, required: true },
  /** Private chats only: the two people. */
  people: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }], default: undefined },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, default: "", trim: true, maxlength: MAX_CHAT_TEXT },
  /** Where the file is stored never leaves the server: the app asks for a short-lived link. */
  file: {
    type: new mongoose.Schema(
      {
        kind: { type: String, enum: ["PHOTO", "VIDEO", "DOCUMENT", "VOICE"], required: true },
        name: String,
        mimeType: String,
        size: Number,
        durationSeconds: Number,
        s3Key: { type: String, required: true },
        s3Bucket: { type: String, required: true },
        /** A small picture from a video, so nobody has to load the video to see what it is. */
        previewKey: String,
      },
      { _id: false }
    ),
    default: undefined,
  },
  /**
   * A medicine, task, note, doctor visit, document or reading of this care circle. Only which one: its details are read each time, so the
   * card never shows an old dose or time. `text` says the same in words, for older apps and notifications.
   */
  shared: {
    type: new mongoose.Schema(
      {
        source: { type: String, enum: Object.values(SHARED).map((s) => s.source), required: true },
        item: { type: mongoose.Schema.Types.ObjectId, refPath: "shared.source", required: true },
      },
      { _id: false }
    ),
    default: undefined,
  },
  /** The message this one answers, in the same chat. */
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: "ChatMessage" },
  /** Copied from another message with "Forward". The file is shared, not stored again. */
  forwarded: { type: Boolean, default: false },
  /** Pinned on top of this chat, for everybody in it. */
  pinnedAt: Date,
  /** One per person. */
  reactions: [{ _id: false, user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, emoji: { type: String, required: true } }],
  /** Private to each person: nobody is told. */
  starredBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  /** "Delete for me". */
  hiddenFor: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  /** "Delete for everyone": text and file are really gone, only "This message was deleted" is left. */
  deletedAt: Date,
  createdAt: { type: Date, default: Date.now },
});

chatMessageSchema.index({ careCircle: 1, chat: 1, createdAt: -1, _id: -1 });
chatMessageSchema.index({ careCircle: 1, people: 1 });
chatMessageSchema.index({ careCircle: 1, starredBy: 1 });

/** The same name for both people, whoever asks. */
const chatKey = (me, other) => (other === EVERYONE ? EVERYONE : [String(me), String(other)].sort().join("_"));

module.exports = mongoose.model("ChatMessage", chatMessageSchema);
Object.assign(module.exports, { MAX_CHAT_TEXT, EVERYONE, REACTIONS, SHARED, chatKey });
