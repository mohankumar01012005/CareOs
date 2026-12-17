const mongoose = require("mongoose");

const NOTIFICATION_TYPES = ["TASK_ASSIGNED", "NOTE_URGENT", "VITAL_ABNORMAL", "MEMBER_JOINED"];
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
      vitalType: { type: String, default: null },
      severity: { type: String, default: null },
      role: { type: String, default: null },
    },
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
        return ret;
      },
    },
  }
);

notificationSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);
