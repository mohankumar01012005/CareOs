const mongoose = require("mongoose");

/** Things to carry that the apps show in the reader's language; anything else is saved as `text`. */
const CARRY_KEYS = ["PRESCRIPTIONS", "REPORTS", "MEDICINES", "READINGS", "ID_CARD", "INSURANCE", "MONEY"];
const VISIT_STATUSES = ["PLANNED", "DONE", "CANCELLED"];
/** The linked doctor's answer to a visit request. */
const REQUEST_STATUSES = ["PENDING", "ACCEPTED", "RESCHEDULED", "CANCELLED"];
/** What the doctor can do with a request. */
const VISIT_ANSWERS = ["ACCEPT", "RESCHEDULE", "CANCEL"];

const questionSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true, maxlength: 300 },
  done: { type: Boolean, default: false },
  addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
});
const carrySchema = new mongoose.Schema({
  key: { type: String, enum: [...CARRY_KEYS, null], default: null },
  text: { type: String, trim: true, maxlength: 100, default: null },
  done: { type: Boolean, default: false },
});

/** One visit to a doctor or hospital: when and where, what to carry, what to ask, and what the doctor said. */
const doctorVisitSchema = new mongoose.Schema(
  {
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
    doctorName: { type: String, required: true, trim: true, maxlength: 100 },
    // A doctor of this family who uses CareOS: they are asked to accept, reschedule or cancel. null = not in the app.
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    request: {
      status: { type: String, enum: [...REQUEST_STATUSES, null], default: null },
      // The doctor's reason when they move or cancel the visit
      note: { type: String, trim: true, maxlength: 500, default: null },
      answeredAt: { type: Date, default: null },
      // The day and time before the doctor moved it
      fromDate: { type: String, default: null },
      fromTime: { type: String, default: null },
    },
    place: { type: String, trim: true, maxlength: 150, default: null },
    phone: { type: String, trim: true, maxlength: 20, default: null },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    time: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, default: null },
    reason: { type: String, trim: true, maxlength: 300, default: null },
    // Who goes along; null = not decided
    companion: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    carry: { type: [carrySchema], default: [] },
    questions: { type: [questionSchema], default: [] },
    status: { type: String, enum: VISIT_STATUSES, default: "PLANNED" },
    doctorSaid: { type: String, trim: true, maxlength: 2000, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // +1 for each edit, so two people cannot overwrite each other (see claimEdit)
    editVersion: { type: Number, default: 0 },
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

doctorVisitSchema.index({ careCircle: 1, date: -1 });
doctorVisitSchema.index({ status: 1, date: 1 }); // for the reminder job
doctorVisitSchema.index({ doctor: 1, "request.status": 1 });

module.exports = mongoose.model("DoctorVisit", doctorVisitSchema);
Object.assign(module.exports, { CARRY_KEYS, VISIT_STATUSES, REQUEST_STATUSES, VISIT_ANSWERS });
