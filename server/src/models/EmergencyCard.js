const mongoose = require("mongoose");

/**
 * The patient's emergency QR card (one per family). The code on the card is a link with this random token;
 * whoever has it sees the emergency page without logging in. A new token makes every older card useless.
 */
const emergencyCardSchema = new mongoose.Schema(
  {
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, unique: true },
    token: { type: String, required: true, unique: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    lastOpenedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("EmergencyCard", emergencyCardSchema);
