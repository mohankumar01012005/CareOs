/** What each reading is called, which boxes to fill, and how to show it. Same rules as the mobile app. */
export const VITALS = {
  BLOOD_PRESSURE: {
    label: 'Blood pressure',
    short: 'BP',
    unit: 'mmHg',
    main: 'systolic',
    fields: [
      { key: 'systolic', label: 'Top number', min: 30, max: 300 },
      { key: 'diastolic', label: 'Bottom number', min: 20, max: 200 },
      { key: 'pulse', label: 'Pulse (optional)', min: 20, max: 300, optional: true },
    ],
  },
  BLOOD_SUGAR: {
    label: 'Sugar',
    short: 'Sugar',
    unit: 'mg/dL',
    main: 'sugarLevel',
    fields: [{ key: 'sugarLevel', label: 'Sugar (mg/dL)', min: 10, max: 1000 }],
  },
  OXYGEN_SATURATION: {
    label: 'Oxygen',
    short: 'Oxygen',
    unit: '%',
    main: 'spO2',
    fields: [{ key: 'spO2', label: 'Oxygen (SpO₂ %)', min: 40, max: 100 }],
  },
  TEMPERATURE: {
    label: 'Temperature',
    short: 'Temperature',
    unit: '°F',
    main: 'temperature',
    fields: [{ key: 'temperature', label: 'Temperature (°F)', min: 80, max: 115, decimals: true }],
  },
  WEIGHT: {
    label: 'Weight',
    short: 'Weight',
    unit: 'kg',
    main: 'weight',
    fields: [{ key: 'weight', label: 'Weight (kg)', min: 1, max: 500, decimals: true }],
  },
};

export const SUGAR_WHEN = [
  { value: 'FASTING', label: 'Empty stomach' },
  { value: 'POST_PRANDIAL', label: 'After food' },
  { value: 'RANDOM', label: 'Any time' },
];

export const SYMPTOMS = [
  ['DIZZINESS', 'Dizziness'],
  ['PAIN', 'Pain'],
  ['FATIGUE', 'Tiredness'],
  ['FEVER', 'Fever'],
  ['HEADACHE', 'Headache'],
  ['BREATHING_DIFFICULTY', 'Breathing trouble'],
  ['NAUSEA', 'Nausea / vomiting'],
  ['DIGESTIVE_ISSUE', 'Stomach problem'],
  ['INSOMNIA', "Can't sleep"],
  ['CONFUSION', 'Confusion'],
  ['MOOD_ALTERATION', 'Mood change'],
  ['MOBILITY_ISSUE', 'Difficulty walking'],
  ['OTHER', 'Other'],
].map(([value, label]) => ({ value, label }));

export const SEVERITIES = [
  { value: 'MILD', label: 'Mild' },
  { value: 'MODERATE', label: 'Moderate' },
  { value: 'SEVERE', label: 'Severe' },
  { value: 'CRITICAL', label: 'Very severe' },
];

const number = (n) => (typeof n === 'number' ? String(Math.round(n * 10) / 10) : '--');

/** "160/100 mmHg", "118 mg/dL", "98%", "98.6°F", "64 kg" */
export function formatReading(type, m = {}) {
  switch (type) {
    case 'BLOOD_PRESSURE':
      return `${number(m.systolic)}/${number(m.diastolic)} mmHg`;
    case 'BLOOD_SUGAR':
      return `${number(m.sugarLevel)} mg/dL`;
    case 'OXYGEN_SATURATION':
      return `${number(m.spO2)}%`;
    case 'TEMPERATURE':
      return `${number(m.temperature)}°${m.temperatureUnit || 'F'}`;
    case 'WEIGHT':
      return `${number(m.weight)} ${m.weightUnit || 'kg'}`;
    case 'HEART_RATE':
      return `${number(m.bpm)} bpm`;
    case 'RESPIRATORY_RATE':
      return `${number(m.respiratoryRate)} / min`;
    default:
      return '--';
  }
}

/** Number drawn on the chart. Temperatures typed in °C are drawn in °F like the rest. */
export function mainValue(type, m = {}) {
  const value = m[VITALS[type]?.main];
  if (typeof value !== 'number') return null;
  return type === 'TEMPERATURE' && m.temperatureUnit === 'C' ? (value * 9) / 5 + 32 : value;
}

/** The patient's normal range for the chart: [low, high], or null when there is none (weight). */
export function normalBand(type, b) {
  if (!b) return null;
  switch (type) {
    case 'BLOOD_PRESSURE':
      return [b.bpSystolicMin, b.bpSystolicMax];
    case 'BLOOD_SUGAR':
      return [b.bloodSugarFastingMin, b.bloodSugarPostPrandialMax];
    case 'OXYGEN_SATURATION':
      return [b.spO2Min, 100];
    case 'TEMPERATURE':
      return [b.temperatureMin, b.temperatureMax];
    default:
      return null;
  }
}

/** How a saved reading is labelled. The server decides the level; the words come from its reason codes. */
export function readingStatus({ alertSeverity, abnormalReasons = [] }) {
  if (alertSeverity !== 'WARNING' && alertSeverity !== 'CRITICAL') {
    return { label: 'Normal', tone: 'primary-dim', icon: 'check' };
  }
  const reasons = abnormalReasons.join(' ');
  const way = /HIGH|HYPERGLYCEMIA|TACHY|FEVER/.test(reasons) ? 'high' : /LOW|HYPO|BRADY/.test(reasons) ? 'low' : '';
  if (alertSeverity === 'CRITICAL') {
    return { label: way ? `Critical, too ${way}` : 'Critical', tone: 'error', icon: 'emergency_home' };
  }
  return { label: { high: 'High', low: 'Low' }[way] || 'Not normal', tone: 'warning', icon: 'warning' };
}

/** Typed boxes → what the server expects, or { error, field } when something is missing or looks wrong. */
export function readMeasurements(type, typed, sugarWhen) {
  const measurements = {};
  for (const f of VITALS[type].fields) {
    const text = String(typed[f.key] ?? '').trim();
    if (!text) {
      if (f.optional) continue;
      return { error: `Please fill in: ${f.label}.`, field: f.key };
    }
    const value = Number(text);
    if (!Number.isFinite(value) || value < f.min || value > f.max || (!f.decimals && !Number.isInteger(value))) {
      return { error: `This number looks wrong. It should be ${f.min} to ${f.max}.`, field: f.key };
    }
    measurements[f.key] = value;
  }
  if (type === 'BLOOD_PRESSURE' && measurements.diastolic >= measurements.systolic) {
    return { error: 'The top number should be bigger than the bottom number.', field: 'systolic' };
  }
  if (type === 'BLOOD_SUGAR') measurements.mealContext = sugarWhen;
  if (type === 'TEMPERATURE') measurements.temperatureUnit = 'F';
  if (type === 'WEIGHT') measurements.weightUnit = 'kg';
  return { measurements };
}

/** "80%", or "--" when no dose was marked at all (the server says 100% then). */
export function medicinesTaken(brief) {
  return brief?.medications?.doseMetrics?.totalScheduled ? String(brief.medications.adherenceRate) : '--';
}
