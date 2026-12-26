const mongoose = require("mongoose");

/** Up to where one person has got and read one chat. Everything from others after `readAt` counts as unread. */
const chatReadSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  chat: { type: String, required: true },
  /** Their app has loaded everything up to here (two ticks for the writer). */
  deliveredAt: Date,
  /** They have had it on the screen (coloured ticks). */
  readAt: Date,
});

chatReadSchema.index({ careCircle: 1, user: 1, chat: 1 }, { unique: true });

module.exports = mongoose.model("ChatRead", chatReadSchema);
