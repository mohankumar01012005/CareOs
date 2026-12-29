const mongoose = require("mongoose");

/**
 * A task that repeats, e.g. "Bath" every day or "Physiotherapy" on Mon, Wed and Fri.
 * It is only the pattern: the days themselves are normal CareTasks, made a week ahead (see taskRepeat.util).
 */
const taskRepeatSchema = new mongoose.Schema(
  {
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
    careRecipient: { type: mongoose.Schema.Types.ObjectId, ref: "CareRecipient", required: true },
    /** Weekdays, 0 = Sunday. All seven = every day. */
    days: { type: [Number], required: true },
    /** False after "stop repeating" or "delete all coming days". */
    active: { type: Boolean, default: true },
    /** The last day (YYYY-MM-DD) for which tasks were made. Days up to here are not made again, so a deleted day stays deleted. */
    madeUntil: { type: String, required: true },
    // What each new task gets.
    title: { type: String, required: true },
    description: { type: String, default: null },
    category: String,
    priority: String,
    timeSlot: String,
    exactTime: { type: String, default: null },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    location: { type: String, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

taskRepeatSchema.index({ careCircle: 1, active: 1, madeUntil: 1 });

module.exports = mongoose.model("TaskRepeat", taskRepeatSchema);
