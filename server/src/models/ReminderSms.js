const mongoose = require("mongoose");

/** One record per reminder text sent, so nobody gets the same one twice and costs stay limited. */
const reminderSmsSchema = new mongoose.Schema({
  // dose|<circle>|<date>|<time>|<user>
  key: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  sentAt: { type: Date, default: Date.now, index: { expires: 2 * 24 * 60 * 60 } },
});

module.exports = mongoose.model("ReminderSms", reminderSmsSchema);
