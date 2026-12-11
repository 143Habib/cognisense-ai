import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { modelAssetDirectory, shardParts, shards } from '../src/chat-model.mjs';
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

const [nasa, projection, predictions, modelComparison, features, quality, metricFields, evidence, studies] = await Promise.all([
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
  readJson('study_summaries.json'),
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
  'study-summaries': studies,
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
  ['static/datasets.css', 'static/datasets.css'],
  ['static/datasets.js', 'static/datasets.js'],
  ['static/cognisense-mark.svg', 'static/cognisense-mark.svg'],
  ['static/neural-brain.png', 'static/neural-brain.png'],
  ['static/plotly.min.js', 'static/plotly.min.js'],
  ['research_figures/sample_fingertip_ppg.png', 'research_figures/sample_fingertip_ppg.png'],
];

await rm(output, { recursive: true, force: true });
await Promise.all(['api/', 'static/', 'research_figures/'].map((path) => mkdir(new URL(path, output), { recursive: true })));
await Promise.all([
  ...assets.map(([source, target]) => copyFile(new URL(source, root), new URL(target, output))),
  ...Object.entries(endpoints).map(([route, payload]) => writeFile(
    new URL(`api/${route}.json`, output), JSON.stringify(payload),
  )),
]);

console.log(`Built CogniSense AI for ${endpoints.summary.subjects.length} participants and ${projection.length} trials.`);

const prepared = new URL('.assistant-model/shards/', root);
const weightsAvailable = (await Promise.all(shards.map(async (shard) =>
  stat(new URL(shard.name, prepared)).then((file) => file.size === shard.size, () => false)))).every(Boolean);

if (weightsAvailable) {
  await mkdir(new URL(modelAssetDirectory, output), { recursive: true });
  for (const shard of shards.filter((item) => !item.bundled)) {
    for (const part of shardParts(shard)) {
      await pipeline(
        createReadStream(new URL(shard.name, prepared), { start: part.start, end: part.end - 1 }),
        createWriteStream(new URL(part.path, output)),
      );
    }
  }
  await Promise.all([
    copyFile(new URL('data/gemma-notice.txt', root), new URL(modelAssetDirectory + 'NOTICE.txt', output)),
    copyFile(new URL('data/gemma-terms.md', root), new URL(modelAssetDirectory + 'TERMS.md', output)),
  ]);
} else if (process.env.VERCEL === '1') {
  throw new Error('Prepare the pinned chat model before deploying.');
}
