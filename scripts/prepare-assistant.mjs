import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { model, shards, verifyAsset } from '../src/chat-model.mjs';

const run = promisify(execFile);
const root = new URL('../.assistant-model/', import.meta.url);
const shardDir = new URL('shards/', root);
const bundledDir = new URL('bundled/', root);
const tools = new URL('tools/', root);
const splitter = fileURLToPath(new URL('llama-b8352/llama-gguf-split', tools));
const archive = {
  size: 30214174,
  sha256: 'cf73a53817487fcaa90ac6fad47f25599bc712ddf164a31f4c270f7c548adbae',
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b8352/llama-b8352-bin-ubuntu-x64.tar.gz',
};

async function fetchVerified(path, spec) {
  if (await verifyAsset(path, spec)) return;
  const temporary = fileURLToPath(path) + '.partial';
  try {
    await run('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--max-time', '155',
      '--output', temporary, spec.url]);
    if (!(await verifyAsset(temporary, spec))) throw new Error('Chat model asset checksum mismatch');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

await Promise.all([mkdir(shardDir, { recursive: true }), mkdir(bundledDir, { recursive: true })]);
const shardsPresent = await Promise.all(shards.map((shard) => verifyAsset(new URL(shard.name, shardDir), shard)));
if (!shardsPresent.every(Boolean)) {
  await mkdir(tools, { recursive: true });
  const upstreamFile = new URL(model.file, root);
  const archiveFile = new URL('llama-b8352.tar.gz', tools);
  await Promise.all([fetchVerified(upstreamFile, model), fetchVerified(archiveFile, archive)]);
  if (!(await access(splitter).then(() => true, () => false))) {
    await run('tar', ['-xzf', fileURLToPath(archiveFile), '-C', fileURLToPath(tools)]);
  }
  await run(splitter, [
    '--split', '--split-max-size', '165M', fileURLToPath(upstreamFile), fileURLToPath(new URL('model', shardDir)),
  ]);
}

for (const shard of shards) {
  const weight = new URL(shard.name, shardDir);
  if ((await stat(weight)).size !== shard.size || !(await verifyAsset(weight, shard))) {
    throw new Error(`Chat model shard verification failed: ${shard.name}`);
  }
  if (shard.bundled) await copyFile(weight, new URL(shard.name, bundledDir));
}
console.log('Verified the self-hosted chat model.');
