import { readFile, writeFile } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';

const studies = [
  {
    id: 'clas',
    name: 'CLAS',
    protocol: 'Cognitive tasks',
    description: 'Physiological responses at baseline and during timed cognitive tasks.',
    source: 'https://doi.org/10.17632/8hm59ryzb8.1',
    cardiac: 'ppg',
    conditions: [
      ['Baseline', 'Baseline'],
      ['Math Test', 'Math'],
      ['IQ Test', 'Logic'],
      ['Stroop Test', 'Stroop'],
    ],
  },
  {
    id: 'wesad',
    name: 'WESAD',
    protocol: 'Stress and affect',
    description: 'Physiological responses during baseline, induced stress, and amusement.',
    source: 'https://doi.org/10.24432/C57K5T',
    cardiac: 'ecg',
    conditions: [
      ['baseline', 'Baseline'],
      ['stress', 'Stress'],
      ['amusement', 'Amusement'],
    ],
  },
];

function measures(cardiac) {
  const usesPulse = cardiac === 'ppg';
  return [
    { id: 'rate', label: usesPulse ? 'PPG pulse rate' : 'ECG heart rate', unit: 'bpm', column: 'cardiac_hr', quality: 'valid_cardiac' },
    { id: 'rmssd', label: usesPulse ? 'Pulse interval variability (RMSSD)' : 'Heart rate variability (RMSSD)', unit: 'ms', column: 'cardiac_rmssd', quality: 'valid_cardiac' },
    { id: 'eda', label: 'Tonic skin conductance', unit: '', column: 'eda_scl', quality: 'valid_eda' },
  ];
}

function quantile(sorted, fraction) {
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

function aggregate(rows, { column, quality }) {
  const participants = new Map();
  let windows = 0;
  for (const row of rows) {
    const value = Number(row[column]);
    if (row[quality] !== 'True' || !row[column]?.trim() || !Number.isFinite(value) || value < 0) continue;
    if (!participants.has(row.subject)) participants.set(row.subject, []);
    participants.get(row.subject).push(value);
    windows++;
  }

  const medians = [...participants.values()].map((values) => quantile(values.sort((a, b) => a - b), 0.5));
  medians.sort((a, b) => a - b);
  if (medians.length < 5) throw new Error(`Insufficient participant coverage for ${column}.`);
  const rounded = (fraction) => Number(quantile(medians, fraction).toFixed(3));
  return { median: rounded(0.5), q1: rounded(0.25), q3: rounded(0.75), participants: medians.length, windows };
}

async function summarize(study, file) {
  const { cardiac, conditions, ...metadata } = study;
  const rows = parse(await readFile(file, 'utf8'), { bom: true, columns: true, skip_empty_lines: true });
  const keys = new Set(rows.map(({ window_uid }) => window_uid));
  if (!rows.length || keys.size !== rows.length || rows.some((row) => row.dataset.toLowerCase() !== metadata.id ||
      !row.subject || !row.window_uid || row.cardiac_source !== cardiac ||
      !(Number(row.win_len_s) > 0 && Number(row.win_len_s) <= 31))) {
    throw new Error(`Unexpected rows in the ${metadata.name} export.`);
  }
  const selected = rows.filter((row) => Number(row.win_len_s) >= 29 && conditions.some(([name]) => name === row.seg_name));
  const metrics = measures(cardiac);
  return {
    ...metadata,
    participants: new Set(selected.map((row) => row.subject)).size,
    windows: selected.length,
    totalWindows: rows.length,
    metrics: metrics.map(({ id, label, unit }) => ({ id, label, unit })),
    conditions: conditions.map(([name, label]) => {
      const group = selected.filter((row) => row.seg_name === name);
      return { label, values: Object.fromEntries(metrics.map((metric) => [metric.id, aggregate(group, metric)])) };
    }),
  };
}

const inputs = process.argv.slice(2);
if (inputs.length !== studies.length) {
  console.error('Usage: node scripts/summarize-studies.mjs windows_30s_clas.csv windows_30s_wesad.csv');
  process.exitCode = 1;
} else {
  const summaries = await Promise.all(studies.map((study, index) => summarize(study, inputs[index])));
  await writeFile(new URL('../data/study_summaries.json', import.meta.url), JSON.stringify(summaries, null, 2) + '\n');
}
