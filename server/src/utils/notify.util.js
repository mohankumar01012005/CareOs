const Notification = require("../models/Notification");
const PushDevice = require("../models/PushDevice");
const CareCircleMember = require("../models/CareCircleMember");
const { CAREOS_ROLES, CARETAKER_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");

/**
 * Notifications: save one entry per person, then push to their phones through Expo's push service.
 *
 * Push text goes through Expo and Google and can show on a locked phone, so it never contains
 * readings, note text or task titles. Those are only shown inside the app.
 */

const PUSH_TIMEOUT_MS = 4000;
const PUSH_BATCH = 100;

const PUSH_TEXT = {
  en: {
    TASK_ASSIGNED: ["New task for you", (d) => `${d.actorName} gave you a task for ${d.patientName}.`],
    NOTE_URGENT: ["Urgent note", (d) => `${d.actorName} wrote an urgent note about ${d.patientName}.`],
    VITAL_ABNORMAL: ["Health reading needs attention", (d) => `Please check ${d.patientName}'s new reading.`],
    MEMBER_JOINED: ["New family member", (d) => `${d.actorName} joined ${d.patientName}'s family group.`],
  },
  hi: {
    TASK_ASSIGNED: ["आपके लिए नया काम", (d) => `${d.actorName} ने आपको ${d.patientName} के लिए एक काम दिया है।`],
    NOTE_URGENT: ["ज़रूरी नोट", (d) => `${d.actorName} ने ${d.patientName} के बारे में ज़रूरी नोट लिखा है।`],
    VITAL_ABNORMAL: ["रीडिंग पर ध्यान दें", (d) => `कृपया ${d.patientName} की नई रीडिंग देखें।`],
    MEMBER_JOINED: ["परिवार में नया सदस्य", (d) => `${d.actorName} अब ${d.patientName} के परिवार समूह में हैं।`],
  },
};

const sendPush = async (saved) => {
  const byUser = new Map(saved.map((n) => [n.user.toString(), n]));
  const devices = await PushDevice.find({ user: { $in: [...byUser.keys()] } }).lean();

  for (let i = 0; i < devices.length; i += PUSH_BATCH) {
    const batch = devices.slice(i, i + PUSH_BATCH);
    const messages = batch.map((device) => {
      const n = byUser.get(device.user.toString());
      const [title, body] = PUSH_TEXT[device.language][n.type];
      return {
        to: device.token,
        title,
        body: body(n.data),
        sound: "default",
        priority: "high",
        channelId: "family",
        data: {
          id: n._id.toString(),
          type: n.type,
          circleId: n.careCircle.toString(),
          ...(n.data.taskId && { taskId: n.data.taskId }),
        },
      };
    });

    const response = await fetch(process.env.EXPO_PUSH_URL || "https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    const tickets = (await response.json()).data || [];

    const gone = batch
      .filter((_, index) => tickets[index]?.details?.error === "DeviceNotRegistered")
      .map((device) => device.token);
    if (gone.length) await PushDevice.deleteMany({ token: { $in: gone } });

    const failed = tickets.filter((t) => t.status === "error" && t.details?.error !== "DeviceNotRegistered");
    if (failed.length) console.error("Push not accepted:", failed.length, failed[0].details?.error || "");
  }
};

/**
 * Never throws: a notification problem must not fail the save that caused it.
 * Awaited by callers, because a serverless function can stop as soon as the reply is sent.
 */
const notifyUsers = async ({ userIds, careCircle, actor, type, data }) => {
  try {
    const actorId = actor._id.toString();
    const targets = [...new Set(userIds.map(String))].filter((id) => id !== actorId);
    if (!targets.length) return;

    const saved = await Notification.insertMany(
      targets.map((user) => ({
        user,
        careCircle: careCircle._id,
        type,
        data: {
          actorName: actor.name,
          patientName: careCircle.careRecipient?.fullName || careCircle.name,
          ...data,
        },
      }))
    );
    await sendPush(saved);
  } catch (error) {
    console.error("Notification failed:", type, error.name);
  }
};

const activeMemberIds = async (circleId, roleFilter) => {
  const members = await CareCircleMember.find({
    careCircle: circleId,
    membershipStatus: MEMBERSHIP_STATUS.ACTIVE,
    role: roleFilter,
  }).select("user");
  return members.map((m) => m.user);
};

/** Everyone who looks after the patient. The patient is left out so health alerts do not worry them. */
const notifyCarers = async (event) => {
  try {
    const userIds = await activeMemberIds(event.careCircle._id, { $ne: CAREOS_ROLES.CARE_RECEIVER });
    await notifyUsers({ ...event, userIds });
  } catch (error) {
    console.error("Notification failed:", event.type, error.name);
  }
};

const notifyCaretakers = async (event) => {
  try {
    const userIds = await activeMemberIds(event.careCircle._id, { $in: [...CARETAKER_ROLES] });
    await notifyUsers({ ...event, userIds });
  } catch (error) {
    console.error("Notification failed:", event.type, error.name);
  }
};

module.exports = { notifyUsers, notifyCarers, notifyCaretakers };
