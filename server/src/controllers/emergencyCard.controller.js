const crypto = require("crypto");
const mongoose = require("mongoose");
const CareCircle = require("../models/CareCircle");
const CareCircleMember = require("../models/CareCircleMember");
const CareDocument = require("../models/CareDocument");
const EmergencyCard = require("../models/EmergencyCard");
const Medication = require("../models/Medication");
const {
  CAREOS_ROLES,
  CIRCLE_STATUS,
  DOCUMENT_ACCESS_ROLES_MAP,
  DOCUMENT_SCAN_STATUS,
  FAMILY_ROLES,
  MEDICATION_STATUS,
  MEMBERSHIP_STATUS,
} = require("../constants/roles");
const { EMERGENCY_PRESIGNED_URL_EXPIRES_SECONDS, S3_DOCUMENT_BUCKET, getPresignedDownloadUrl } = require("../utils/s3.util");
const { webUrl } = require("../utils/webUrl.util");

/** Emergency QR card: only the patient makes it, everybody in the family can show it; whoever scans it sees the emergency page, without a login. */

const refuse = (res, status, code, message) => res.status(status).json({ success: false, message, code });
const cardGone = (res) => refuse(res, 404, "CARD_NOT_FOUND", "This emergency card does not work any more.");

/** 128 random bits: cannot be guessed, and short enough for a QR code that is easy to scan from a small card. */
const newToken = () => crypto.randomBytes(16).toString("base64url");
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** The website's address for the code. Only a server on this PC may do without the setting. */
const siteUrl = () => webUrl() || (process.env.NODE_ENV === "production" ? "" : "http://localhost:5173");

/**
 * Papers on the emergency page: marked for emergencies, and only those the patient may see too. So papers for
 * caretakers only, and personal ones, never get out through the patient's card.
 */
const PATIENT_LEVELS = Object.keys(DOCUMENT_ACCESS_ROLES_MAP).filter((level) =>
  DOCUMENT_ACCESS_ROLES_MAP[level].includes(CAREOS_ROLES.CARE_RECEIVER)
);
const emergencyPapers = (careCircle) => ({
  careCircle,
  isArchived: false,
  scanStatus: { $ne: DOCUMENT_SCAN_STATUS.INFECTED },
  privacyLevel: { $in: PATIENT_LEVELS },
  $or: [{ isEmergencyAccessible: true }, { privacyLevel: "EMERGENCY_SOS" }],
});

const ageOf = (dateOfBirth) => {
  if (!dateOfBirth) return null;
  const [now, born] = [new Date(), new Date(dateOfBirth)];
  const hadBirthday = now.getUTCMonth() > born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() >= born.getUTCDate());
  return now.getUTCFullYear() - born.getUTCFullYear() - (hadBirthday ? 0 : 1);
};
const lastDigits = (phone) => String(phone).replace(/\D/g, "").slice(-10);

/** Everything the page shows. The patient gets the same in the app, so they know what others will see. */
const emergencyInfo = async (circle) => {
  const patient = circle.careRecipient;
  const [members, medicines, documents] = await Promise.all([
    CareCircleMember.find({
      careCircle: circle._id,
      membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
      role: { $in: FAMILY_ROLES.filter((role) => role !== CAREOS_ROLES.CARE_RECEIVER) },
    })
      .populate("user", "name phone")
      .lean(),
    Medication.find({
      careCircle: circle._id,
      status: MEDICATION_STATUS.ACTIVE,
      $or: [{ endDate: null }, { endDate: { $gte: new Date(Date.now() - 24 * 60 * 60_000) } }],
    })
      .select("name dosage frequency schedule.slot")
      .sort({ name: 1 })
      .lean(),
    CareDocument.find(emergencyPapers(circle._id)).select("title category issuedDate").sort({ createdAt: -1 }).lean(),
  ]);

  // The emergency contact first, then main caretaker, second caretaker, family. The same number only once.
  const contact = patient.emergencyContact;
  const people = [
    ...(contact?.phone ? [{ name: contact.name || null, relationship: contact.relationship || null, role: null, phone: contact.phone }] : []),
    ...members
      .filter((m) => m.user?.phone)
      .sort((a, b) => FAMILY_ROLES.indexOf(a.role) - FAMILY_ROLES.indexOf(b.role))
      .map((m) => ({ name: m.user.name, relationship: null, role: m.role, phone: m.user.phone })),
  ];
  const seen = new Set();
  const contacts = people.filter(({ phone }) => {
    const digits = lastDigits(phone);
    return digits && !seen.has(digits) && seen.add(digits);
  });

  return {
    name: patient.fullName,
    photo: patient.profilePhoto || null,
    age: ageOf(patient.dateOfBirth),
    gender: patient.gender === "prefer_not_to_say" ? null : patient.gender,
    bloodGroup: patient.bloodGroup === "unknown" ? null : patient.bloodGroup,
    allergies: patient.allergies || [],
    conditions: patient.knownConditions || [],
    contacts,
    medicines: medicines.map((m) => ({
      name: m.name,
      dosage: m.dosage,
      frequency: m.frequency,
      slots: [...new Set((m.schedule || []).map((s) => s.slot))],
    })),
    documents: documents.map((d) => ({ id: String(d._id), title: d.title, category: d.category, issuedDate: d.issuedDate || null })),
  };
};

/** Somebody uses CareOS as this patient. Without them nobody can turn the card off, so it does not work then. */
const hasPatient = (careCircle) => CareCircleMember.exists({ careCircle, role: CAREOS_ROLES.CARE_RECEIVER, membershipStatus: MEMBERSHIP_STATUS.ACTIVE });

const loadCircle = (id) => CareCircle.findOne({ _id: id, status: CIRCLE_STATUS.ACTIVE }).populate("careRecipient").lean();

const answer = async (req, res, card, status = 200) => {
  const info = await emergencyInfo(await loadCircle(req.careCircle._id));
  return res.status(status).json({
    success: true,
    data: { card: card ? { url: `${siteUrl()}/e/${card.token}`, createdAt: card.createdAt, lastOpenedAt: card.lastOpenedAt } : null, info },
  });
};

/**
 * GET /  `card: null` until the patient makes one; `info` is what the page shows. The others get `info` only with a
 * card that works: it has papers and numbers that a helper or doctor may not see otherwise, and the patient has not agreed yet.
 */
const getCard = async (req, res, next) => {
  try {
    const card = await EmergencyCard.findOne({ careCircle: req.careCircle._id }).lean();
    const isPatient = req.circleMembership.role === CAREOS_ROLES.CARE_RECEIVER;
    if (!isPatient && !(card && (await hasPatient(req.careCircle._id)))) return res.json({ success: true, data: { card: null, info: null } });
    return await answer(req, res, card);
  } catch (error) {
    return next(error);
  }
};

const noSite = (res) => refuse(res, 503, "WEB_URL_NOT_CONFIGURED", "The website address is not set on the server.");

/** POST /  Makes the card. Asked twice (double tap, weak network): the same card. */
const createCard = async (req, res, next) => {
  try {
    if (!siteUrl()) return noSite(res);
    const careCircle = req.careCircle._id;
    const make = () =>
      EmergencyCard.findOneAndUpdate(
        { careCircle },
        { $setOnInsert: { token: newToken(), createdBy: req.userId } },
        { upsert: true, returnDocument: "after" }
      ).lean();
    // Two first taps at once can both try to create the record: the second try finds it.
    const card = await make().catch((error) => (error.code === 11000 ? make() : Promise.reject(error)));
    return await answer(req, res, card, 201);
  } catch (error) {
    return next(error);
  }
};

/** POST /new  A new code, e.g. after losing the card. The old one stops working at once. */
const renewCard = async (req, res, next) => {
  try {
    if (!siteUrl()) return noSite(res);
    const card = await EmergencyCard.findOneAndUpdate(
      { careCircle: req.careCircle._id },
      { $set: { token: newToken(), createdBy: req.userId, createdAt: new Date(), lastOpenedAt: null } },
      { returnDocument: "after", overwriteImmutable: true }
    ).lean();
    return card ? await answer(req, res, card) : cardGone(res);
  } catch (error) {
    return next(error);
  }
};

/** DELETE / */
const deleteCard = async (req, res, next) => {
  try {
    await EmergencyCard.deleteOne({ careCircle: req.careCircle._id });
    return await answer(req, res, null);
  } catch (error) {
    return next(error);
  }
};

/**
 * Middleware for the public routes. The card works only while somebody uses CareOS as this patient: only they can
 * turn it off, so without them it must not stay open.
 */
const openCard = async (req, res, next) => {
  try {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" });
    const card = TOKEN.test(req.params.token) ? await EmergencyCard.findOne({ token: req.params.token }).lean() : null;
    if (!card) return cardGone(res);
    const [circle, patient] = await Promise.all([
      loadCircle(card.careCircle),
      hasPatient(card.careCircle),
    ]);
    if (!circle?.careRecipient || !patient) return cardGone(res);
    req.card = card;
    req.cardCircle = circle;
    return next();
  } catch (error) {
    return next(error);
  }
};

/** GET /api/emergency/:token  (no login) */
const showEmergencyPage = async (req, res, next) => {
  try {
    const [info] = await Promise.all([
      emergencyInfo(req.cardCircle),
      EmergencyCard.updateOne({ _id: req.card._id }, { lastOpenedAt: new Date() }, { timestamps: false }),
    ]);
    return res.json({ success: true, data: { info } });
  } catch (error) {
    return next(error);
  }
};

/** GET /api/emergency/:token/documents/:docId  (no login)  Sends the browser to the file; that link works for 15 minutes. */
const openEmergencyDocument = async (req, res, next) => {
  try {
    const { docId } = req.params;
    const document = mongoose.isValidObjectId(docId)
      ? await CareDocument.findOne({ ...emergencyPapers(req.cardCircle._id), _id: docId }).lean()
      : null;
    let address = document?.fileUrl;
    if (document?.s3Key) {
      address = (
        await getPresignedDownloadUrl({
          bucket: document.s3Bucket || S3_DOCUMENT_BUCKET,
          key: document.s3Key,
          expiresInSeconds: EMERGENCY_PRESIGNED_URL_EXPIRES_SECONDS,
          originalFileName: document.originalFileName || document.fileName,
          contentType: document.mimeType || document.fileType,
          isInline: true,
        })
      ).downloadUrl;
    }
    if (!/^https:\/\//.test(address || "") && !(process.env.MOCK_S3_URL && address?.startsWith(process.env.MOCK_S3_URL))) {
      return refuse(res, 404, "DOCUMENT_NOT_FOUND", "This paper is not on the emergency card any more.");
    }
    // The history of a paper needs a person; nobody is logged in here, so the owner of the card stands for it.
    await CareDocument.updateOne(
      { _id: document._id },
      { $push: { auditLogs: { user: req.card.createdBy, action: "EMERGENCY_ACCESS", details: "Opened with the emergency QR card, without a login" } } },
      { timestamps: false }
    );
    return res.redirect(302, address);
  } catch (error) {
    return next(error);
  }
};

module.exports = { getCard, createCard, renewCard, deleteCard, openCard, showEmergencyPage, openEmergencyDocument };
