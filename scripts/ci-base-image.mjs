#!/usr/bin/env node
// CI and the release workflow only. Downloads the pinned base that both Dockerfiles are built on, before anything is
// built or tested. AWS's registry limits what GitHub's shared machines may download, and it failed 9 of 41 self-host
// runs on 30 and 31 Dec 2026 ("toomanyrequests: Data limit exceeded"). Docker Hub has the same image under the same
// digest, so what is downloaded is the same whichever answers, and Docker refuses anything else.
//
// Where Docker Hub answered, the Dockerfiles in this checkout name it from here on, so that the builds find the image
// already on this machine. Only this download is tried again: a build or a test that fails stays failed.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const DOCKERFILES = ['Dockerfile', 'Dockerfile.web'];
const AWS = 'public.ecr.aws/docker/library/';
const HUB = 'docker.io/library/';
/** Seconds before each round. A round asks both registries. */
export const WAITS = [0, 20, 60];
const BUSY = /toomanyrequests|too many requests|\b429\b|\b50[0-4]\b|timeout|timed out|deadline exceeded|connection re(set|fused)|no such host|unexpected EOF/i;

/** The one pinned base of every stage in these Dockerfiles. */
export function baseOf(dockerfiles) {
  const all = dockerfiles.flatMap((text) => [...text.matchAll(/^FROM (\S+)/gm)].map((match) => match[1]));
  const [base] = all;
  if (!base || all.some((one) => one !== base)) throw new Error('The Dockerfiles are not all built on one base.');
  if (!base.startsWith(AWS) || !/@sha256:[0-9a-f]{64}$/.test(base)) throw new Error(`The base is not a pinned image from ${AWS}: ${base}`);
  return base;
}

/** Answers the name the base was downloaded under. `pull` answers undefined once it has the image, or else what went wrong. */
export async function download(base, pull, wait = (seconds) => sleep(seconds * 1000)) {
  for (const seconds of WAITS) {
    if (seconds > 0) {
      console.log(`Both registries are busy. Trying again in ${seconds} seconds.`);
      await wait(seconds);
    }
    for (const name of [base, base.replace(AWS, HUB)]) {
      const wrong = await pull(name);
      if (wrong === undefined) return name;
      console.log(`Could not download ${name}: ${wrong.trim()}`);
      if (!BUSY.test(wrong)) throw new Error('That is not a busy registry, so it is not tried again.');
    }
  }
  throw new Error(`Neither registry gave the base image in ${WAITS.length} rounds. Nothing was built.`);
}

function dockerPull(name) {
  const { status, stderr, error } = spawnSync('docker', ['pull', '--quiet', name], { encoding: 'utf8', timeout: 120_000 });
  if (status === 0) return undefined;
  return error?.code === 'ETIMEDOUT' ? 'timed out after 120 seconds' : stderr || String(error ?? `docker pull ended with ${status}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.env.CI !== 'true') throw new Error('This changes the Dockerfiles in the checkout, so it runs in CI only.');
    const texts = DOCKERFILES.map((name) => readFileSync(name, 'utf8'));
    const base = baseOf(texts);
    const name = await download(base, dockerPull);
    if (name !== base) DOCKERFILES.forEach((file, i) => writeFileSync(file, texts[i].replaceAll(base, name)));
    console.log(`The base image is here: ${name}`);
  } catch (error) {
    console.error(`[base image] ${error.message}`);
    process.exit(1);
  }
}
