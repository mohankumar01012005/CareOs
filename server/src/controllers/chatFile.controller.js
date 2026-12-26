const path = require("path");
const ChatMessage = require("../models/ChatMessage");
const ChatUpload = require("../models/ChatUpload");
const { deleteChatFile } = require("../jobs/chatUploads");
const { S3_DOCUMENT_BUCKET, getUploadUrl, uploadFileToS3, getPresignedDownloadUrl, readUploadedFile, checkMagicBytes } = require("../utils/s3.util");

/** Photos, videos, documents and voice messages in the chat. */

const MB = 1024 * 1024;
/** Long enough to watch a video, short enough that a leaked link is useless soon. */
const LINK_SECONDS = 900;

/** What each kind may be, by the end of the file's name. The app has the same limits (features/chat/files.ts). */
const KINDS = {
  PHOTO: { max: 10 * MB, types: { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" } },
  VOICE: { max: 10 * MB, types: { ".m4a": "audio/mp4" } },
  VIDEO: { max: 50 * MB, types: { ".mp4": "video/mp4", ".m4v": "video/mp4", ".3gp": "video/3gpp", ".mov": "video/quicktime", ".webm": "video/webm" } },
  DOCUMENT: {
    max: 20 * MB,
    types: {
      ".pdf": "application/pdf",
      ".doc": "application/msword",
      ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ".xls": "application/vnd.ms-excel",
      ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ".txt": "text/plain",
    },
  },
};
/** The phone's browser can show these; the others are downloaded. */
const SHOWN_IN_BROWSER = ["PHOTO", "VOICE", "VIDEO"];

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });

/** Trusts the content, not the name. */
const looksRight = ({ kind, name }, start) => {
  const extension = path.extname(name).toLowerCase();
  if (kind === "PHOTO" || kind === "DOCUMENT") return checkMagicBytes(start, extension);
  if (extension === ".webm") return start.length > 4 && start.readUInt32BE(0) === 0x1a45dfa3;
  // MP4 family: size (4 bytes), "ftyp", then the brand. HEIC photos have the same start.
  return start.toString("latin1", 4, 8) === "ftyp" && !/^(hei|hev|mif|msf|avi)/.test(start.toString("latin1", 8, 12));
};

/** The small picture of a video comes with the request; null when there is none or it is not a JPEG. */
const savePreview = async ({ kind, preview }, key) => {
  const buffer = kind === "VIDEO" && preview ? Buffer.from(preview, "base64") : null;
  if (!buffer || !checkMagicBytes(buffer, ".jpg")) return null;
  await uploadFileToS3({ key, buffer, contentType: "image/jpeg" });
  return key;
};

/** POST /chat/:with/files  Body: { id, kind, name, size, durationSeconds?, preview? (base64 JPEG of a video) } → where to send the file; null when it is already there. */
const startUpload = async (req, res, next) => {
  try {
    res.locals.nothingNew = true; // others see it when it is a message
    const { id, kind, size, durationSeconds } = req.body;
    const name = path.basename(req.body.name).slice(-120);
    const extension = path.extname(name).toLowerCase();
    const mimeType = KINDS[kind].types[extension];
    if (!mimeType) return refuse(res, 400, "UNSUPPORTED_FILE_TYPE", "This kind of file cannot be sent.");
    if (size > KINDS[kind].max) return refuse(res, 413, "FILE_TOO_LARGE", `This file is larger than ${KINDS[kind].max / MB} MB.`);

    const mine = { _id: id, careCircle: req.careCircle._id, sender: req.userId };
    if (await ChatMessage.exists(mine)) return res.json({ success: true, data: { uploadUrl: null, headers: {} } });

    const upload = {
      kind,
      name,
      mimeType,
      size,
      durationSeconds: durationSeconds ?? null,
      s3Key: `circles/${req.careCircle._id}/chat/${id}${extension}`,
      s3Bucket: S3_DOCUMENT_BUCKET,
      createdAt: new Date(),
    };
    // Somebody else's id: this tries to create a second record with it, which the database refuses (409).
    const before = await ChatUpload.findOneAndUpdate(mine, { $set: upload }, { upsert: true, returnDocument: "before" }).lean();
    const previewKey = await savePreview(req.body, `circles/${req.careCircle._id}/chat/${id}-preview.jpg`);
    if (previewKey) await ChatUpload.updateOne(mine, { $set: { previewKey } });
    // The answer to an earlier try was lost: do not make the phone send the whole file again.
    if (before?.s3Key === upload.s3Key && before.size === size && (await readUploadedFile({ key: upload.s3Key }))?.size === size)
      return res.json({ success: true, data: { uploadUrl: null, headers: {} } });

    const { url, headers } = await getUploadUrl({ key: upload.s3Key, contentType: mimeType, size });
    return res.status(201).json({ success: true, data: { uploadUrl: url, headers } });
  } catch (error) {
    return next(error);
  }
};

/** The uploaded file as the `file` of a message. Throws when it is not there or is not what it says. */
const takeUpload = async (req) => {
  const mine = { _id: req.body.id, careCircle: req.careCircle._id, sender: req.userId };
  const upload = await ChatUpload.findOne(mine).lean();
  const stored = upload && (await readUploadedFile({ bucket: upload.s3Bucket, key: upload.s3Key }));
  if (!stored) throw Object.assign(new Error("The file has not arrived yet. Please send it again."), { statusCode: 409, code: "FILE_NOT_UPLOADED" });
  if (stored.size !== upload.size || !looksRight(upload, stored.start)) {
    await deleteChatFile(upload);
    await ChatUpload.deleteOne(mine);
    throw Object.assign(new Error("This file is damaged or is not what its name says."), { statusCode: 400, code: "CORRUPTED_OR_DISGUISED_FILE" });
  }
  const { kind, name, mimeType, size, durationSeconds, s3Key, s3Bucket, previewKey } = upload;
  return { kind, name, mimeType, size, durationSeconds, s3Key, s3Bucket, previewKey: previewKey ?? undefined };
};

/** GET /chat/:with/files/:messageId: a short-lived link; with ?preview=1 to the small picture of a video. `readable` is the filter of messages this person may see. */
const getFileLink = (readable) => async (req, res, next) => {
  try {
    const message = await ChatMessage.findOne({ $and: [readable(req, req.params.with), { _id: req.params.messageId }] }).lean();
    if (!message?.file) return refuse(res, 404, "FILE_NOT_FOUND", "This file is not there any more.");
    const { kind, name, mimeType, s3Key, s3Bucket, previewKey } = message.file;
    const preview = !!req.query.preview;
    if (preview && !previewKey) return refuse(res, 404, "FILE_NOT_FOUND", "This video has no picture.");
    const link = await getPresignedDownloadUrl({
      bucket: s3Bucket,
      key: preview ? previewKey : s3Key,
      contentType: preview ? "image/jpeg" : mimeType,
      originalFileName: preview ? "preview.jpg" : name,
      expiresInSeconds: LINK_SECONDS,
      isInline: SHOWN_IN_BROWSER.includes(kind) || mimeType === "application/pdf",
    });
    return res.json({ success: true, data: { url: link.downloadUrl, expiresAt: link.expiresAt } });
  } catch (error) {
    return next(error);
  }
};

module.exports = { KINDS, startUpload, takeUpload, getFileLink };
