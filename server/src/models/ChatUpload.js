const mongoose = require("mongoose");

/**
 * A file on its way into the chat: the phone sends it straight to the file storage (the server takes only 4.5 MB),
 * then turns it into a message with the same id. What never becomes a message is deleted by jobs/chatUploads.js.
 */
const chatUploadSchema = new mongoose.Schema({
  careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, index: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  kind: { type: String, required: true },
  name: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  durationSeconds: { type: Number, default: null },
  s3Key: { type: String, required: true },
  s3Bucket: { type: String, required: true },
  /** A small picture from a video. */
  previewKey: { type: String, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
});

module.exports = mongoose.model("ChatUpload", chatUploadSchema);
