import { conversationInput, selectedRecording, systemPrompt } from '../src/chat-context.mjs';
import { generateConversation } from '../src/chat-runtime.mjs';

const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

const minute = 60000;
const clients = new Map();
let admission = { until: 0, count: 0 };

function takeSlot(request) {
  const now = Date.now();
  if (admission.until <= now) {
    admission = { until: now + minute, count: 0 };
    clients.clear();
  }
  const address = String(request.headers['x-vercel-forwarded-for'] ??
    request.headers['x-forwarded-for'] ?? request.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
  const count = clients.get(address) ?? 0;
  if (count >= 5 || admission.count >= 25) return false;
  clients.set(address, count + 1);
  admission.count++;
  return true;
}

function respond(response, status, value) {
  response.writeHead(status, headers);
  response.end(JSON.stringify(value));
}

async function readBody(request) {
  if (Number(request.headers['content-length']) > 24000) throw new RangeError();
  let body = request.body;
  if (body === undefined) {
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > 24000) throw new RangeError();
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  }
  return typeof body === 'string' || Buffer.isBuffer(body) ? JSON.parse(String(body)) : body;
}

export default async function assistant(request, response) {
  if (request.method === 'GET') return respond(response, 200, { mode: 'conversation', sources: ['personal', 'maus'] });
  if (request.method !== 'POST') return respond(response, 405, { code: 'METHOD' });

  let chat;
  try {
    chat = conversationInput(await readBody(request));
  } catch (error) {
    return respond(response, error instanceof RangeError ? 413 : 400, { code: 'INPUT' });
  }
  if (!chat) return respond(response, 400, { code: 'INPUT' });
  try {
    const recording = await selectedRecording(chat);
    if (recording === null) return respond(response, 404, { code: 'TRIAL' });
    if (!takeSlot(request)) return respond(response, 429, { code: 'BUSY' });
    const answer = await generateConversation(chat, systemPrompt(chat, recording), recording);
    return respond(response, 200, { answer, language: chat.language, mode: chat.mode });
  } catch (error) {
    const code = error?.code === 'BUSY' ? 'BUSY' : 'UNAVAILABLE';
    if (code !== 'BUSY') console.warn('CogniSense chat unavailable:', error?.reason ?? 'reply', error?.cause?.message?.slice(0, 180));
    return respond(response, code === 'BUSY' ? 429 : 503, { code, reason: error?.reason });
  }
}
