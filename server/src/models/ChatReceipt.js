const mongoose = require("mongoose");

/**
 * When a person got (or saw) a stretch of one chat: everything written after `from`, up to and including `upTo`.
 * ChatRead only knows how far they are now; this keeps the times for "Info" on a message.
 */
const chatReceiptSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  chat: { type: String, required: true },
  /** False: it only reached their phone. */
  seen: { type: Boolean, required: true },
  /** Null: from the beginning. */
  from: { type: Date, default: null },
  upTo: { type: Date, required: true },
  at: { type: Date, required: true },
});

chatReceiptSchema.index({ careCircle: 1, chat: 1, upTo: 1 });
chatReceiptSchema.index({ user: 1 });

module.exports = mongoose.model("ChatReceipt", chatReceiptSchema);
