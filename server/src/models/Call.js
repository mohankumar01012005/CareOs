const mongoose = require("mongoose");

const KEEP_DAYS = 30;
/** RINGING until they answer. BUSY: was in another call. MISSED: did not answer. LEFT: was in the call. */
const PERSON_STATES = ["RINGING", "JOINED", "DECLINED", "MISSED", "BUSY", "LEFT"];

/** One audio or video call, with one person or with everyone in the family group. Sound and picture never come here. */
const callSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true },
  startedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  video: { type: Boolean, default: false },
  everyone: { type: Boolean, default: false },
  /** Who is in this call. Two open calls between the same people cannot exist. */
  key: { type: String, required: true },
  people: [
    new mongoose.Schema(
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        state: { type: String, enum: PERSON_STATES, required: true },
        /** Their phone said that it rings. */
        rangAt: Date,
        /** Their app says "still here" while in the call. */
        lastSeenAt: Date,
      },
      { _id: false }
    ),
  ],
  ringUntil: { type: Date, required: true },
  answeredAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: { expires: KEEP_DAYS * 24 * 60 * 60 } },
});

callSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { endedAt: null } });
callSchema.index({ careCircle: 1, "people.user": 1, createdAt: -1 });

module.exports = mongoose.model("Call", callSchema);
