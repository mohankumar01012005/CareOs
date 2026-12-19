const Notification = require("../models/Notification");
const PushDevice = require("../models/PushDevice");
const CareCircleMember = require("../models/CareCircleMember");
const { formatClock } = require("./clock.util");
const { CAREOS_ROLES, CARETAKER_ROLES, MEMBERSHIP_STATUS } = require("../constants/roles");

/**
 * Notifications: save one entry per person, then push to their phones through Expo's push service.
 *
 * Push text goes through Expo and Google and can show on a locked phone, so it never contains
 * readings, note text, task titles or medicine names. Those are only shown inside the app.
 */

const PUSH_TIMEOUT_MS = 4000;
const PUSH_BATCH = 100;

const PUSH_TEXT = {
  en: {
    TASK_ASSIGNED: ["New task for you", (d) => `${d.actorName} gave you a task for ${d.patientName}.`],
    NOTE_URGENT: ["Urgent note", (d) => `${d.actorName} wrote an urgent note about ${d.patientName}.`],
    VITAL_ABNORMAL: ["Health reading needs attention", (d) => `Please check ${d.patientName}'s new reading.`],
    MEMBER_JOINED: ["New family member", (d) => `${d.actorName} joined ${d.patientName}'s family group.`],
    SOS: ["🆘 SOS: help needed", (d) => `${d.actorName} needs help now (${d.patientName}'s family). Open CareOS or call.`],
    SOS_OVER: ["SOS is over", (d) => `${d.actorName} marked the SOS in ${d.patientName}'s family as over.`],
    DOSE_MISSED: ["Medicine not marked as given", (d) => `${d.patientName}'s ${formatClock(d.time)} medicine is not marked as given yet. Please check.`],
  },
  hi: {
    TASK_ASSIGNED: ["आपके लिए नया काम", (d) => `${d.actorName} ने आपको ${d.patientName} के लिए एक काम दिया है।`],
    NOTE_URGENT: ["ज़रूरी नोट", (d) => `${d.actorName} ने ${d.patientName} के बारे में ज़रूरी नोट लिखा है।`],
    VITAL_ABNORMAL: ["रीडिंग पर ध्यान दें", (d) => `कृपया ${d.patientName} की नई रीडिंग देखें।`],
    MEMBER_JOINED: ["परिवार में नया सदस्य", (d) => `${d.actorName} अब ${d.patientName} के परिवार समूह में हैं।`],
    SOS: ["🆘 SOS: मदद चाहिए", (d) => `${d.actorName} को अभी मदद चाहिए (${d.patientName} का परिवार)। CareOS खोलें या फ़ोन करें।`],
    SOS_OVER: ["SOS ख़त्म हुआ", (d) => `${d.actorName} ने ${d.patientName} के परिवार का SOS ख़त्म किया।`],
    DOSE_MISSED: ["दवा दी गई या नहीं?", (d) => `${d.patientName} की ${formatClock(d.time)} की दवा अभी तक "दी गई" नहीं की गई है। कृपया देखें।`],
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
        // The louder "sos" channel is made by app versions that know SOS; on others Android uses its default one.
        channelId: n.type === "SOS" ? "sos" : "family",
        data: {
          id: n._id.toString(),
          // "MEDICINE" opens the Medicines screen, also in app versions older than this alert.
          type: n.type === "DOSE_MISSED" ? "MEDICINE" : n.type,
          circleId: n.careCircle.toString(),
          ...(n.data.taskId && { taskId: n.data.taskId }),
          ...(n.data.sosId && { sosId: n.data.sosId }),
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

/**
 * Tell the family that the medicines of one time are not marked as given. Returns how many people were told.
 * Safe to repeat: `key` names the dose time, and each person gets one entry per key.
 */
const notifyDoseMissed = async ({ careCircle, key, time, medicines }) => {
  const userIds = await activeMemberIds(careCircle._id, {
    $nin: [CAREOS_ROLES.CARE_RECEIVER, CAREOS_ROLES.PAID_DOCTOR],
  });
  const entries = userIds.map((user) => ({
    user,
    careCircle: careCircle._id,
    type: "DOSE_MISSED",
    dedupeKey: `${key}|${user}`,
    data: {
      patientName: careCircle.careRecipient?.fullName || careCircle.name,
      time,
      medicines: medicines.join(", "),
    },
  }));
  const saved = await Notification.insertMany(entries, { ordered: false }).catch((error) => {
    if (error.code === 11000) return error.insertedDocs || []; // the others were told before
    throw error;
  });
  if (saved.length) await sendPush(saved).catch((error) => console.error("Push failed: DOSE_MISSED", error.name));
  return saved.length;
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

module.exports = { notifyDoseMissed, notifyUsers, notifyCarers, notifyCaretakers };
