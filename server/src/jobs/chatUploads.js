const ChatUpload = require("../models/ChatUpload");
const { deleteFileFromS3 } = require("../utils/s3.util");

/** A phone without internet can come back later: it then simply uploads again. */
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

/** Deletes files that were sent to the storage but never became a chat message. */
const cleanChatUploads = async (now = Date.now()) => {
  const old = await ChatUpload.find({ createdAt: { $lt: new Date(now - KEEP_MS) } }).limit(200).lean();
  for (const upload of old) {
    await deleteFileFromS3({ bucket: upload.s3Bucket, key: upload.s3Key });
    await ChatUpload.deleteOne({ _id: upload._id });
  }
  return old.length;
};

module.exports = { cleanChatUploads };
