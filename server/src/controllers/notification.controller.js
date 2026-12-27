const Notification = require("../models/Notification");
const PushDevice = require("../models/PushDevice");
const CareCircleMember = require("../models/CareCircleMember");
const { MEMBERSHIP_STATUS } = require("../constants/roles");
const { deviceKey } = require("../utils/token.util");

const LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

/** Only circles the user still belongs to, so a removed member stops seeing that family's news. */
const visibleTo = async (userId) => ({
  user: userId,
  careCircle: {
    $in: await CareCircleMember.distinct("careCircle", {
      user: userId,
      membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    }),
  },
});

/**
 * App versions before DOSE_MISSED stop working on a type they do not know,
 * so newer types are only sent to apps that ask with ?all=1.
 */
const ORIGINAL_TYPES = ["TASK_ASSIGNED", "NOTE_URGENT", "VITAL_ABNORMAL", "MEMBER_JOINED"];

/** GET /api/notifications?all=1&limit=200. Without a usable limit: the newest 50. */
const getNotifications = async (req, res, next) => {
  try {
    const filter = await visibleTo(req.userId);
    if (req.query.all !== "1") filter.type = { $in: ORIGINAL_TYPES };
    const asked = Number.parseInt(req.query.limit, 10);
    const limit = asked > 0 ? Math.min(asked, MAX_LIST_LIMIT) : LIST_LIMIT;
    const [notifications, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).limit(limit),
      Notification.countDocuments({ ...filter, readAt: null }),
    ]);
    res.json({ success: true, data: { notifications, unreadCount } });
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/notifications/read  Body: { ids?: string[] }. Without ids, marks all as read. */
const markRead = async (req, res, next) => {
  try {
    const filter = { user: req.userId, readAt: null };
    if (req.body?.ids) filter._id = { $in: req.body.ids };
    const result = await Notification.updateMany(filter, { readAt: new Date() });
    res.json({ success: true, data: { updated: result.modifiedCount } });
  } catch (error) {
    next(error);
  }
};

/** POST /api/notifications/devices  Body: { token, language }. Safe to call on every app start. */
const registerDevice = async (req, res, next) => {
  try {
    const { token, language } = req.body;
    const save = () =>
      PushDevice.updateOne(
        { token },
        { $set: { user: req.userId, language, lastSeenAt: new Date() } },
        { upsert: true }
      );
    // Two calls at once can both try to create the record; the second try then updates it.
    await save().catch((error) => {
      if (error.code === 11000) return save();
      throw error;
    });
    res.json({ success: true, message: "Device registered.", data: { replyKey: deviceKey(token, req.userId) } });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/notifications/devices  Body: { token }. Called on log out. */
const removeDevice = async (req, res, next) => {
  try {
    await PushDevice.deleteOne({ token: req.body.token, user: req.userId });
    res.json({ success: true, message: "Device removed." });
  } catch (error) {
    next(error);
  }
};

module.exports = { getNotifications, markRead, registerDevice, removeDevice };
