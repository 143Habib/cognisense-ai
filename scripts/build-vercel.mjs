import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';

const root = new URL('../', import.meta.url);
const output = new URL('dist/', root);

const readData = (name) => readFile(new URL(`data/${name}`, root), 'utf8');
const readCsv = async (name) => parse(await readData(name), {
  columns: true,
  skip_empty_lines: true,
});
const readJson = async (name) => JSON.parse(await readData(name));

function numberOrNull(value) {
  return value == null || value === '' ? null : Number(value);
}

const [nasa, projection, predictions, modelComparison, features, quality, metricFields, evidence] = await Promise.all([
  readCsv('nasa_tlx_summary.csv'),
  readCsv('multimodal_pca.csv'),
  readCsv('multimodal_loso_predictions.csv'),
  Promise.all(['ecg', 'fppg', 'wppg', 'gsr', 'ibi', 'fusion'].map(async (name) => {
    const { label, n_features, binary } = await readJson(`modality_metrics_${name}.json`);
    const { accuracy, balanced_accuracy, macro_f1, roc_auc, confusion_matrix } = binary;
    return { label, n_features, binary: { accuracy, balanced_accuracy, macro_f1, roc_auc, confusion_matrix } };
  })),
  readCsv('maus_multimodal_trial_features.csv'),
  readCsv('signal_quality_by_trial.csv'),
  readJson('signal_studio_metrics.json'),
  readJson('research_evidence.json'),
]);

const trialKey = ({ subject, trial }) => `${subject}/${trial}`;
const qualityByTrial = new Map(quality.map((row) => [trialKey(row), row]));
const predictionByTrial = new Map(predictions.map((row) => [trialKey(row), row.predicted_group]));
const sensors = Object.entries(metricFields);
const signalEvidence = {
  sensors: Object.fromEntries(sensors.map(([id, fields]) => [
    id, { ...evidence.dataset.modalities[id], metrics: fields.map(({ label, unit, digits }) => ({ label, unit, digits })) },
  ])),
  trials: Object.fromEntries(features.map((row) => {
    const key = trialKey(row);
    const qualityRow = qualityByTrial.get(key);
    const channels = Object.fromEntries(sensors.map(([id, fields]) => [id, {
      samples: numberOrNull(qualityRow?.[`${id}_samples`]),
      coverage: numberOrNull(qualityRow?.[`${id}_coverage_pct`]),
      metrics: fields.map(({ column }) => numberOrNull(row[column])),
    }]));
    return [key, {
      task: row.task_condition, nasa: numberOrNull(row.nasa_tlx),
      group: row.group, prediction: predictionByTrial.get(key) ?? null, channels,
    }];
  })),
};

const endpoints = {
  'signal-evidence': signalEvidence,
  summary: {
    hosted: true,
    raw_dataset_available: false,
    subjects: [...new Set(projection.map(({ subject }) => subject))].sort(),
    nasa_by_task: nasa.map(({ task_n, mean, std }) => ({
      task: `${task_n}-back`,
      mean: numberOrNull(mean),
      std: numberOrNull(std),
    })),
    model_comparison: modelComparison,
    ppg_reference: evidence.model_reference.fingertip_ppg_baseline,
  },
  pca: projection.map(({ subject, trial, task_n, task_condition, nasa_tlx, PC1, PC2, PC3 }) => ({
    subject, trial: Number(trial), task_n: Number(task_n), task_condition,
    nasa_tlx: numberOrNull(nasa_tlx), PC1: Number(PC1), PC2: Number(PC2), PC3: Number(PC3),
  })),
  trials: predictions.map(({ subject, trial, predicted_group, oof_score }) => ({
    subject, trial: Number(trial), predicted_group, oof_score: numberOrNull(oof_score),
  })),
};

// Publish only the dashboard, its referenced assets, and data used by the views.
const assets = [
  ['static/index.html', 'index.html'],
  ['static/app.js', 'static/app.js'],
  ['static/signal-studio.js', 'static/signal-studio.js'],
  ['static/studio.css', 'static/studio.css'],
  ['static/insights.css', 'static/insights.css'],
  ['static/insights.js', 'static/insights.js'],
  ['static/insight-worker.js', 'static/insight-worker.js'],
  ['static/cognisense-mark.svg', 'static/cognisense-mark.svg'],
  ['static/neural-brain.png', 'static/neural-brain.png'],
  ['static/plotly.min.js', 'static/plotly.min.js'],
  ['research_figures/sample_fingertip_ppg.png', 'research_figures/sample_fingertip_ppg.png'],
];

const engineFiles = ['transformers.min.js', 'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'];
for (const name of engineFiles) {
  assets.push([`node_modules/@huggingface/transformers/dist/${name}`, `static/ai-engine/${name}`]);
}
assets.push(['node_modules/@huggingface/transformers/LICENSE', 'static/ai-engine/LICENSE']);

await rm(output, { recursive: true, force: true });
await Promise.all(['api/', 'static/ai-engine/', 'research_figures/'].map((path) => mkdir(new URL(path, output), { recursive: true })));
await Promise.all([
  ...assets.map(([source, target]) => copyFile(new URL(source, root), new URL(target, output))),
  ...Object.entries(endpoints).map(([route, payload]) => writeFile(
    new URL(`api/${route}.json`, output), JSON.stringify(payload),
  )),
]);

console.log(`Built CogniSense AI for ${endpoints.summary.subjects.length} participants and ${projection.length} trials.`);
