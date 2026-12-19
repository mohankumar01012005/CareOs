const mongoose = require("mongoose");

/** One record per weekly email sent, so nobody gets the same week twice and the mail account's limit is kept. */
const weeklyEmailSchema = new mongoose.Schema({
  // <Sunday's date>|<user>
  key: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  sentAt: { type: Date, default: Date.now, index: { expires: 30 * 24 * 60 * 60 } },
});

module.exports = mongoose.model("WeeklyEmail", weeklyEmailSchema);
