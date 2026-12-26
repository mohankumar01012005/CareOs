const mongoose = require("mongoose");

/** Up to where one person has read one chat. Everything newer from others counts as unread. */
const chatReadSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  chat: { type: String, required: true },
  readAt: { type: Date, required: true },
});

chatReadSchema.index({ careCircle: 1, user: 1, chat: 1 }, { unique: true });

module.exports = mongoose.model("ChatRead", chatReadSchema);
