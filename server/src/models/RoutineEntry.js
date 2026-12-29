const mongoose = require("mongoose");

/** What can be marked with one tap. `what` says which one, `how` is an optional detail. */
const ROUTINE = {
  MEAL: { what: ["BREAKFAST", "LUNCH", "SNACK", "DINNER"], how: ["ALL", "HALF", "LITTLE"] },
  WATER: { what: [], how: [] },
  SLEEP: { what: ["START", "END"], how: ["WELL", "BADLY"] },
  TOILET: { what: [], how: ["URINE", "NORMAL", "LOOSE", "HARD"] },
  WALK: { what: [], how: ["M10", "M20", "M30", "M60"] },
};
/** Eaten once a day: a second mark of the same day is the same meal. */
const ONCE_A_DAY = ["BREAKFAST", "LUNCH", "DINNER"];

const routineEntrySchema = new mongoose.Schema(
  {
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
    kind: { type: String, enum: Object.keys(ROUTINE), required: true },
    what: { type: String, default: null },
    how: { type: String, default: null },
    at: { type: Date, required: true },
    // Day on the phone that marked it: the server does not know the family's time zone
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

routineEntrySchema.index({ careCircle: 1, date: 1 });

module.exports = mongoose.model("RoutineEntry", routineEntrySchema);
Object.assign(module.exports, { ROUTINE, ONCE_A_DAY });
