/** Standard ranges, the same as on the server (DEFAULT_CLINICAL_BASELINES). */
export const STANDARD = {
  bpSystolicMin: 90,
  bpSystolicMax: 140,
  bpDiastolicMin: 60,
  bpDiastolicMax: 90,
  heartRateMin: 50,
  heartRateMax: 100,
  bloodSugarFastingMin: 70,
  bloodSugarFastingMax: 130,
  bloodSugarPostPrandialMin: 80,
  bloodSugarPostPrandialMax: 180,
  spO2Min: 94,
  temperatureMin: 97,
  temperatureMax: 99.5,
};

/** Each range with the smallest and biggest number the server takes (always inside the danger limits). */
export const RANGE_GROUPS = [
  { label: 'Blood pressure, top number', unit: 'mmHg', min: ['bpSystolicMin', 81, 179], max: ['bpSystolicMax', 81, 179] },
  { label: 'Blood pressure, bottom number', unit: 'mmHg', min: ['bpDiastolicMin', 51, 109], max: ['bpDiastolicMax', 51, 109] },
  { label: 'Sugar, empty stomach', unit: 'mg/dL', min: ['bloodSugarFastingMin', 56, 200], max: ['bloodSugarFastingMax', 70, 299] },
  { label: 'Sugar, after food', unit: 'mg/dL', min: ['bloodSugarPostPrandialMin', 56, 250], max: ['bloodSugarPostPrandialMax', 80, 299] },
  { label: 'Oxygen', unit: '%', min: ['spO2Min', 91, 99] },
  { label: 'Temperature', unit: '°F', min: ['temperatureMin', 95.1, 100], max: ['temperatureMax', 98, 102.4], decimals: true },
  { label: 'Pulse', unit: 'per minute', min: ['heartRateMin', 41, 120], max: ['heartRateMax', 60, 129] },
];

/** Typed boxes → { ranges } to save, or { errors } by box name. */
export function readRanges(typed) {
  const ranges = {};
  const errors = {};
  for (const { min, max, decimals } of RANGE_GROUPS) {
    for (const [key, low, high] of [min, max].filter(Boolean)) {
      const text = String(typed[key] ?? '').trim();
      const value = Number(text);
      if (!(decimals ? /^\d+(\.\d)?$/ : /^\d+$/).test(text) || value < low || value > high) {
        errors[key] = `Type a number from ${low} to ${high}`;
      } else ranges[key] = value;
    }
    if (max && ranges[min[0]] >= ranges[max[0]]) errors[max[0]] = 'Highest must be more than lowest';
  }
  return Object.keys(errors).length ? { errors } : { ranges };
}
