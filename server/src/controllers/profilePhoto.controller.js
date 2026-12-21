const crypto = require("crypto");
const ProfilePhoto = require("../models/ProfilePhoto");
const MedicinePhoto = require("../models/MedicinePhoto");
const PatientPhoto = require("../models/PatientPhoto");
const CareCircleMember = require("../models/CareCircleMember");
const { MEMBERSHIP_STATUS } = require("../constants/roles");
const { bumpChange } = require("../utils/changes.util");
const { detectMedia } = require("../utils/s3.util");

/** The app and the website shrink photos to about 320 px first, which is far below this. */
const MAX_PHOTO_BYTES = 300 * 1024;

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });

/** Saves the new address on the person and lets open apps of all their families know. */
const setPhoto = async (req, res, address) => {
  req.user.profilePhoto = address;
  await req.user.save();
  const circles = await CareCircleMember.distinct("careCircle", { user: req.userId, membershipStatus: MEMBERSHIP_STATUS.ACTIVE });
  await Promise.all(circles.map((id) => bumpChange(id, "circle")));
  return res.json({ success: true, data: { user: req.user.toJSON() } });
};

/** POST /api/auth/me/photo  (multipart: file) */
const savePhoto = async (req, res, next) => {
  try {
    if (!req.file) return refuse(res, 400, "FILE_REQUIRED", "No photo was uploaded.");
    const media = detectMedia(req.file.buffer);
    if (media?.kind !== "PHOTO") return refuse(res, 400, "UNSUPPORTED_FILE_TYPE", "Only JPEG and PNG photos can be used.");
    const token = crypto.randomBytes(24).toString("hex");
    await ProfilePhoto.findOneAndUpdate(
      { user: req.userId },
      { token, mimeType: media.mimeType, data: req.file.buffer },
      { upsert: true }
    );
    return await setPhoto(req, res, `/api/photos/${token}`);
  } catch (error) {
    return next(error);
  }
};

/** DELETE /api/auth/me/photo */
const removePhoto = async (req, res, next) => {
  try {
    await ProfilePhoto.deleteOne({ user: req.userId });
    return await setPhoto(req, res, null);
  } catch (error) {
    return next(error);
  }
};

/** GET /api/photos/:token (people, patients and medicines) — no login needed, because image tags cannot send one; the token is the secret. */
const getPhoto = async (req, res, next) => {
  try {
    const { token } = req.params;
    const photo = /^[0-9a-f]{48}$/.test(token) ? (await ProfilePhoto.findOne({ token })) ||
          (await PatientPhoto.findOne({ token })) ||
          (await MedicinePhoto.findOne({ token })) : null;
    if (!photo) return refuse(res, 404, "PHOTO_NOT_FOUND", "This photo was changed or removed.");
    return res
      .set({
        "Content-Type": photo.mimeType,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      })
      .send(photo.data);
  } catch (error) {
    return next(error);
  }
};

module.exports = { MAX_PHOTO_BYTES, savePhoto, removePhoto, getPhoto };
