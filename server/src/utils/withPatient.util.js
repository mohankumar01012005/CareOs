const { CAREOS_ROLES } = require("../constants/roles");

/**
 * Who is with the patient, so who may mark the daily routine. Not a role: a second caretaker can live in
 * another city, and a cousin can stay for a day.
 * Saved on the membership: mode null = as the role says, ALWAYS, TODAY (until `until`) or OFF.
 */
const WITH_MODES = ["ALWAYS", "TODAY", "OFF"];
const FIXED = { [CAREOS_ROLES.CARE_RECEIVER]: "ALWAYS", [CAREOS_ROLES.PAID_DOCTOR]: "OFF" };

/** `at`: an entry made without internet is judged by when it happened. */
const withPatient = (member, at = new Date()) => {
  const { mode, until, askedAt } = member.withPatient ?? {};
  let now = FIXED[member.role] ?? mode ?? (member.role === CAREOS_ROLES.PAID_CARETAKER ? "ALWAYS" : "OFF");
  if (now === "TODAY" && !(until > at)) now = "OFF";
  return { can: now !== "OFF", mode: now, until: now === "TODAY" ? until : null, asked: now === "OFF" && !FIXED[member.role] && !!askedAt };
};

const INDIA_MS = 5.5 * 3600_000;
/** "Today only" lasts until 4 AM next morning in India, so a late dinner still counts. */
const endOfToday = (now = new Date()) => {
  const india = new Date(now.getTime() + INDIA_MS);
  return new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth(), india.getUTCDate() + 1, 4) - INDIA_MS);
};

module.exports = { WITH_MODES, FIXED, withPatient, endOfToday };
