const mongoose = require("mongoose");

/** What the patient can tell the whole family with one tap. */
const FEELINGS = ["OK", "UNWELL", "CALL_ME", "COME", "NEED_THINGS"];
const KEEP_DAYS = 30;

const checkInSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  feeling: { type: String, enum: FEELINGS, required: true },
  at: { type: Date, required: true },
  // Day in India: the patient's morning, also for children in another country
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  createdAt: { type: Date, default: Date.now, index: { expires: KEEP_DAYS * 24 * 60 * 60 } },
});

checkInSchema.index({ careCircle: 1, date: 1 });

module.exports = mongoose.model("CheckIn", checkInSchema);
module.exports.FEELINGS = FEELINGS;
