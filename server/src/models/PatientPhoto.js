const mongoose = require("mongoose");

/**
 * The patient's small profile photo (one per family), set by the main caretaker or the patient.
 * Kept like ProfilePhoto: in the database, at a long random address that changes with every new photo.
 */
const patientPhotoSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, unique: true },
    mimeType: { type: String, required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("PatientPhoto", patientPhotoSchema);
