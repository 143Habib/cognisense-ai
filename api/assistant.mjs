import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { env, pipeline } from '@huggingface/transformers';
import { parse } from 'csv-parse/sync';

const root = new URL('../', import.meta.url);
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = fileURLToPath(new URL('.assistant-model/', root));

const system = 'You write one short, clear sentence for a research dashboard. Use the given observation. Do not invent numbers, causes or medical advice.';

const medical = /\b(diagnos\w*|treat\w*|medic\w*|prescri\w*|disease|emergency|symptoms?|medical condition|arrhythmia|hypertension|bradycardia|tachycardia|heart attack|chest pain|blood pressure|dose|healthy range|normal heart rate|doctor|patient|health risk)\b|রোগ|ওষুধ|চিকিৎসা|ডাক্তার|বুকে ব্যথা|হার্ট অ্যাটাক/i;
const speculative = /\b(underperform\w*|overtrain\w*|requires support|performance improved|health condition|low risk|high risk|healthy range|overwork\w*)\b/i;

let records;
let model;
let generating = false;

async function readCsv(path) {
  return parse(await readFile(new URL(path, root), 'utf8'), { columns: true, skip_empty_lines: true });
}

async function loadRecords() {
  const [features, oof, fields] = await Promise.all([
    readCsv('data/maus_multimodal_trial_features.csv'),
    readCsv('data/multimodal_loso_predictions.csv'),
    readFile(new URL('data/signal_studio_metrics.json', root), 'utf8').then(JSON.parse),
  ]);
  const key = (row) => `${row.subject}/${row.trial}`;
  const predictions = new Map(oof.map((row) => [key(row), row.predicted_group]));
  const baselines = new Map();
  for (const row of features) {
    if (row.task_condition !== '0-back' || row.nasa_tlx === '') continue;
    const ratings = baselines.get(row.subject) ?? [];
    ratings.push(Number(row.nasa_tlx));
    baselines.set(row.subject, ratings);
  }
  const result = new Map();
  for (const row of features) {
    const nasa = row.nasa_tlx === '' ? null : Number(row.nasa_tlx);
    result.set(key(row), {
      task: row.task_condition,
      group: row.group,
      prediction: predictions.get(key(row)),
      nasa,
      baseline: baselines.get(row.subject) ?? [],
      metrics: Object.fromEntries(Object.entries(fields).map(([name, [field]]) => {
        const value = row[field.column];
        return [name, value == null || value === '' ? null : Number(value)];
      })),
    });
  }
  return result;
}

function observationFor(row, question) {
  const mean = row.baseline.length ? row.baseline.reduce((sum, value) => sum + value, 0) / row.baseline.length : null;
  const difference = row.nasa === null || mean === null ? null : row.nasa - mean;
  const direction = difference === null ? null : Math.abs(difference) < 0.05 ? 'equal' : difference > 0 ? 'higher' : 'lower';
  const comparison = direction === null ? 'The baseline comparison is unavailable.' :
    `Self-reported NASA-TLX was ${direction} ${direction === 'equal' ? 'to' : 'than'} this participant's own baseline. NASA-TLX is a self-report score.`;
  const matched = row.prediction == null ? null : row.group === row.prediction;
  const fusion = matched === null ? 'The held-out prediction is unavailable.' :
    `The held-out fusion estimate ${matched ? 'agreed' : 'disagreed'} with the recorded task group. This compares a machine-learning label with the experimental task label.`;

  if (/\b(break|pace|pacing|study habit|study tip|practical)\b|বিরতি|পড়ার|পড়ার/i.test(question)) {
    return {
      context: 'A useful study-pacing habit should be an action someone can try during the next session.',
      tip: true,
    };
  }
  if (/\b(fusion|predict\w*|model|estimate|match|disagree\w*)\b|মডেল/i.test(question)) {
    return { context: fusion, matched };
  }
  if (/\b(ecg|ppg|pulse|eda|gsr|sensor|rate)\b/i.test(question)) {
    return {
      context: /\b(eda|gsr)\b/i.test(question) ?
        'EDA is recorded skin conductance. The value is the mean tonic level in native dataset units.' :
        'ECG is the electrical heart signal. PPG samples optical pulse changes. The reported rates are averages across the recorded trial.',

    };
  }
  if (/\b(nasa|tlx|baseline|compar\w*|higher|lower|0-back|workload)\b|তুলনা|বেসলাইন/i.test(question)) {
    return { context: comparison, direction };
  }
  return { context: comparison, direction };
}

function acceptedAnswer(text, observation) {
  if (text.length < 18 || text.length > 420 || medical.test(text) || speculative.test(text)) return false;
  if (observation.tip) {
    const action = /\b(?:tak|split|divid|paus|schedul|set|start|stop|writ|focus|plan|choos|finish|complet|break|rest|organis|organiz|review|prioriti|allocat|work)\w*\b/i;
    const plan = /\b(?:break|task|chunk|step|time|block|goal|routine|practice|session|notes|list)\w*\b/i;
    return action.test(text) && plan.test(text) && !/^(?:the given observation|this observation|the provided observation)\b/i.test(text);
  }
  if (/[0-9]/.test(text.replace(/\b[023]-back\b/gi, ''))) return false;
  if (observation.direction) {
    const higher = /\b(higher|above|greater|increas\w*|rose)\b/i.test(text);
    const lower = /\b(lower|below|less|decreas\w*|fell)\b/i.test(text);
    if (observation.direction === 'equal') return !higher && !lower && /\b(equal|same|matched|unchanged)\b/i.test(text);
    return observation.direction === 'higher' ? higher && !lower : lower && !higher;
  }
  if (typeof observation.matched === 'boolean') {
    const differs = /\b(differ\w*|disagre\w*|mismatch\w*|did not match|didn['’]t match|does not match|doesn['’]t match|not match)\b/i.test(text);
    const agrees = /\b(match\w*|agree\w*|same)\b/i.test(text);
    return observation.matched ? agrees && !differs : differs;
  }
  return true;
}

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function answerRequest(method, payload) {
  if (method === 'GET') return reply({ engine: 'SmolLM2-135M-Instruct', source: 'Recorded MAUS' });
  if (method !== 'POST') return reply({ code: 'METHOD' }, 405);
  const { participant, trial, question } = payload ?? {};
  if (typeof participant !== 'string' || !/^\d{3}$/.test(participant) ||
      !Number.isInteger(trial) || trial < 1 || trial > 6 ||
      typeof question !== 'string' || question.trim().length < 2 || question.length > 220) {
    return reply({ code: 'INPUT' }, 400);
  }
  if (medical.test(question)) return reply({ code: 'SCOPE' }, 422);
  if (generating) return reply({ code: 'BUSY' }, 503);

  generating = true;
  try {
    records ??= loadRecords().catch((error) => { records = undefined; throw error; });
    const row = (await records).get(`${participant}/${trial}`);
    if (!row) return reply({ code: 'TRIAL' }, 404);
    const observation = observationFor(row, question);
    model ??= pipeline('text-generation', 'maus-assistant', {
      device: 'cpu',
      dtype: 'q8',
      local_files_only: true,
      session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
    }).catch((error) => { model = undefined; throw error; });

    const generator = await model;
    const prompt = observation.tip ?
      `Give one specific study habit for this question: ${question.trim()}` :
      `Explain the observation in one plain sentence. Question: ${question.trim()}`;
    const retryPrompt = observation.tip ?
      'Finish the response with a concrete stopping point in the study task and what to do next. Write one complete sentence.' :
      observation.direction ?
      'Explain the observation in one plain sentence. Question: How did NASA-TLX compare to the 0-back baseline?' :
      typeof observation.matched === 'boolean' ?
        'Explain the observation in one plain sentence. Question: Did the fusion estimate match the recorded task group?' :
        'Restate the first sentence of the observation in simpler words. Preserve its conclusion.';
    for (const task of new Set([prompt, retryPrompt])) {
      const chat = [
        { role: 'system', content: system },
        { role: 'user', content: `Observation: ${observation.context}\n${task}` },
      ];
      const options = { max_new_tokens: 48, do_sample: false, repetition_penalty: 1.08 };
      let text;
      if (observation.tip && task === retryPrompt) {
        const prefix = 'Take a short break after ';
        const promptText = generator.tokenizer.apply_chat_template(chat, { tokenize: false, add_generation_prompt: true });
        const [generated] = await generator(promptText + prefix, { ...options, return_full_text: false });
        const continuation = generated.generated_text.trim().replace(/^\d+[.)]\s*/, '');
        text = continuation ? prefix + continuation : '';
      } else {
        const [generated] = await generator(chat, options);
        text = generated.generated_text.at(-1).content.trim();
      }
      const sentence = text.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? '';
      const cleaned = sentence
        .replace(/\b(NASA-TLX|baseline)\s*\([^()]*\)/gi, '$1')
        .replace(/^(?:The observation (?:states that|shows that|is that)|Given the prompt,)\s+/i, '')
        .trim();
      const answer = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      if (acceptedAnswer(answer, observation)) return reply({ answer, engine: 'SmolLM2' });
    }
    return reply({ code: 'UNGROUNDED' }, 422);
  } catch (error) {
    console.warn('CogniSense model execution failed:', error?.name);
    return reply({ code: 'UNAVAILABLE' }, 503);
  } finally {
    generating = false;
  }
}

export default async function assistant(request, response) {
  if (request.method === 'GET' && new URL(request.url, 'https://cognisense-ai-nine.vercel.app').searchParams.has('check-hosted')) {
    const token = request.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN;
    let available = false;
    let check = 'identity_unavailable';
    if (typeof token === 'string' && token) {
      try {
        const result = await fetch('https://ai-gateway.vercel.sh/v1/credits', {
          headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(7000),
        });
        check = String(result.status);
        if (result.ok) {
          const data = await result.json();
          available = Number(data.balance) > 0;
        }
      } catch { check = 'network_unavailable'; }
    }
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ available, check }));
    return;
  }
  let result;
  try {
    let payload;
    if (request.method === 'POST') {
      if (Number(request.headers['content-length']) > 2000) {
        throw new RangeError('Request body too large');
      }
      let body = request.body;
      if (body === undefined) {
        const chunks = [];
        let length = 0;
        for await (const chunk of request) {
          length += chunk.length;
          if (length > 2000) throw new RangeError('Request body too large');
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }
      payload = typeof body === 'string' || Buffer.isBuffer(body) ? JSON.parse(String(body)) : body;
    }
    result = await answerRequest(request.method, payload);
  } catch (error) {
    result = reply({ code: 'INPUT' }, error instanceof RangeError ? 413 : 400);
  }
  response.writeHead(result.status, Object.fromEntries(result.headers));
  response.end(await result.text());
}
