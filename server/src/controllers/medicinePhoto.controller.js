const crypto = require("crypto");
const Medication = require("../models/Medication");
const MedicinePhoto = require("../models/MedicinePhoto");
const { detectMedia } = require("../utils/s3.util");

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });
const filterOf = (req) => ({ _id: req.params.medicationId, careCircle: req.params.circleId });
const notFound = (res) => refuse(res, 404, "MEDICATION_NOT_FOUND", "Medication not found in this Care Circle.");

/** Only the photo changes, so it cannot undo a dose or an edit that is saved at the same moment. */
const setPhoto = async (req, res, photo) => {
  const medication = await Medication.findOneAndUpdate(filterOf(req), { $set: { photo } }, { returnDocument: "after" });
  return medication ? res.json({ success: true, data: { medication } }) : notFound(res);
};

/** POST /api/care-circles/:circleId/medications/:medicationId/photo  (multipart: file) */
const saveMedicinePhoto = async (req, res, next) => {
  try {
    if (!req.file) return refuse(res, 400, "FILE_REQUIRED", "No photo was uploaded.");
    const media = detectMedia(req.file.buffer);
    if (media?.kind !== "PHOTO") return refuse(res, 400, "UNSUPPORTED_FILE_TYPE", "Only JPEG and PNG photos can be used.");
    if (!(await Medication.exists(filterOf(req)))) return notFound(res);

    const token = crypto.randomBytes(24).toString("hex");
    await MedicinePhoto.findOneAndUpdate(
      { medication: req.params.medicationId },
      { token, careCircle: req.params.circleId, mimeType: media.mimeType, data: req.file.buffer },
      { upsert: true }
    );
    return await setPhoto(req, res, `/api/photos/${token}`);
  } catch (error) {
    return next(error);
  }
};

/** DELETE /api/care-circles/:circleId/medications/:medicationId/photo */
const removeMedicinePhoto = async (req, res, next) => {
  try {
    await MedicinePhoto.deleteOne({ medication: req.params.medicationId, careCircle: req.params.circleId });
    return await setPhoto(req, res, null);
  } catch (error) {
    return next(error);
  }
};

module.exports = { saveMedicinePhoto, removeMedicinePhoto };
