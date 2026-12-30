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
const TaskRepeat = require("../models/TaskRepeat");
const ClinicalBaseline = require("../models/ClinicalBaseline");
const DoctorVisit = require("../models/DoctorVisit");
const DoseLog = require("../models/DoseLog");
const Expense = require("../models/Expense");
const Medication = require("../models/Medication");
const MedicinePhoto = require("../models/MedicinePhoto");
const PatientPhoto = require("../models/PatientPhoto");
const Notification = require("../models/Notification");
const CheckIn = require("../models/CheckIn");
const CheckInPlan = require("../models/CheckInPlan");
const EmergencyCard = require("../models/EmergencyCard");
const RoutineEntry = require("../models/RoutineEntry");
const RoutinePlan = require("../models/RoutinePlan");
const ReminderSms = require("../models/ReminderSms");
const SosAlert = require("../models/SosAlert");
const SymptomLog = require("../models/SymptomLog");
const VitalReading = require("../models/VitalReading");
const RefreshToken = require("../models/RefreshToken");
const ProfilePhoto = require("../models/ProfilePhoto");
const { deleteChatFile } = require("../jobs/chatUploads");
const PushDevice = require("../models/PushDevice");
const PasswordReset = require("../models/PasswordReset");
const PhoneCode = require("../models/PhoneCode");
const CircleChange = require("../models/CircleChange");
const ChatMessage = require("../models/ChatMessage");
const ChatRead = require("../models/ChatRead");
const ChatReceipt = require("../models/ChatReceipt");
const ChatUpload = require("../models/ChatUpload");
const { bumpChange } = require("../utils/changes.util");
const GoogleTicket = require("../models/GoogleTicket");
const { takePhoneCode } = require("./phoneAuth.controller");
const { sha256 } = require("../utils/google.util");
const { CAREOS_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");
const { deleteFileFromS3, S3_DOCUMENT_BUCKET } = require("../utils/s3.util");

/**
 * Change my name, phone, SMS reminders and/or weekly email.
 * PATCH /api/auth/me  Body: { name?, phone?, smsReminders?, weeklyEmail? }  (phone "" or null clears it)
 */
const updateProfile = async (req, res, next) => {
  try {
    const { name, phone, smsReminders, weeklyEmail } = req.body;
    if (smsReminders && !req.user.loginPhone) {
      return res.status(409).json({
        success: false,
        message: "Please check your phone number with a code first.",
        code: "PHONE_LOGIN_REQUIRED",
      });
    }
    if (weeklyEmail && !req.user.toJSON().email) {
      return res.status(409).json({ success: false, message: "Your account has no email address.", code: "EMAIL_REQUIRED" });
    }
    if (weeklyEmail !== undefined) req.user.weeklyEmail = weeklyEmail;
    if (smsReminders !== undefined) req.user.smsReminders = smsReminders;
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
  ChatMessage,
  ChatRead,
  ChatReceipt,
  ChatUpload,
  CircleChange,
  CareCircleInvitation,
  CareNote,
  CareTask,
  TaskRepeat,
  ClinicalBaseline,
  DoctorVisit,
  DoseLog,
  Expense,
  Medication,
  MedicinePhoto,
  Notification,
  PatientPhoto,
  CheckIn,
  CheckInPlan,
  EmergencyCard,
  RoutineEntry,
  RoutinePlan,
  SosAlert,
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
  const notes = await CareNote.find({ careCircle: circle._id, "files.0": { $exists: true } }).select("files").lean();
  for (const file of notes.flatMap((note) => note.files)) {
    await deleteFileFromS3({ bucket: file.s3Bucket, key: file.s3Key });
  }
  const bills = await Expense.find({ careCircle: circle._id, "bill.s3Key": { $exists: true } }).select("bill").lean();
  for (const { bill } of bills) await deleteFileFromS3({ bucket: bill.s3Bucket, key: bill.s3Key });
  const [sent, unfinished] = await Promise.all([
    ChatMessage.find({ careCircle: circle._id, file: { $exists: true } }).select("file").lean(),
    ChatUpload.find({ careCircle: circle._id }).lean(),
  ]);
  for (const file of [...sent.map((m) => m.file), ...unfinished]) await deleteChatFile(file);
  await CareDocument.deleteMany({ careCircle: circle._id });
  await Promise.all(CIRCLE_DATA_MODELS.map((Model) => Model.deleteMany({ careCircle: circle._id })));
  await CareCircleMember.deleteMany({ careCircle: circle._id });
  if (circle.careRecipient) await CareRecipient.deleteOne({ _id: circle.careRecipient });
  await CareCircle.deleteOne({ _id: circle._id });
};

/**
 * Delete my account.
 * DELETE /api/auth/me  Body: { password }, or for an account without a password { code } (SMS code)
 *   or { googleTicket, googleSecret } (just logged in at Google again)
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
    if (!user.hasPassword && req.body.googleTicket) {
      const proof = user.googleId && await GoogleTicket.exists({
        ticketHash: sha256(req.body.googleTicket),
        secretHash: sha256(req.body.googleSecret),
        googleId: user.googleId,
        expiresAt: { $gt: new Date() },
      });
      if (!proof) {
        return res.status(400).json({
          success: false,
          message: "Please choose the Google account you use for CareOS.",
          code: "GOOGLE_ACCOUNT_WRONG",
        });
      }
    } else if (!user.hasPassword) {
      // Check who still needs a hand-over before using up the code.
      req.needsCode = true;
    } else if (!(await bcrypt.compare(String(req.body.password || ""), user.passwordHash))) {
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

    if (req.needsCode && !(user.loginPhone && await takePhoneCode(user.loginPhone, String(req.body.code || "")))) {
      return res.status(400).json({
        success: false,
        message: "This code is wrong or has expired. Please ask for a new code.",
        code: "PHONE_CODE_INVALID",
        field: "code",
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

    const left = memberships.filter((m) => m.careCircle && !soloCircles.includes(m.careCircle));
    await Promise.all(left.map((m) => bumpChange(m.careCircle._id, "circle")));

    await Promise.all([
      RefreshToken.deleteMany({ userId: user._id }),
      PushDevice.deleteMany({ user: user._id }),
      PasswordReset.deleteMany({ userId: user._id }),
      ProfilePhoto.deleteOne({ user: user._id }),
      Notification.deleteMany({ user: user._id }),
      ChatRead.deleteMany({ user: user._id }),
      ChatReceipt.deleteMany({ user: user._id }),
      ChatMessage.updateMany({ starredBy: user._id }, { $pull: { starredBy: user._id } }),
      SosAlert.deleteMany({ sentBy: user._id }), // has my location
      ReminderSms.deleteMany({ user: user._id }),
      user.googleId && GoogleTicket.deleteMany({ googleId: user.googleId }),
      user.loginPhone && PhoneCode.deleteOne({ phone: user.loginPhone }),
    ]);

    // Kept as an empty shell so old notes, doses and tasks still have an author ("Deleted user").
    user.name = "Deleted user";
    user.email = `deleted-${user._id}@deleted.invalid`;
    user.phone = null;
    user.loginPhone = undefined;
    user.googleId = undefined;
    user.smsReminders = false;
    user.weeklyEmail = false;
    user.profilePhoto = null;
    user.passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
    user.passwordChangedAt = new Date();
    user.accountStatus = "deleted";
    user.lastActiveAt = null;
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
