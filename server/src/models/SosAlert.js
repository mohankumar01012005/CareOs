const mongoose = require("mongoose");

/** Locations are private: the whole alert is deleted after this. */
const KEEP_DAYS = 30;

/** Somebody asked the family for help. Open until a person marks it as over. */
const sosAlertSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, index: true },
  sentBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  location: {
    type: new mongoose.Schema(
      { latitude: Number, longitude: Number, accuracy: Number, at: Date },
      { _id: false }
    ),
    default: null,
  },
  /** People who said "I am coming". */
  helpers: [
    new mongoose.Schema(
      { user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, at: { type: Date, default: Date.now } },
      { _id: false }
    ),
  ],
  lastPushAt: { type: Date, default: Date.now },
  resolvedAt: { type: Date, default: null },
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  createdAt: { type: Date, default: Date.now, index: { expires: KEEP_DAYS * 24 * 60 * 60 } },
});

// One open alert per person, so tapping many times does not make many alerts.
sosAlertSchema.index({ careCircle: 1, sentBy: 1 }, { unique: true, partialFilterExpression: { resolvedAt: null } });

sosAlertSchema.set("toJSON", {
  transform(doc, ret) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    delete ret.lastPushAt;
    return ret;
  },
});

module.exports = mongoose.model("SosAlert", sosAlertSchema);
