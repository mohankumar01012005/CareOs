const mongoose = require("mongoose");

/**
 * One record per user: the latest "forgot password" code and how many were sent in the last day.
 * Only a keyed hash of the code is stored.
 */
const passwordResetSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    unique: true,
  },
  codeHash: { type: String, default: null },
  codeExpiresAt: { type: Date, default: null },
  // Wrong guesses for the current code
  attempts: { type: Number, default: 0 },
  lastSentAt: { type: Date, default: null },
  sentCount: { type: Number, default: 0 },
  // End of the 24-hour counting window. MongoDB removes the record after this.
  windowEndsAt: { type: Date, required: true, index: { expires: 0 } },
});

module.exports = mongoose.model("PasswordReset", passwordResetSchema);
