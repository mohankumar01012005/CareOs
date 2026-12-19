const mongoose = require("mongoose");

/**
 * One record per phone number: the latest login code and how many were sent in the last day.
 * Only a keyed hash of the code is stored.
 */
const phoneCodeSchema = new mongoose.Schema({
  phone: { type: String, required: true, unique: true },
  codeHash: { type: String, default: null },
  codeExpiresAt: { type: Date, default: null },
  // Wrong guesses for the current code
  attempts: { type: Number, default: 0 },
  lastSentAt: { type: Date, default: null },
  sentCount: { type: Number, default: 0 },
  // End of the 24-hour counting window. MongoDB removes the record after this.
  windowEndsAt: { type: Date, required: true, index: { expires: 0 } },
});

module.exports = mongoose.model("PhoneCode", phoneCodeSchema);
