const mongoose = require("mongoose");

const NOTIFICATION_TYPES = ["TASK_ASSIGNED", "NOTE_URGENT", "VITAL_ABNORMAL", "MEMBER_JOINED", "DOSE_MISSED", "STOCK_LOW", "VISIT_SOON", "SOS", "SOS_OVER", "VISIT_REQUEST", "VISIT_REPLY", "MEDICINE_CHANGED", "EXPENSE_ADDED", "WITH_PATIENT_ASK", "WITH_PATIENT_ANSWER", "CHECK_IN", "CHECK_IN_MISSED", "CHECK_IN_REMINDER", "CALL_MISSED"];
const KEEP_DAYS = 30;

/**
 * One entry in one person's notification list. The apps build the text from `type` and `data`,
 * so it always shows in the reader's language.
 */
const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    // Names are copied, so old entries still read correctly after someone leaves.
    data: {
      actorName: { type: String, default: null },
      patientName: { type: String, default: null },
      taskId: { type: String, default: null },
      taskTitle: { type: String, default: null },
      noteId: { type: String, default: null },
      sosId: { type: String, default: null },
      vitalType: { type: String, default: null },
      severity: { type: String, default: null },
      role: { type: String, default: null },
      medicines: { type: String, default: null },
      medicineId: { type: String, default: null },
      change: { type: String, enum: ["ADDED", "CHANGED", "STOPPED", null], default: null }, // MEDICINE_CHANGED
      // EXPENSE_ADDED: with `receiverName` it is money given back
      expenseId: { type: String, default: null },
      amount: { type: Number, default: null }, // paise
      category: { type: String, default: null },
      payerName: { type: String, default: null },
      receiverName: { type: String, default: null },
      personId: { type: String, default: null }, // WITH_PATIENT_ASK: who asks
      mode: { type: String, enum: ["ALWAYS", "TODAY", "OFF", null], default: null }, // WITH_PATIENT_ANSWER
      feeling: { type: String, default: null }, // CHECK_IN: what the patient tapped
      time: { type: String, default: null }, // "HH:MM"
      // CALL_MISSED
      callId: { type: String, default: null },
      video: { type: Boolean, default: null },
      everyone: { type: Boolean, default: null },
      visitId: { type: String, default: null },
      date: { type: String, default: null }, // "YYYY-MM-DD"
      when: { type: String, enum: ["TODAY", "TOMORROW", null], default: null },
      // VISIT_REQUEST: null = asked (or asked again after a change), CANCELLED = the family cancelled.
      // VISIT_REPLY: ACCEPTED, RESCHEDULED or CANCELLED by the doctor.
      answer: { type: String, enum: ["ACCEPTED", "RESCHEDULED", "CANCELLED", null], default: null },
    },
    // Set by scheduled jobs, so running twice never tells the same person twice.
    dedupeKey: { type: String },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, index: { expires: KEEP_DAYS * 24 * 60 * 60 } },
  },
  {
    toJSON: {
      transform(doc, ret) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        delete ret.user;
        delete ret.dedupeKey;
        return ret;
      },
    },
  }
);

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index(
  { dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } }
);

module.exports = mongoose.model("Notification", notificationSchema);
