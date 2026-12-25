const mongoose = require("mongoose");

const FORGET_AFTER_DAYS = 60;

/** Languages of the app. Each one needs its texts in notify.util.js and its months in clock.util.js. */
const LANGUAGES = ["en", "hi", "te", "ta", "kn"];

/** A phone that receives push notifications. One phone belongs to whoever logged in on it last. */
const pushDeviceSchema = new mongoose.Schema({
  token: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  language: { type: String, enum: LANGUAGES, default: "en" },
  // Refreshed each time the app opens. Phones not seen for a long time are forgotten.
  lastSeenAt: { type: Date, default: Date.now, index: { expires: FORGET_AFTER_DAYS * 24 * 60 * 60 } },
});

module.exports = mongoose.model("PushDevice", pushDeviceSchema);
module.exports.LANGUAGES = LANGUAGES;
