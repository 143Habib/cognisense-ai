import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

export const model = {
  id: 'gemma-3-1b-it-iq3-63507241',
  url: 'https://huggingface.co/unsloth/gemma-3-1b-it-GGUF/resolve/f0b45be0aac41bd6a100a4b5734cad5f67255bfb/gemma-3-1b-it-UD-IQ3_XXS.gguf',
  file: 'gemma1-chat.gguf',
  size: 591648032,
  sha256: '63507241df3c4912dbcb52719886ff1cfdb0fa5f02d7d3e5223ecd7ad74ef1f2',
};

export const shards = [
  ['model-00001-of-00005.gguf', 6517728, 'b15d8ab7cb59fc418a2163b4e0f4719d8cbbb4b1bbc58516da642b7e001f0f45'],
  ['model-00002-of-00005.gguf', 226492608, 'b6b8e96765c7f1ce7251a8b99361541d6637cfcda2d6737d9ed9bfa5160518e4'],
  ['model-00003-of-00005.gguf', 163037088, '44ec2792c4b9c5ed7fa9910b0607695fe3be23d665199efb19b007fbecb58ee1'],
  ['model-00004-of-00005.gguf', 162797792, '05f782dba2982cdafc002f320efad8eb3c75f9fcfb29a7468bbbceec29b3cf94'],
  ['model-00005-of-00005.gguf', 32803392, '02d1325d2e4ae8336af9209b14923217c1bdc70cf1927bf8c35b88d7644dcdfc'],
].map(([name, size, sha256], index) => ({name, size, sha256, bundled: index === 2}));

const chunkSize = 24 * 1024 * 1024;
export const modelAssetDirectory = `_chat-model/${model.id}/`;

export function shardParts(shard) {
  return Array.from({ length: Math.ceil(shard.size / chunkSize) }, (_, i) => {
    const start = i * chunkSize;
    return { path: `${modelAssetDirectory}${shard.name}.${i}.bin`, start, end: Math.min(start + chunkSize, shard.size) };
  });
}

export async function verifyAsset(file, spec) {
  try {
    if ((await stat(file)).size !== spec.size) return false;
    const hash = createHash('sha256');
    for await (const data of createReadStream(file)) hash.update(data);
    return hash.digest('hex') === spec.sha256;
  } catch {
    return false;
  }
}
