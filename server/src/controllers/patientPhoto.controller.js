const crypto = require("crypto");
const CareRecipient = require("../models/CareRecipient");
const PatientPhoto = require("../models/PatientPhoto");
const { detectMedia } = require("../utils/s3.util");

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });

/** Only the photo changes, so it cannot undo an edit of the patient's details saved at the same moment. */
const setPhoto = async (req, res, profilePhoto) => {
  const careRecipient = await CareRecipient.findOneAndUpdate(
    { _id: req.careCircle.careRecipient },
    { $set: { profilePhoto } },
    { returnDocument: "after" }
  );
  if (!careRecipient) return refuse(res, 404, "CARE_RECIPIENT_NOT_FOUND", "Patient not found in this Care Circle.");
  return res.json({ success: true, data: { careRecipient } });
};

/** POST /api/care-circles/:circleId/patient-photo  (multipart: file) */
const savePatientPhoto = async (req, res, next) => {
  try {
    if (!req.file) return refuse(res, 400, "FILE_REQUIRED", "No photo was uploaded.");
    const media = detectMedia(req.file.buffer);
    if (media?.kind !== "PHOTO") return refuse(res, 400, "UNSUPPORTED_FILE_TYPE", "Only JPEG and PNG photos can be used.");
    const token = crypto.randomBytes(24).toString("hex");
    await PatientPhoto.findOneAndUpdate(
      { careCircle: req.careCircle._id },
      { token, mimeType: media.mimeType, data: req.file.buffer },
      { upsert: true }
    );
    return await setPhoto(req, res, `/api/photos/${token}`);
  } catch (error) {
    return next(error);
  }
};

/** DELETE /api/care-circles/:circleId/patient-photo */
const removePatientPhoto = async (req, res, next) => {
  try {
    await PatientPhoto.deleteOne({ careCircle: req.careCircle._id });
    return await setPhoto(req, res, null);
  } catch (error) {
    return next(error);
  }
};

module.exports = { savePatientPhoto, removePatientPhoto };
