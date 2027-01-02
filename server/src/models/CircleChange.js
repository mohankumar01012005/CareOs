const mongoose = require("mongoose");

/** One small record per family: how many times each section changed. Open apps compare the numbers. */
const CIRCLE_SECTIONS = ["circle", "tasks", "medications", "notes", "documents", "health", "sos", "visits", "chat", "expenses", "routine", "checkin", "calls"];

const circleChangeSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, unique: true },
  ...Object.fromEntries(CIRCLE_SECTIONS.map((section) => [section, { type: Number, default: 0 }])),
});

module.exports = mongoose.model("CircleChange", circleChangeSchema);
module.exports.CIRCLE_SECTIONS = CIRCLE_SECTIONS;
