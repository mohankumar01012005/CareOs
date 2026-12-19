// Started by Vercel on Sundays (see "schedules" in vercel.json). It has no public address.
import { handleSchedule } from "@vercel/schedules";
import db from "../src/config/db.js";
import job from "../src/jobs/weeklySummary.js";

export const POST = handleSchedule(async () => {
  await db.connectDB();
  const { emails, people } = await job.runWeeklySummary();
  console.log(`Weekly emails: ${emails} sent now, ${people} people have it on`);
});
