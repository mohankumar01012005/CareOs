const mongoose = require("mongoose");
const CareNote = require("../models/CareNote");
const { CARETAKER_ROLES } = require("../constants/roles");
const { S3_DOCUMENT_BUCKET, detectMedia, uploadFileToS3, getPresignedDownloadUrl, deleteFileFromS3 } = require("../utils/s3.util");

/** Photos and voice messages on a note. */

const MAX_FILES = 6;
/** Long enough to listen to a message again, short enough that a leaked link is useless soon. */
const LINK_SECONDS = 900;

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });
const findNote = (req) => CareNote.findOne({ _id: req.params.noteId, careCircle: req.params.circleId, isArchived: false });
const mayChange = (req, note) =>
  note.author.toString() === req.userId.toString() || CARETAKER_ROLES.includes(req.circleMembership.role);

const answer = async (res, status, note) => {
  await note.populate("author", "name email profilePhoto");
  await note.populate("editedBy", "name");
  await note.populate("acknowledgedBy.user", "name email");
  return res.status(status).json({ success: true, data: { note } });
};

const addNoteFile = async (req, res, next) => {
  try {
    const note = await findNote(req);
    if (!note) return refuse(res, 404, "NOTE_NOT_FOUND", "Care note not found in this Care Circle.");
    if (!mayChange(req, note)) return refuse(res, 403, "FORBIDDEN", "Only the author or circle caretakers can add to this note.");
    if (!req.file) return refuse(res, 400, "FILE_REQUIRED", "No file was uploaded. Please attach a file.");

    const media = detectMedia(req.file.buffer);
    if (!media) return refuse(res, 400, "UNSUPPORTED_FILE_TYPE", "Only photos (JPEG, PNG) and voice messages (M4A) can be added.");

    // The phone sends the same id again when an answer was lost: do not save the file twice.
    const fileId = new mongoose.Types.ObjectId(req.body.id || undefined);
    if (note.files.id(fileId)) return answer(res, 200, note);
    if (note.files.length >= MAX_FILES) return refuse(res, 409, "TOO_MANY_FILES", `A note can have up to ${MAX_FILES} photos and voice messages.`);

    const key = `circles/${note.careCircle}/notes/${note._id}/${fileId}${media.extension}`;
    await uploadFileToS3({ key, buffer: req.file.buffer, contentType: media.mimeType });

    const saved = await CareNote.findOneAndUpdate(
      { _id: note._id, "files._id": { $ne: fileId }, [`files.${MAX_FILES - 1}`]: { $exists: false } },
      {
        $push: {
          files: {
            _id: fileId,
            kind: media.kind,
            s3Key: key,
            s3Bucket: S3_DOCUMENT_BUCKET,
            mimeType: media.mimeType,
            sizeBytes: req.file.buffer.length,
            durationSeconds: media.kind === "VOICE" ? (req.body.durationSeconds ?? null) : null,
            uploadedBy: req.userId,
          },
        },
      },
      { returnDocument: "after" }
    );
    if (saved) return answer(res, 201, saved);

    // Meanwhile the same file arrived twice, the note became full, or it was deleted.
    const current = await findNote(req);
    if (current?.files.id(fileId)) return answer(res, 200, current);
    await deleteFileFromS3({ key });
    return current
      ? refuse(res, 409, "TOO_MANY_FILES", `A note can have up to ${MAX_FILES} photos and voice messages.`)
      : refuse(res, 404, "NOTE_NOT_FOUND", "Care note not found in this Care Circle.");
  } catch (error) {
    return next(error);
  }
};

const getNoteFileLink = async (req, res, next) => {
  try {
    const file = (await findNote(req))?.files.id(req.params.fileId);
    if (!file) return refuse(res, 404, "FILE_NOT_FOUND", "This photo or voice message was deleted.");
    const link = await getPresignedDownloadUrl({
      bucket: file.s3Bucket,
      key: file.s3Key,
      contentType: file.mimeType,
      expiresInSeconds: LINK_SECONDS,
      isInline: true,
    });
    return res.json({ success: true, data: { url: link.downloadUrl, expiresAt: link.expiresAt } });
  } catch (error) {
    return next(error);
  }
};

const deleteNoteFile = async (req, res, next) => {
  try {
    const note = await findNote(req);
    const file = note?.files.id(req.params.fileId);
    if (!file) return refuse(res, 404, "FILE_NOT_FOUND", "This photo or voice message was deleted.");
    if (!mayChange(req, note)) return refuse(res, 403, "FORBIDDEN", "Only the author or circle caretakers can change this note.");

    await deleteFileFromS3({ bucket: file.s3Bucket, key: file.s3Key });
    const saved = await CareNote.findOneAndUpdate(
      { _id: note._id },
      { $pull: { files: { _id: file._id } }, $set: { editedAt: new Date(), editedBy: req.userId } },
      { returnDocument: "after" }
    );
    if (!saved) return refuse(res, 404, "NOTE_NOT_FOUND", "Care note not found in this Care Circle.");
    return answer(res, 200, saved);
  } catch (error) {
    return next(error);
  }
};

module.exports = { addNoteFile, getNoteFileLink, deleteNoteFile };
