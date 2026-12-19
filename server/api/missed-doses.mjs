// Started by Vercel every 15 minutes (see "schedules" in vercel.json). It has no public address.
import { handleSchedule } from "@vercel/schedules";
import db from "../src/config/db.js";
import job from "../src/jobs/missedDoses.js";

export const POST = handleSchedule(async () => {
  await db.connectDB();
  const { alerts, people, texts } = await job.runMissedDoses();
  console.log(`Missed doses: ${alerts} alerts to ${people} people, ${texts} texts`);
});
