const jwt = require("jsonwebtoken");

/**
 * LiveKit carries the sound and picture of a call (https://livekit.io, or an own server). We only hand out
 * the ticket for one room to one person; the secret never leaves this server.
 */

const REQUEST_TIMEOUT_MS = 4000;
/** Only for coming in. Who is in the room stays in, and LiveKit renews the ticket for reconnecting. */
const TICKET_TTL = "10m";

const setting = (name) => (process.env[name] || "").trim();
const callsUrl = () => setting("LIVEKIT_URL").replace(/\/+$/, "");
const isCallsConfigured = () => /^wss?:\/\//.test(callsUrl()) && Boolean(setting("LIVEKIT_API_KEY") && setting("LIVEKIT_API_SECRET"));

const sign = (claims, options) => jwt.sign(claims, setting("LIVEKIT_API_SECRET"), { issuer: setting("LIVEKIT_API_KEY"), ...options });

const roomTicket = ({ room, userId, name }) => ({
  url: callsUrl(),
  token: sign(
    { name, video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false } },
    { subject: String(userId), expiresIn: TICKET_TTL }
  ),
});

const askLiveKit = async (method, grant, body) => {
  const response = await fetch(`${callsUrl().replace(/^ws/, "http")}/twirp/livekit.RoomService/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sign({ video: grant }, { expiresIn: "1m" })}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { ok: response.ok, status: response.status, ...(await response.json().catch(() => ({}))) };
};

/** Puts everybody out who is still in the room. Never throws: the call is over anyway. */
const closeRoom = async (room) => {
  try {
    const answer = await askLiveKit("DeleteRoom", { roomCreate: true }, { room });
    if (!answer.ok && answer.code !== "not_found") console.error("Call room not closed:", answer.status, answer.code);
  } catch (error) {
    console.error("Call room not closed:", error.name);
  }
};

module.exports = { isCallsConfigured, roomTicket, closeRoom, askLiveKit, callsUrl };
