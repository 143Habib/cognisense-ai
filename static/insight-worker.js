import { env, pipeline } from './ai-engine/transformers.min.js';

const modelId = 'HuggingFaceTB/SmolLM2-135M-Instruct';
const revision = '12fd25f77366fa6b3b4b768ec3050bf629380bac';
const modelBytes = 137147981;
env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = new URL('./ai-engine/', import.meta.url).href;

const system = 'You write one short, clear sentence for a research dashboard. Use the given observation. Do not invent numbers, causes or medical advice.';

let generator;
let busy = false;

async function load() {
  let lastProgress = -1;
  const loaded = await pipeline('text-generation', modelId, {
    revision,
    dtype: 'q8',
    device: 'wasm',
    progress_callback(event) {
      if (event.status !== 'progress' || !event.file?.endsWith('.onnx')) return;
      const progress = Math.min(100, Math.floor(100 * event.loaded / modelBytes));
      if (progress !== lastProgress) {
        lastProgress = progress;
        self.postMessage({ type: 'progress', progress });
      }
    },
  });
  generator = loaded;
}

self.addEventListener('message', async ({ data }) => {
  if (busy) return;
  busy = true;
  try {
    if (data.type === 'load') {
      if (!generator) await load();
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'ask' && generator) {
      const question = data.kind === 'tip' ?
        `Give one specific study habit for this question: ${data.question}` :
        `Explain the observation in one plain sentence. Question: ${data.question}`;
      const chat = [
        { role: 'system', content: system },
        { role: 'user', content: `Observation: ${data.context}\n${question}` },
      ];
      const [result] = await generator(chat, {
        max_new_tokens: 48,
        do_sample: false,
        repetition_penalty: 1.08,
      });
      const generated = result.generated_text.at(-1).content.trim();
      const answer = generated.match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? '';
      self.postMessage({ type: 'answer', id: data.id, answer });
    }
  } catch (error) {
    console.warn('AI Insights engine:', error);
    self.postMessage({ type: 'error', stage: data.type, id: data.id });
  } finally {
    busy = false;
  }
});
