/** Checks your LiveKit settings without calling anybody: node scripts/check-calls.js */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const { askLiveKit, callsUrl, isCallsConfigured } = require("../src/utils/livekit.util");

const stop = (message) => {
  console.log(message);
  process.exitCode = 1;
};

(async () => {
  if (!isCallsConfigured()) return stop("LIVEKIT_URL (wss://...), LIVEKIT_API_KEY or LIVEKIT_API_SECRET is missing in server/.env");
  if (!/^wss:/.test(callsUrl())) console.log("LIVEKIT_URL is not wss:// . That works only for a test server on this PC.");
  const answer = await askLiveKit("ListRooms", { roomList: true }, {});
  if (!answer.ok) return stop(`LiveKit does not accept this key and secret (${answer.status}). Copy URL, key and secret again from the same project.`);
  console.log("LiveKit accepts your key and secret. Calls are ready.");
  return undefined;
})().catch(() => stop("Could not reach LiveKit. Check LIVEKIT_URL and your internet."));
