const mongoose = require("mongoose");

/**
 * Until when the family wants to hear from the patient each morning. Made by the patient's first "I am OK today",
 * so a family that does not use it never gets a false alert.
 */
const checkInPlanSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, unique: true },
  on: { type: Boolean, default: false, index: true },
  time: { type: String, default: "10:00" }, // "HH:MM" in India
  // Turned on, or moved, at this moment: a time that had passed by then is not missed.
  since: { type: Date, default: Date.now },
  editVersion: { type: Number, default: 0 },
});

module.exports = mongoose.model("CheckInPlan", checkInPlanSchema);
