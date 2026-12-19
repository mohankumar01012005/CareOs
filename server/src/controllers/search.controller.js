const CareDocument = require("../models/CareDocument");
const CareNote = require("../models/CareNote");
const Medication = require("../models/Medication");
const { visibleDocumentsFilter } = require("./careDocument.controller");
const { everyWordIn } = require("../utils/search.util");

const MIN_LENGTH = 2;
const MAX_LENGTH = 80;
const PER_KIND = 20;

/**
 * One search over notes, medicines and documents of a patient.
 * Documents follow the same "who can see it" rules as the document list.
 * GET /api/care-circles/:circleId/search?q=
 */
const searchCircle = async (req, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length < MIN_LENGTH || q.length > MAX_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Please type ${MIN_LENGTH} to ${MAX_LENGTH} letters to search.`,
        code: "VALIDATION_ERROR",
        field: "q",
      });
    }
    const circleId = req.careCircle._id;

    const [notes, medications, documents] = await Promise.all([
      CareNote.find({ careCircle: circleId, isArchived: false, ...everyWordIn(q, ["title", "content"]) })
        .populate("author", "name")
        .populate("editedBy", "name")
        .sort({ noteDate: -1, createdAt: -1 })
        .limit(PER_KIND),
      // Stopped medicines too: "which tablet did we try last year?"
      Medication.find({
        careCircle: circleId,
        ...everyWordIn(q, ["name", "genericName", "dosage", "instructions", "prescribedBy.doctorName", "prescribedBy.hospital"]),
      })
        .select("name dosage form status prescribedBy.doctorName updatedAt")
        .sort({ status: 1, updatedAt: -1 })
        .limit(PER_KIND),
      CareDocument.find({
        $and: [
          visibleDocumentsFilter(circleId, req.circleMembership.role, req.userId),
          everyWordIn(q, ["title", "description", "documentNumber", "tags", "originalFileName"]),
        ],
      })
        .select("title category documentNumber issuedDate expiryDate mimeType createdAt")
        .sort({ createdAt: -1 })
        .limit(PER_KIND),
    ]);

    return res.json({ success: true, data: { notes, medications, documents } });
  } catch (error) {
    return next(error);
  }
};

module.exports = { searchCircle };
