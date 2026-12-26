// Started by Vercel at 7 in the morning and 6 in the evening in India (see "schedules" in vercel.json). It has no public address.
import { handleSchedule } from "@vercel/schedules";
import db from "../src/config/db.js";
import visits from "../src/jobs/doctorVisits.js";
import stock from "../src/jobs/medicineStock.js";
import chat from "../src/jobs/chatUploads.js";

export const POST = handleSchedule(async () => {
  await db.connectDB();
  const reminded = await visits.runDoctorVisits();
  // Both times: a message goes out once per change, so the second run only adds what is new.
  const low = await stock.runMedicineStock();
  await chat.cleanChatUploads();
  console.log(`Doctor visits: ${reminded.visits} to ${reminded.people} people. Medicines finishing: ${low.alerts} families, ${low.people} people`);
});
