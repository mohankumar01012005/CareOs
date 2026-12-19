/** Lowest, highest, and the danger limits each pair must stay inside. */
const RANGES = [
  ["bpSystolicMin", "bpSystolicMax", "bpSystolicCriticalLow", "bpSystolicCriticalHigh"],
  ["bpDiastolicMin", "bpDiastolicMax", "bpDiastolicCriticalLow", "bpDiastolicCriticalHigh"],
  ["heartRateMin", "heartRateMax", "heartRateCriticalLow", "heartRateCriticalHigh"],
  ["bloodSugarFastingMin", "bloodSugarFastingMax", "bloodSugarCriticalLow", "bloodSugarCriticalHigh"],
  ["bloodSugarPostPrandialMin", "bloodSugarPostPrandialMax", "bloodSugarCriticalLow", "bloodSugarCriticalHigh"],
  ["spO2Min", null, "spO2CriticalLow", null],
  ["temperatureMin", "temperatureMax", "temperatureCriticalLow", "temperatureCriticalHigh"],
  ["respiratoryRateMin", "respiratoryRateMax", null, null],
];

/**
 * First problem in a patient's normal ranges, or null. A "normal" number inside the danger zone would
 * be shown as normal on one screen and set off a critical alert on another.
 * @returns {{ field: string, message: string } | null}
 */
function findRangeProblem(baseline) {
  const danger = baseline.criticalOverrides || {};
  for (const [min, max, low, high] of RANGES) {
    if (max && baseline[min] >= baseline[max]) return { field: min, message: `${min} must be lower than ${max}` };
    if (low && baseline[min] <= danger[low]) return { field: min, message: `${min} must be above the danger limit ${danger[low]}` };
    if (high && baseline[max] >= danger[high]) return { field: max, message: `${max} must be below the danger limit ${danger[high]}` };
  }
  return null;
}

module.exports = { findRangeProblem };
