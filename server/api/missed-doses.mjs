// Started by Vercel every 15 minutes (see "schedules" in vercel.json). It has no public address.
import { handleSchedule } from "@vercel/schedules";
import db from "../src/config/db.js";
import checkIns from "../src/jobs/checkIns.js";
import calls from "../src/controllers/call.controller.js";
import job from "../src/jobs/missedDoses.js";

export const POST = handleSchedule(async () => {
  await db.connectDB();
  // A problem with one must not stop the other.
  const [doses, mornings, forgotten] = await Promise.allSettled([job.runMissedDoses(), checkIns.runCheckIns(), calls.closeForgottenCalls()]);
  if (doses.status === "fulfilled") {
    const { alerts, people, texts } = doses.value;
    console.log(`Missed doses: ${alerts} alerts to ${people} people, ${texts} texts`);
  }
  if (mornings.status === "fulfilled") {
    const { reminders, alerts, people } = mornings.value;
    console.log(`I am OK today: ${reminders} reminders, ${alerts} alerts to ${people} people`);
  }
  const failed = [doses, mornings, forgotten].find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
});
