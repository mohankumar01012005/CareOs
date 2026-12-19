const mongoose = require("mongoose");

/**
 * A person's small profile photo (one each). Kept in the database: it is only a few KB, and it needs no link that
 * expires. The address is a long random token that only the person's families are given, and it changes with
 * every new photo, so phones may keep a photo for as long as they like.
 */
const profilePhotoSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    mimeType: { type: String, required: true },
    data: { type: Buffer, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ProfilePhoto", profilePhotoSchema);
