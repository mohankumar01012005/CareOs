const mongoose = require("mongoose");

/** When the phones of the family remind (they do it themselves). Everything is off until somebody sets it. */
const PLAN_TIMES = ["BREAKFAST", "LUNCH", "SNACK", "DINNER", "WALK", "SLEEP"];

const routinePlanSchema = new mongoose.Schema(
  {
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, unique: true },
    // "HH:MM", or null = no reminder
    times: Object.fromEntries(PLAN_TIMES.map((key) => [key, { type: String, default: null }])),
    // Every so many hours during the day; 0 = off
    waterEvery: { type: Number, default: 0 },
    toiletEvery: { type: Number, default: 0 },
    // Glasses in a day; 0 = no number
    waterGoal: { type: Number, default: 0 },
    editVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model("RoutinePlan", routinePlanSchema);
module.exports.PLAN_TIMES = PLAN_TIMES;
