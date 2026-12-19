const SosAlert = require("../models/SosAlert");
const { notifyCarers } = require("../utils/notify.util");

/** Pressing SOS again rings the phones again, but not more often than this. */
const RING_AGAIN_MS = 60 * 1000;
/** An alert nobody closed stops showing after this. */
const SHOW_MS = 24 * 60 * 60 * 1000;

const withPeople = (query) =>
  query.populate("sentBy", "name phone profilePhoto").populate("helpers.user", "name phone").populate("resolvedBy", "name");

const readLocation = ({ location }) =>
  location && {
    latitude: location.latitude,
    longitude: location.longitude,
    accuracy: location.accuracy ?? null,
    at: new Date(),
  };

const reply = async (res, id, status = 200) =>
  res.status(status).json({ success: true, data: { sos: await withPeople(SosAlert.findById(id)) } });

const notFound = (res) =>
  res.status(404).json({ success: false, message: "This SOS was not found.", code: "SOS_NOT_FOUND" });

const ring = (req, type, sosId) =>
  notifyCarers({ careCircle: req.careCircle, actor: req.user, type, data: { sosId: String(sosId) } });

/**
 * POST /api/care-circles/:circleId/sos  Body: { location? }
 * The location usually comes a moment later (PATCH), because finding it takes time.
 */
const sendSos = async (req, res, next) => {
  try {
    const mine = { careCircle: req.params.circleId, sentBy: req.userId, resolvedAt: null };
    const location = readLocation(req.body);
    const now = new Date();

    // A forgotten alert must not swallow a new one.
    await SosAlert.updateMany(
      { ...mine, createdAt: { $lte: new Date(now - SHOW_MS) } },
      { $set: { resolvedAt: now, resolvedBy: req.userId } }
    );

    let sos;
    try {
      await SosAlert.init(); // the one-open-alert rule must exist before the first alert
      sos = await SosAlert.create({ ...mine, location });
      await ring(req, "SOS", sos._id);
      return await reply(res, sos._id, 201);
    } catch (error) {
      if (error.code !== 11000) throw error;
    }

    if (location) await SosAlert.updateOne(mine, { $set: { location } });
    const ringAgain = await SosAlert.findOneAndUpdate(
      { ...mine, lastPushAt: { $lte: new Date(now - RING_AGAIN_MS) } },
      { $set: { lastPushAt: now } }
    );
    if (ringAgain) await ring(req, "SOS", ringAgain._id);
    sos = await SosAlert.findOne(mine);
    return sos ? await reply(res, sos._id) : notFound(res);
  } catch (error) {
    next(error);
  }
};

/** GET /api/care-circles/:circleId/sos - open alerts, newest first. */
const getOpenSos = async (req, res, next) => {
  try {
    const alerts = await withPeople(
      SosAlert.find({
        careCircle: req.params.circleId,
        resolvedAt: null,
        createdAt: { $gt: new Date(Date.now() - SHOW_MS) },
      }).sort({ createdAt: -1 })
    );
    res.json({ success: true, data: { alerts } });
  } catch (error) {
    next(error);
  }
};

/** GET /api/care-circles/:circleId/sos/:sosId */
const getSos = async (req, res, next) => {
  try {
    const sos = await SosAlert.findOne({ _id: req.params.sosId, careCircle: req.params.circleId });
    return sos ? await reply(res, sos._id) : notFound(res);
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/care-circles/:circleId/sos/:sosId/location  Body: { location } - only the person who asked for help. */
const updateLocation = async (req, res, next) => {
  try {
    const sos = await SosAlert.findOneAndUpdate(
      { _id: req.params.sosId, careCircle: req.params.circleId, sentBy: req.userId, resolvedAt: null },
      { $set: { location: readLocation(req.body) } }
    );
    return sos ? await reply(res, sos._id) : notFound(res);
  } catch (error) {
    next(error);
  }
};

/** POST /api/care-circles/:circleId/sos/:sosId/helping - "I am coming". */
const helping = async (req, res, next) => {
  try {
    const open = { _id: req.params.sosId, careCircle: req.params.circleId };
    if (!(await SosAlert.exists(open))) return notFound(res);
    await SosAlert.updateOne(
      { ...open, resolvedAt: null, sentBy: { $ne: req.userId }, "helpers.user": { $ne: req.userId } },
      { $push: { helpers: { user: req.userId } } }
    );
    return await reply(res, open._id);
  } catch (error) {
    next(error);
  }
};

/** POST /api/care-circles/:circleId/sos/:sosId/resolve - everyone is told it is over, so nobody keeps rushing. */
const resolveSos = async (req, res, next) => {
  try {
    const one = { _id: req.params.sosId, careCircle: req.params.circleId };
    const closed = await SosAlert.findOneAndUpdate(
      { ...one, resolvedAt: null },
      { $set: { resolvedAt: new Date(), resolvedBy: req.userId } }
    );
    if (closed) await ring(req, "SOS_OVER", closed._id);
    else if (!(await SosAlert.exists(one))) return notFound(res);
    return await reply(res, one._id);
  } catch (error) {
    next(error);
  }
};

module.exports = { sendSos, getOpenSos, getSos, updateLocation, helping, resolveSos };
