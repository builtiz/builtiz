// CI only. Retry once on Docker Hub when the sole final BuildKit error reports
// a metadata lookup failure for the pinned Node base and a 429 on the ECR
// manifest HEAD or GET for that digest. Layer downloads and app errors stay red.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const NODE_BASE = /^FROM (public\.ecr\.aws\/docker\/library\/node:22-slim@sha256:[a-f0-9]{64}) AS (build|runtime)$/gm;

function fallbackFor(dockerfile, failure) {
  const sources = [...dockerfile.matchAll(NODE_BASE)];
  if (sources.length !== 2 || sources[0][1] !== sources[1][1] ||
      new Set(sources.map((source) => source[2])).size !== 2) return null;
  const primary = sources[0][1];
  const digest = primary.split('@')[1];
  const manifest = `https://public.ecr.aws/v2/docker/library/node/manifests/${digest}`;
  if (!failure.includes(`failed to resolve source metadata for ${primary}:`) ||
      !['HEAD', 'GET'].some(method => failure.includes(`${method} request to ${manifest}: 429 Too Many Requests`))) return null;
  const alternate = primary.replace('public.ecr.aws/docker/library/', 'docker.io/library/');
  return dockerfile.replaceAll(NODE_BASE, (_line, _image, stage) => `FROM ${alternate} AS ${stage}`);
}

function build(tag, dockerfile) {
  return new Promise((done, reject) => {
    const errors = [];
    const child = spawn('docker', ['build', '--progress=plain', '-t', tag, '-f', dockerfile, '.'],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    for (const [stream, output] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      createInterface({ input: stream }).on('line', line => {
        output.write(line + '\n');
        if (line.startsWith('ERROR: failed to build:')) errors.push(line);
      });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => done({ code, signal, errors }));
  });
}

async function main() {
  const [tag, input] = process.argv.slice(2);
  if (!['builtiz-api:ci', 'builtiz-video-tests:ci'].includes(tag) || !input ||
      !process.env.RUNNER_TEMP || !process.env.GITHUB_OUTPUT) {
    throw Error('Run the CI image helper with an image tag, Dockerfile and runner output paths.');
  }
  let dockerfile = resolve(input);
  let result = await build(tag, dockerfile);
  if (result.code !== 0 && !result.signal && result.errors.length === 1) {
    const alternate = fallbackFor(readFileSync(dockerfile, 'utf8'), result.errors[0]);
    if (alternate) {
      console.log('ECR rate-limited the pinned Node manifest. Retrying once using the same digest on Docker Hub.');
      dockerfile = join(mkdtempSync(join(process.env.RUNNER_TEMP, 'builtiz-ci-image-')), 'Dockerfile');
      writeFileSync(dockerfile, alternate, { mode: 0o600 });
      result = await build(tag, dockerfile);
    }
  }
  if (result.code !== 0) {
    process.exitCode = result.code ?? 1;
    return;
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `dockerfile=${dockerfile}\n`);
}

await main();
