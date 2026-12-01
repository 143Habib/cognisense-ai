import { readFile } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';

const root = new URL('../data/', import.meta.url);
const bangla = /[\u0980-\u09ff]/u;
const romanBangla = /\b(?:ami|amar|amr|amake|tumi|tmr|tomar|kemon|kamon|ki|keno|kore|korbo|korte|kivabe|kibhabe|kmne|bhai|vai|lagche|lagtese|bujhi|bujhtesi|hobe|ajke|kalke|pore|age|bolo|bolba|mathay|onek|chinta|kaj|eita|oita|naki|theke|niye|parbo|parchi|achi)\b/gi;
let dataset;

function detectedLanguage(messages, preference) {
  if (preference !== 'auto') return preference;
  for (const { content } of messages.filter((message) => message.role === 'user').reverse()) {
    if (bangla.test(content)) return 'bn';
    if ((content.match(romanBangla) ?? []).length >= 2) return 'banglish';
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
  return [
    `MAUS research participant ${participant}, trial ${trial}. Task: ${row.task_condition}.`,
    `Adjusted self-reported NASA-TLX: ${number(row.nasa_tlx)}. Same participant's 0-back mean: ${number(average)}.`,
    `Mean ECG: ${number(row.ecg_hr_mean_bpm_mean)} bpm. Mean fingertip PPG: ${number(row.fppg_hr_mean_bpm_mean)} bpm. EDA tonic level: ${number(row.gsr_tonic_mean_mean, 3)} native units.`,
    `Experimental task group: ${row.group}. Held-out fusion estimate: ${estimates.get(key) ?? 'unavailable'}.`,
  ].join(' ');
}

const languageInstruction = {
  bn: 'Reply in natural conversational বাংলা. Address the user as তুমি. Use Bengali script except for names or technical labels.',
  banglish: 'Reply in natural Banglish, meaning conversational Bengali written using Latin letters. Bengali words like tumi, koro, bujhte and chao are appropriate. Use Latin letters.',
  en: 'Reply in natural conversational English.',
};

export function systemPrompt({ mode, language }, recording) {
  const source = mode === 'personal' ?
    'Personal check-in. You have only what the user shared in chat. There is no live wearable or personal measurement. Do not make up a score or state their workload as a measurement.' :
    `Recorded MAUS experiment. This is someone else's sample trial, not the user's condition. Use only these facts for any discussion of the recording: ${recording}`;
  return [
    'You are CogniSense, a friendly coach for study, everyday workload, and getting started on tasks.',
    languageInstruction[language],
    'Answer the latest message and use earlier turns to keep context. Do not echo the question. Keep it short: about two to four sentences.',
    'When the person feels overloaded, acknowledge what they said and suggest a practical first step that fits their task or ask one clear follow-up question.',
    'Never diagnose, claim to know a mental or medical condition, or recommend medication. When the data is insufficient, say so.',
    source,
  ].join('\n');
}
