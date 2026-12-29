const { withPatient } = require("../utils/withPatient.util");
const mongoose = require("mongoose");
const CareRecipient = require("../models/CareRecipient");
const CareCircle = require("../models/CareCircle");
const CareCircleMember = require("../models/CareCircleMember");
const {
  CAREOS_ROLES,
  CIRCLE_STATUS,
  MEMBERSHIP_STATUS,
} = require("../constants/roles");
const { claimEdit } = require("../utils/changes.util");

/**
 * Create a new Care Circle and Care Recipient
 * POST /api/care-circles
 *
 * Flow:
 * Authenticated User -> Creates Care Recipient -> Creates Care Circle -> Automatically becomes MAIN_CARETAKER.
 * Executes atomically within a MongoDB transaction.
 *
 * Security:
 * Client cannot select or submit their role or membership status.
 * MAIN_CARETAKER is assigned strictly by backend logic.
 */
const createCareCircle = async (req, res, next) => {
  const session = await mongoose.startSession();
  let result;

  try {
    await session.withTransaction(async () => {
      const { name, recipient } = req.body;
      const userId = req.userId;

      // 1. Create Care Recipient document
      const [careRecipient] = await CareRecipient.create(
        [
          {
            fullName: recipient.fullName.trim(),
            dateOfBirth: recipient.dateOfBirth || null,
            gender: recipient.gender || "prefer_not_to_say",
            bloodGroup: recipient.bloodGroup || "unknown",
            knownConditions: Array.isArray(recipient.knownConditions)
              ? recipient.knownConditions.map((c) => String(c).trim()).filter(Boolean)
              : [],
            allergies: Array.isArray(recipient.allergies)
              ? recipient.allergies.map((a) => String(a).trim()).filter(Boolean)
              : [],
            emergencyContact: {
              name: recipient.emergencyContact?.name
                ? String(recipient.emergencyContact.name).trim()
                : null,
              relationship: recipient.emergencyContact?.relationship
                ? String(recipient.emergencyContact.relationship).trim()
                : null,
              phone: recipient.emergencyContact?.phone
                ? String(recipient.emergencyContact.phone).trim()
                : null,
            },
            // Set only by uploading (POST /:circleId/patient-photo), never as a typed address.
            profilePhoto: null,
            createdBy: userId,
          },
        ],
        { session }
      );

      // 2. Create Care Circle document
      const [careCircle] = await CareCircle.create(
        [
          {
            name: name.trim(),
            careRecipient: careRecipient._id,
            status: CIRCLE_STATUS.ACTIVE,
            createdBy: userId,
          },
        ],
        { session }
      );

      // 3. Create Care Circle Member document with MAIN_CARETAKER role
      const [membership] = await CareCircleMember.create(
        [
          {
            careCircle: careCircle._id,
            user: userId,
            role: CAREOS_ROLES.MAIN_CARETAKER,
            membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
            joinedAt: new Date(),
          },
        ],
        { session }
      );

      result = {
        careCircle: careCircle.toJSON(),
        careRecipient: careRecipient.toJSON(),
        membership: membership.toJSON(),
      };
    });

    return res.status(201).json({
      success: true,
      message: "Care Circle created successfully.",
      data: result,
    });
  } catch (error) {
    next(error);
  } finally {
    await session.endSession();
  }
};

/**
 * Get all Care Circles where the authenticated user is an active member
 * GET /api/care-circles
 */
const getUserCareCircles = async (req, res, next) => {
  try {
    const userId = req.userId;

    const memberships = await CareCircleMember.find({
      user: userId,
      membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    })
      .populate({
        path: "careCircle",
        match: { status: CIRCLE_STATUS.ACTIVE },
        populate: {
          path: "careRecipient",
          select: "fullName dateOfBirth gender bloodGroup knownConditions allergies emergencyContact profilePhoto",
        },
      })
      .sort({ createdAt: -1 });

    // Filter out circles that were archived or deleted
    const activeMemberships = memberships.filter((m) => m.careCircle != null);

    const circles = activeMemberships.map((m) => ({
      id: m.careCircle.id || m.careCircle._id,
      name: m.careCircle.name,
      memberId: m._id,
      status: m.careCircle.status,
      role: m.role,
      withPatient: withPatient(m),
      membershipStatus: m.membershipStatus,
      joinedAt: m.joinedAt,
      createdAt: m.careCircle.createdAt,
      careRecipient: m.careCircle.careRecipient,
      editVersion: m.careCircle.editVersion,
    }));

    return res.status(200).json({
      success: true,
      count: circles.length,
      data: circles,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get details of a single Care Circle by ID
 * GET /api/care-circles/:circleId
 *
 * Authorization:
 * Enforced by `verifyCircleMembership` middleware.
 * Only members of this circle can access its data.
 */
const getCareCircleDetails = async (req, res, next) => {
  try {
    const circleId = req.careCircle._id;

    // Retrieve all active members belonging to this circle
    const members = await CareCircleMember.find({
      careCircle: circleId,
      membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    })
      .populate("user", "name email phone profilePhoto accountStatus lastActiveAt")
      .sort({ joinedAt: 1 });

    const sanitizedMembers = members.map((m) => ({
      id: m.id || m._id,
      role: m.role,
      withPatient: withPatient(m),
      membershipStatus: m.membershipStatus,
      joinedAt: m.joinedAt,
      user: m.user ? m.user.toJSON() : null,
    }));

    return res.status(200).json({
      success: true,
      data: {
        careCircle: req.careCircle.toJSON(),
        currentUserRole: req.circleMembership.role,
        members: sanitizedMembers,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Build a cleaned string list (trim, drop empty, drop duplicates case-insensitively).
 */
const cleanStringList = (list) => {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const value = String(item).trim();
    const key = value.toLowerCase();
    if (value && !seen.has(key)) {
      seen.add(key);
      out.push(value);
    }
  }
  return out;
};

const cleanOptionalString = (value) => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : null;
};

/**
 * Update a Care Circle name and/or its Care Recipient (patient) details
 * PATCH /api/care-circles/:circleId
 *
 * Partial update: only fields present in the body are changed.
 * Sending null/"" for an optional field clears it.
 * emergencyContact is merged field-by-field, so sending only { phone } keeps name/relationship.
 *
 * Authorization: MAIN_CARETAKER or SUB_CARETAKER (enforced in routes).
 */
const updateCareCircle = async (req, res, next) => {
  try {
    const { name, recipient } = req.body;
    const careCircle = req.careCircle;
    const careRecipient = careCircle.careRecipient;

    if (!careRecipient) {
      return res.status(404).json({
        success: false,
        message: "Care recipient for this Care Circle was not found.",
        code: "CARE_RECIPIENT_NOT_FOUND",
      });
    }

    if (name !== undefined) {
      careCircle.name = String(name).trim();
    }

    if (recipient && typeof recipient === "object") {
      if (recipient.fullName !== undefined) {
        careRecipient.fullName = String(recipient.fullName).trim();
      }
      if (recipient.dateOfBirth !== undefined) {
        careRecipient.dateOfBirth = recipient.dateOfBirth ? new Date(recipient.dateOfBirth) : null;
      }
      if (recipient.gender !== undefined) {
        careRecipient.gender = recipient.gender || "prefer_not_to_say";
      }
      if (recipient.bloodGroup !== undefined) {
        careRecipient.bloodGroup = recipient.bloodGroup || "unknown";
      }
      if (recipient.knownConditions !== undefined) {
        careRecipient.knownConditions = cleanStringList(recipient.knownConditions);
      }
      if (recipient.allergies !== undefined) {
        careRecipient.allergies = cleanStringList(recipient.allergies);
      }
      if (recipient.emergencyContact !== undefined) {
        const contact = recipient.emergencyContact;
        if (contact === null) {
          careRecipient.emergencyContact = { name: null, relationship: null, phone: null };
        } else {
          for (const field of ["name", "relationship", "phone"]) {
            if (contact[field] !== undefined) {
              careRecipient.emergencyContact[field] = cleanOptionalString(contact[field]);
            }
          }
        }
      }
    }

    // Validate both documents before writing either, so a bad value never leaves a half-saved update.
    await careCircle.validate();
    await careRecipient.validate();

    await claimEdit(careCircle, req.body.editVersion);
    if (careRecipient.isModified()) await careRecipient.save();
    if (careCircle.isModified("name")) await careCircle.save();

    return res.status(200).json({
      success: true,
      message: "Care Circle updated successfully.",
      data: {
        careCircle: careCircle.toJSON(),
        careRecipient: careRecipient.toJSON(),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Find an ACTIVE member of the current circle by membership ID, or send 404.
 */
const findActiveMember = async (req, res) => {
  const member = await CareCircleMember.findOne({
    _id: req.params.memberId,
    careCircle: req.careCircle._id,
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
  }).populate("user", "name email phone profilePhoto accountStatus");

  if (!member) {
    res.status(404).json({
      success: false,
      message: "Member not found in this Care Circle.",
      code: "MEMBER_NOT_FOUND",
    });
    return null;
  }
  return member;
};

/**
 * Guard shared by role change and removal:
 * the Main Caretaker cannot act on themselves or on another Main Caretaker.
 */
const rejectProtectedMember = (req, res, member) => {
  if (String(member.user?._id || member.user) === String(req.userId)) {
    res.status(400).json({
      success: false,
      message: "You cannot change or remove your own membership.",
      code: "CANNOT_MODIFY_SELF",
    });
    return true;
  }
  if (member.role === CAREOS_ROLES.MAIN_CARETAKER) {
    res.status(403).json({
      success: false,
      message: "The Main Caretaker cannot be changed or removed.",
      code: "CANNOT_MODIFY_MAIN_CARETAKER",
    });
    return true;
  }
  return false;
};

const sanitizeMember = (m) => ({
  id: m.id || m._id,
  role: m.role,
  withPatient: withPatient(m),
  membershipStatus: m.membershipStatus,
  joinedAt: m.joinedAt,
  user: m.user && typeof m.user.toJSON === "function" ? m.user.toJSON() : m.user,
});

/**
 * Change a member's role
 * PATCH /api/care-circles/:circleId/members/:memberId
 * Body: { role }  (one of ASSIGNABLE_MEMBER_ROLES)
 *
 * Authorization: MAIN_CARETAKER only (enforced in routes).
 */
const updateMemberRole = async (req, res, next) => {
  try {
    const member = await findActiveMember(req, res);
    if (!member) return;
    if (rejectProtectedMember(req, res, member)) return;

    const { role } = req.body;
    if (member.role !== role) {
      member.role = role;
      await member.save();
    }

    return res.status(200).json({
      success: true,
      message: "Member role updated successfully.",
      data: { member: sanitizeMember(member) },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Remove a member from the Care Circle
 * DELETE /api/care-circles/:circleId/members/:memberId
 *
 * Soft removal: membershipStatus becomes INACTIVE, so their past notes, doses and tasks keep
 * their author. They lose access immediately (verifyCircleMembership requires ACTIVE) and can
 * be re-invited later (accepting reactivates the same membership record).
 *
 * Authorization: MAIN_CARETAKER only (enforced in routes).
 */
const removeMember = async (req, res, next) => {
  try {
    const member = await findActiveMember(req, res);
    if (!member) return;
    if (rejectProtectedMember(req, res, member)) return;

    member.membershipStatus = MEMBERSHIP_STATUS.INACTIVE;
    member.withPatient = undefined; // invited again: starts from the beginning
    await member.save();

    return res.status(200).json({
      success: true,
      message: "Member removed from the Care Circle.",
      data: { memberId: member.id || member._id },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Hand over: make another member the Main Caretaker. The current one becomes Second caretaker.
 * POST /api/care-circles/:circleId/members/:memberId/make-main
 *
 * Not to the patient's own phone (CARE_RECEIVER). Both changes are saved together.
 * Authorization: MAIN_CARETAKER only (enforced in routes).
 */
const makeMainCaretaker = async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const member = await findActiveMember(req, res);
    if (!member) return;
    if (rejectProtectedMember(req, res, member)) return;

    if (member.role === CAREOS_ROLES.CARE_RECEIVER || member.user?.accountStatus !== "active") {
      return res.status(400).json({
        success: false,
        message: "This person cannot be the main caretaker.",
        code: "CANNOT_BE_MAIN_CARETAKER",
      });
    }

    await session.withTransaction(async () => {
      member.role = CAREOS_ROLES.MAIN_CARETAKER;
      await member.save({ session });
      await CareCircleMember.updateOne(
        { _id: req.circleMembership._id },
        { role: CAREOS_ROLES.SUB_CARETAKER },
        { session }
      );
    });

    return res.status(200).json({
      success: true,
      message: "Main caretaker changed.",
      data: { member: sanitizeMember(member), yourRole: CAREOS_ROLES.SUB_CARETAKER },
    });
  } catch (error) {
    next(error);
  } finally {
    await session.endSession();
  }
};

module.exports = {
  createCareCircle,
  getUserCareCircles,
  getCareCircleDetails,
  updateCareCircle,
  updateMemberRole,
  removeMember,
  makeMainCaretaker,
};
