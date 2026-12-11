import { createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { getLlama, LlamaChatSession, GemmaChatWrapper } from 'node-llama-cpp';
import { model, shards, shardParts, verifyAsset } from './chat-model.mjs';
import { bengaliToBanglish, banglishToBengali, banglaLetters, looksBanglish } from './chat-language.mjs';

let engine;
let generating = false;

function startupError(reason, cause) {
  return Object.assign(new Error(`Chat startup failed: ${reason}`, { cause }), { reason });
}

async function hasSize(path, size) {
  return stat(path).then((entry) => entry.size === size, () => false);
}

async function materialize(shard, target, origin) {
  const path = join(target, shard.name);
  if (await hasSize(path, shard.size)) return;
  if (shard.bundled) {
    const bundled = fileURLToPath(new URL(`../.assistant-model/bundled/${shard.name}`, import.meta.url));
    if (!(await hasSize(bundled, shard.size))) throw startupError('bundle');
    await symlink(bundled, path);
    return;
  }

  const temporary = path + '.partial';
  const deadline = AbortSignal.timeout(52000);
  try {
    const file = await open(temporary, 'w');
    await file.close();
    const parts = shardParts(shard);
    for (let offset = 0; offset < parts.length; offset += 5) {
      const batch = parts.slice(offset, offset + 5).map(async ({path: asset, start, end}) => {
        const endpoint = new URL(asset, origin);
        const result = await fetch(endpoint, { signal: deadline });
        if (!result.ok || !result.body || ![end - start, 0].includes(Number(result.headers.get('content-length')))) {
          throw startupError(`asset-http-${result.status}`);
        }
        await pipeline(Readable.fromWeb(result.body), createWriteStream(temporary, { flags: 'r+', start }));
      });
      const settled = await Promise.allSettled(batch);
      const failed = settled.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    }
    if (!(await verifyAsset(temporary, shard))) throw startupError('asset-checksum');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function modelPath() {
  const full = fileURLToPath(new URL(`../.assistant-model/${model.file}`, import.meta.url));
  if (await hasSize(full, model.size)) return full;
  const folder = join(tmpdir(), model.id);
  await mkdir(folder, { recursive: true });
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || 'cognisense-ai-nine.vercel.app';
  const origin = new URL(`https://${host}`);
  const result = await Promise.allSettled(shards.map((shard) => materialize(shard, folder, origin)));
  const failed = result.find((item) => item.status === 'rejected');
  if (failed) throw failed.reason;
  return join(folder, shards[0].name);
}

async function startEngine() {
  let llama;
  try {
    llama = await getLlama({
      gpu: false, build: 'never', skipDownload: true, progressLogs: false, logLevel: 'error', maxThreads: 2,
    });
  } catch (error) {
    throw startupError('native-runtime', error);
  }
  let path;
  try {
    path = await modelPath();
  } catch (error) {
    if (error.reason) throw error;
    const deadline = error.name === 'TimeoutError' || error.name === 'AbortError';
    throw startupError(deadline ? 'asset-timeout' : error.code === 'ENOSPC' ? 'storage' : 'assets', error);
  }
  let loaded;
  try {
    // Hosted weights span the deployment bundle and temporary storage.
    // Try direct file reads before mapping those files on a serverless instance.
    const hosted = process.env.VERCEL === '1';
    loaded = await llama.loadModel({ modelPath: path, useMmap: !hosted }).catch((error) => {
      if (!hosted) throw error;
      return llama.loadModel({ modelPath: path, useMmap: true });
    });
  } catch (error) {
    throw startupError('model-load', error);
  }
  try {
    const context = await loaded.createContext({ contextSize: { min: 2048, max: 4096 }, sequences: 1, threads: 2 });
    return { context, sequence: context.getSequence() };
  } catch (error) {
    await loaded.dispose();
    throw startupError('model-context', error);
  }
}

export async function generateConversation(chat, prompt, recording) {
  if (generating) throw Object.assign(new Error('Another reply is being generated'), { code: 'BUSY' });
  generating = true;
  let session;
  try {
    engine ??= startEngine().catch((error) => { engine = undefined; throw error; });
    const { sequence } = await engine;
    session = new LlamaChatSession({
      contextSequence: sequence, autoDisposeSequence: false,
      chatWrapper: new GemmaChatWrapper(), systemPrompt: prompt, forceAddSystemPrompt: true,
    });
    const chatText = (text) => chat.language === 'banglish' && looksBanglish(text) ? banglishToBengali(text) : text;
    if (chat.turns.length > 1) {
      session.setChatHistory([{ type: 'system', text: prompt }, ...chat.turns.slice(0, -1).map(({ role, content }) => (
        role === 'user' ? { type: 'user', text: chatText(content) } : { type: 'model', response: [chatText(content)] }
      ))]);
    }
    const question = chatText(chat.turns.at(-1).content);
    const previous = chat.turns.at(-3)?.content;
    const isBengali = chat.language !== 'en';
    const prefix = previous && isBengali ? `আগে বলেছিলাম: “${chatText(previous)}”\nএখন আমার প্রশ্ন: ` : '';
    const request = recording ? `${recording}\n\nQuestion: ${question}`
      : isBengali ? `${prefix}${question}\n\nএই বিষয়টা ধরে বাংলায় সরাসরি উত্তর দাও।` : question;
    const reply = (await session.prompt(request, {
      maxTokens: 145, temperature: 0.12, topP: 0.85, seed: 2026, trimWhitespaceSuffix: true,
      signal: AbortSignal.timeout(27000), stopOnAbortSignal: true,
    })).trim();
    const sentences = [...reply.matchAll(/[.!?।](?=\s|$)/gu)];
    const end = sentences.at(-1)?.index;
    const answer = end > 30 ? reply.slice(0, end + 1) : reply;
    if (!answer || (isBengali && !banglaLetters.test(answer))) throw startupError('reply-language');
    return chat.language === 'banglish' ? bengaliToBanglish(answer) : answer;
  } finally {
    session?.dispose();
    generating = false;
  }
}
