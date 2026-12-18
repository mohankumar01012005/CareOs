const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const CareCircle = require("../models/CareCircle");
const CareCircleMember = require("../models/CareCircleMember");
const CareCircleInvitation = require("../models/CareCircleInvitation");
const CareRecipient = require("../models/CareRecipient");
const CareDocument = require("../models/CareDocument");
const CareNote = require("../models/CareNote");
const CareTask = require("../models/CareTask");
const ClinicalBaseline = require("../models/ClinicalBaseline");
const DoseLog = require("../models/DoseLog");
const Medication = require("../models/Medication");
const Notification = require("../models/Notification");
const SymptomLog = require("../models/SymptomLog");
const VitalReading = require("../models/VitalReading");
const RefreshToken = require("../models/RefreshToken");
const PushDevice = require("../models/PushDevice");
const PasswordReset = require("../models/PasswordReset");
const { CAREOS_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");
const { deleteFileFromS3, S3_DOCUMENT_BUCKET } = require("../utils/s3.util");

/**
 * Change my name and/or phone.
 * PATCH /api/auth/me  Body: { name?, phone? }  (phone "" or null clears it)
 */
const updateProfile = async (req, res, next) => {
  try {
    const { name, phone } = req.body;
    if (name !== undefined) req.user.name = name.trim();
    if (phone !== undefined) req.user.phone = phone ? String(phone).trim() : null;
    await req.user.save();

    return res.status(200).json({
      success: true,
      message: "Profile updated.",
      data: { user: req.user.toJSON() },
    });
  } catch (error) {
    next(error);
  }
};

/** Everything a care circle owns, removed when its only member deletes their account. */
const CIRCLE_DATA_MODELS = [
  CareCircleInvitation,
  CareNote,
  CareTask,
  ClinicalBaseline,
  DoseLog,
  Medication,
  Notification,
  SymptomLog,
  VitalReading,
];

const deleteCircleWithData = async (circle) => {
  // Files first: once the records are gone nothing points to them any more.
  const documents = await CareDocument.find({ careCircle: circle._id }).select("s3Key s3Bucket").lean();
  for (const document of documents) {
    if (document.s3Key) {
      await deleteFileFromS3({ bucket: document.s3Bucket || S3_DOCUMENT_BUCKET, key: document.s3Key });
    }
  }
  await CareDocument.deleteMany({ careCircle: circle._id });
  await Promise.all(CIRCLE_DATA_MODELS.map((Model) => Model.deleteMany({ careCircle: circle._id })));
  await CareCircleMember.deleteMany({ careCircle: circle._id });
  if (circle.careRecipient) await CareRecipient.deleteOne({ _id: circle.careRecipient });
  await CareCircle.deleteOne({ _id: circle._id });
};

/**
 * Delete my account.
 * DELETE /api/auth/me  Body: { password }
 *
 * - Main caretaker of a family that still has other members: refused (HAND_OVER_FIRST) until they
 *   make someone else main caretaker, so the family keeps its records.
 * - Families where I am the only member: the patient and all records and files are deleted.
 * - Families shared with others: I leave; what I added stays for them, shown as "Deleted user".
 * - My logins, phones, reset codes and alerts are deleted, and my name, email and phone are wiped.
 *   The email is free to register again.
 */
const deleteAccount = async (req, res, next) => {
  try {
    const user = await User.findById(req.userId).select("+passwordHash");
    const passwordOk = await bcrypt.compare(String(req.body.password || ""), user.passwordHash);
    if (!passwordOk) {
      return res.status(400).json({
        success: false,
        message: "The password is not correct.",
        code: "PASSWORD_INCORRECT",
        field: "password",
      });
    }

    const memberships = await CareCircleMember.find({
      user: user._id,
      membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    }).populate({ path: "careCircle", select: "name careRecipient", populate: { path: "careRecipient", select: "fullName" } });

    const soloCircles = [];
    const handOver = [];
    for (const membership of memberships) {
      if (!membership.careCircle) continue;
      if (membership.role !== CAREOS_ROLES.MAIN_CARETAKER) continue;
      const others = await CareCircleMember.countDocuments({
        careCircle: membership.careCircle._id,
        user: { $ne: user._id },
        membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
      });
      if (others > 0) {
        handOver.push({
          id: membership.careCircle._id,
          name: membership.careCircle.name,
          patientName: membership.careCircle.careRecipient?.fullName || null,
        });
      } else {
        soloCircles.push(membership.careCircle);
      }
    }

    if (handOver.length) {
      return res.status(409).json({
        success: false,
        message: "Make someone else the main caretaker first.",
        code: "HAND_OVER_FIRST",
        data: { circles: handOver },
      });
    }

    for (const circle of soloCircles) {
      try {
        await deleteCircleWithData(circle);
      } catch (error) {
        console.error("Account deletion: could not delete a care circle:", error.code || error.name);
        return res.status(503).json({
          success: false,
          message: "Could not delete everything. Please try again.",
          code: "ACCOUNT_DELETE_FAILED",
        });
      }
    }

    // Shared families: leave them (records stay for the family).
    await CareCircleMember.updateMany(
      { user: user._id, membershipStatus: MEMBERSHIP_STATUS.ACTIVE },
      { membershipStatus: MEMBERSHIP_STATUS.INACTIVE }
    );

    await Promise.all([
      RefreshToken.deleteMany({ userId: user._id }),
      PushDevice.deleteMany({ user: user._id }),
      PasswordReset.deleteMany({ userId: user._id }),
      Notification.deleteMany({ user: user._id }),
    ]);

    // Kept as an empty shell so old notes, doses and tasks still have an author ("Deleted user").
    user.name = "Deleted user";
    user.email = `deleted-${user._id}@deleted.invalid`;
    user.phone = null;
    user.profilePhoto = null;
    user.passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
    user.passwordChangedAt = new Date();
    user.accountStatus = "deleted";
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Your account has been deleted.",
      data: { deletedFamilies: soloCircles.length },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { updateProfile, deleteAccount };
