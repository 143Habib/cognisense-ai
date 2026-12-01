import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const run = promisify(execFile);
const revision = '12fd25f77366fa6b3b4b768ec3050bf629380bac';
const repository = `https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/resolve/${revision}/`;
const destination = new URL('../.assistant-model/maus-assistant/', import.meta.url);
const files = {
  'config.json': '8eb740e8bbe4cff95ea7b4588d17a2432deb16e8075bc5828ff7ba9be94d982a',
  'generation_config.json': '87b916edaaab66b3899b9d0dd0752727dff6666686da0504d89ae0a6e055a013',
  'tokenizer.json': '9ca9acddb6525a194ec8ac7a87f24fbba7232a9a15ffa1af0c1224fcd888e47c',
  'tokenizer_config.json': '4ec77d44f62efeb38d7e044a1db318f6a939438425312dfa333b8382dbad98df',
  'onnx/model_quantized.onnx': 'ecc1a19eece6494e2963cf74f78ace35916e8d0b803168ddd41db00979f18e39',
};

async function hasAssetHash(path, expected) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex') === expected;
  } catch {
    return false;
  }
}

async function download(file, expected) {
  const target = fileURLToPath(new URL(file, destination));
  if (await hasAssetHash(target, expected)) return;
  await mkdir(dirname(target), { recursive: true });
  const temporary = target + '.partial';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const asset = new URL(file, repository);
      if (attempt === 2) {
        await run('curl', ['--fail', '--silent', '--show-error', '--location', '--max-time', '90', '--output', temporary, asset.href]);
      } else {
        const response = await fetch(asset, { signal: AbortSignal.timeout(90000) });
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
        await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
      }
      if (!(await hasAssetHash(temporary, expected))) throw new Error('Unexpected asset checksum');
      await rename(temporary, target);
      return;
    } catch (error) {
      await rm(temporary, { force: true });
      if (attempt === 3) throw new Error(`Unable to prepare AI asset ${file}: ${error.message}`);
    }
  }
}

await Promise.all(Object.entries(files).map(([file, expected]) => download(file, expected)));
console.log('Verified CogniSense assistant model and tokenizer files.');
