const mongoose = require("mongoose");

/**
 * Small photo of a medicine's strip or bottle (one each), so people who cannot read the name know which one to give.
 * Kept like ProfilePhoto: in the database, at a long random address that changes with every new photo.
 */
const medicinePhotoSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    medication: { type: mongoose.Schema.Types.ObjectId, ref: "Medication", required: true, unique: true },
    careCircle: { type: mongoose.Schema.Types.ObjectId, ref: "CareCircle", required: true, index: true },
    mimeType: { type: String, required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("MedicinePhoto", medicinePhotoSchema);
