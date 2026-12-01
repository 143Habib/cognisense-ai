import { readFile } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';
import { banglaLetters, looksBanglish } from './chat-language.mjs';

const root = new URL('../data/', import.meta.url);
let dataset;

function detectedLanguage(messages, preference) {
  if (preference !== 'auto') return preference;
  for (const { content } of messages.filter((message) => message.role === 'user').reverse()) {
    if (banglaLetters.test(content)) return 'bn';
    if (looksBanglish(content)) return 'banglish';
    if (content.split(/\s+/).length > 4) return 'en';
  }
  return 'en';
}

export function conversationInput(payload) {
  const { mode, language, messages } = payload ?? {};
  if (!['personal', 'maus'].includes(mode) ||
      !['auto', 'bn', 'banglish', 'en'].includes(language) ||
      !Array.isArray(messages) || messages.length < 1 || messages.length > 9 || messages.length % 2 !== 1) {
    return null;
  }
  const turns = [];
  for (let i = 0; i < messages.length; i++) {
    const item = messages[i];
    const role = i % 2 === 0 ? 'user' : 'assistant';
    if (item?.role !== role || typeof item.content !== 'string' ||
        item.content.length > (role === 'user' ? 700 : 2000) || !item.content.trim()) return null;
    const content = item.content.trim().replace(/<\|[^|<>]{1,50}\|>/g, '').replace(/<\/?think>/gi, '');
    if (!content.trim()) return null;
    turns.push({ role, content });
  }
  const { participant, trial } = payload;
  if (mode === 'maus' && (typeof participant !== 'string' || !/^\d{3}$/.test(participant) ||
        !Number.isInteger(trial) || trial < 1 || trial > 6)) return null;
  return { mode, language: detectedLanguage(turns, language), turns, participant, trial };
}

async function readCsv(file) {
  return parse(await readFile(new URL(file, root), 'utf8'), { columns: true, skip_empty_lines: true });
}

async function loadDataset() {
  const [features, estimates] = await Promise.all([
    readCsv('maus_multimodal_trial_features.csv'), readCsv('multimodal_loso_predictions.csv'),
  ]);
  const key = ({ subject, trial }) => `${subject}/${trial}`;
  return {
    features,
    trials: new Map(features.map((row) => [key(row), row])),
    estimates: new Map(estimates.map((row) => [key(row), row.predicted_group])),
  };
}

function number(value, digits = 1) {
  return value == null || value === '' || !Number.isFinite(Number(value)) ? 'unavailable' : Number(value).toFixed(digits);
}

export async function selectedRecording({ mode, participant, trial }) {
  if (mode === 'personal') return '';
  dataset ??= loadDataset().catch((error) => { dataset = undefined; throw error; });
  const { features, trials, estimates } = await dataset;
  const key = `${participant}/${trial}`;
  const row = trials.get(key);
  if (!row) return null;
  const ratings = features.filter((item) => item.subject === participant && item.task_condition === '0-back' &&
    item.nasa_tlx !== '' && Number.isFinite(Number(item.nasa_tlx))).map((item) => Number(item.nasa_tlx));
  const average = ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null;
  const score = row.nasa_tlx === '' ? NaN : Number(row.nasa_tlx);
  const difference = average === null ? NaN : score - average;
  const comparison = !Number.isFinite(difference) ? 'Comparison unavailable.'
    : difference === 0 ? 'The score equals the baseline.'
    : `The score is ${number(Math.abs(difference))} points ${difference > 0 ? 'higher' : 'lower'} than the baseline.`;
  return [
    `MAUS research participant ${participant}, trial ${trial}. Task: ${row.task_condition}.`,
    `Adjusted self-reported NASA-TLX score: ${number(score)}. The baseline (same participant's mean in 0-back) is ${number(average)}. ${comparison}`,
    `Mean ECG: ${number(row.ecg_hr_mean_bpm_mean)} bpm. Mean fingertip PPG: ${number(row.fppg_hr_mean_bpm_mean)} bpm. EDA tonic level: ${number(row.gsr_tonic_mean_mean, 3)} native units.`,
    `Experimental task group: ${row.group}. Held-out fusion estimate: ${estimates.get(key) ?? 'unavailable'}.`,
  ].join(' ');
}

export function systemPrompt({ mode, language }, recording) {
  if (language !== 'en') {
    const source = mode === 'personal'
      ? 'কোনো লাইভ সেন্সর নেই। ব্যবহারকারী যা বলেছে সেটুকু ধরো। নিজের থেকে চাপের স্কোর বলবে না।'
      : `এটা MAUS গবেষণার একটি রেকর্ডিং, ব্যবহারকারীর নিজের তথ্য নয়। রেকর্ডিংয়ের তথ্য: ${recording}`;
    return [
      'You are CogniSense, a friendly study and workload coach. Reply in conversational Bengali (বাংলা).',
      'Think about the exact subject, time or task mentioned. Directly answer the latest question. Give one specific task the student can do now. Use earlier turns when relevant.',
      'Suggest one small activity about the subject in the question. Use two or three short Bengali sentences. No greeting, diagnosis, or medicine advice.',
      source,
    ].join(' ');
  }
  const source = mode === 'personal' ?
    'Only use what the user shared. There is no live sensor or measured personal workload.' :
    `Recorded MAUS experiment, not the user's condition: ${recording}`;
  return [
    'You are CogniSense, a friendly study and workload coach. Write a short, natural reply in English.',
    'Use the earlier turns to answer the latest question. Give one concrete next step or ask a short relevant question.',
    'Do not diagnose, recommend medication, or invent measurements.',
    'When discussing a trial, copy the score, baseline and difference exactly from the provided facts. A higher NASA-TLX rating means greater self-reported workload.',
    source,
  ].join(' ');
}
