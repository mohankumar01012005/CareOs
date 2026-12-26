const mongoose = require("mongoose");
const CircleChange = require("../models/CircleChange");
const { CIRCLE_SECTIONS } = CircleChange;

/**
 * Live updates: every save adds 1 to its section's number, and open apps ask for the numbers every few
 * seconds (one small record) and load only the sections that changed.
 * Also stops two people from silently overwriting each other's edits (claimEdit).
 */

/** Never throws: the save itself already succeeded. */
const bumpChange = async (circleId, section) => {
  const add = () => CircleChange.updateOne({ careCircle: circleId }, { $inc: { [section]: 1 } }, { upsert: true });
  try {
    // Two first saves at once can both try to create the record: the second try finds it.
    await add().catch((error) => (error.code === 11000 ? add() : Promise.reject(error)));
  } catch (error) {
    console.error("Change number not saved:", section, error.name);
  }
};

/** Middleware for /:circleId: counts every successful save, before the answer goes out (serverless stops after it). */
const trackChanges = (req, res, next) => {
  const { circleId } = req.params;
  if (req.method === "GET" || !mongoose.isValidObjectId(circleId)) return next();
  const part = req.path.split("/")[1];
  const section = CIRCLE_SECTIONS.includes(part) ? part : "circle"; // patient details, members, invitations
  const send = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 300 || res.locals.nothingNew) return send(body);
    bumpChange(circleId, section).finally(() => send(body));
    return res;
  };
  return next();
};

/** GET /api/care-circles/:circleId/changes */
const getChanges = async (req, res, next) => {
  try {
    const record = await CircleChange.findOne({ careCircle: req.careCircle._id }).lean();
    const changes = Object.fromEntries(CIRCLE_SECTIONS.map((section) => [section, record?.[section] ?? 0]));
    return res.json({ success: true, data: { changes } });
  } catch (error) {
    return next(error);
  }
};

/**
 * Call just before saving an edit. `seen` is the editVersion the person's form was filled from; if somebody
 * saved another edit since then, this throws 409 EDIT_CONFLICT. Without `seen` (older apps) nothing is checked.
 * Only edits count, so giving a dose or marking a note as seen does not get in anyone's way.
 */
const claimEdit = async (doc, seen) => {
  if (doc.isNew) return;
  const version = seen === undefined ? {} : { editVersion: Number(seen) || { $in: [0, null] } };
  const claimed = await doc.constructor
    .findOneAndUpdate({ _id: doc._id, ...version }, { $inc: { editVersion: 1 } }, { returnDocument: "after" })
    .select("editVersion")
    .lean();
  if (!claimed) {
    throw Object.assign(new Error("Someone else changed this while you were editing. Please look at the new version first."), {
      statusCode: 409,
      code: "EDIT_CONFLICT",
    });
  }
  doc.editVersion = claimed.editVersion;
  doc.unmarkModified("editVersion"); // already in the database
};

module.exports = { bumpChange, trackChanges, getChanges, claimEdit };
