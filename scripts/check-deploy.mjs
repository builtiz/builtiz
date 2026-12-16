#!/usr/bin/env node
// After a merge into dev: is production running what that commit needs, and is it healthy? (docs/testing.md, rule 2)
//
//   GITHUB_TOKEN=$(gh auth token) node scripts/check-deploy.mjs <commit>
//
// A merge deploys a part only when it changes a file that part is built from (scripts/deploy-paths.mjs), so the
// check first works out, from dev's history, the commit each part should run: the newest one, at or before this
// commit, that changed its files. It needs the full history: a shallow clone is refused with a sentence.
// It waits, up to DEADLINE_MINUTES (20), until all of these hold, and fails loudly if they never do:
// - Render reported a successful deploy of the image's commit for the API, the worker and the video worker
//   (GitHub's deployments);
// - the API answers that commit at /api/healthz, directly and through app.builtiz.com;
// - the web app on Vercel answers its commit (its header x-builtiz-web-commit);
// - builtiz.com is served by that same Vercel deployment (the page's deployment id matches app.builtiz.com's);
// - the API's /api/status says posting works, read at least 4 minutes after Render reported the new worker live:
//   /api/status fails only after 2 minutes without a heartbeat, so an earlier read could still see the old worker's.
// A part deployed anyway from a later commit that changed none of its files passes too: it holds the same code.
// The API's own address comes from Render's deploy record, so no file here names it. Nothing seen is a failure,
// never a pass: a missing commit, header, deployment id or record keeps the check red.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { commitsFor, historyOf } from './deploy-paths.mjs';

export const APP = 'https://app.builtiz.com';
export const SITE = 'https://builtiz.com';
const API_ENV = 'dev - builtiz-api';
const WORKER_ENV = 'dev - builtiz-worker';
const VIDEO_ENV = 'dev - builtiz-video-worker';
/**
 * /api/status calls posting stopped after 120 s without a heartbeat (apps/api/src/status.ts), and the worker beats every
 * 30 s. That Render stops the old worker by the time it reports the new one live is not verified, so two minutes more.
 */
export const WORKER_SETTLE_MS = 240_000;

/**
 * What production should run once `sha` is merged. A merge deploys a part only when it changes a file that part is
 * built from (render.yaml's build filters, Vercel's ignored build step; the list is scripts/deploy-paths.mjs), so
 * after a docs-only merge each part rightly runs an older commit. `image` and `web` list the commits that part may
 * run, newest first: `sha` back to the newest commit that changed its files, which is the one its deploy was made for.
 * `history` is dev's commits from `sha` back with their files (historyOf).
 */
export function wanted(sha, history) {
  const [image, web] = ['image', 'web'].map((target) => commitsFor(target, history));
  if (!image || !web) {
    throw new Error(`The history from ${short(sha)} back ends before a commit that changed the ${image ? 'web app' : 'API'}'s files. The check needs the full history (actions/checkout with fetch-depth: 0).`);
  }
  return { sha, image, web };
}

/**
 * Judges one look at production. Pure, so its tests need no network and no clock. `want` is what `wanted` answers;
 * a bare commit means every part must run exactly that commit.
 * Returns `failed` when waiting cannot help (a deploy Render reported as failed), else `ok` with the problems left.
 */
export function judge(want, seen) {
  const { image, web } = typeof want === 'string' ? { image: [want], web: [want] } : want;
  // The commit the image's deploy was made for. Each service's record is its newest among the commits it may run
  // (look() reads them so), and says which commit it is of.
  const made = image.at(-1);
  const problems = [];
  let failed = false;
  for (const [name, deploy] of [['API', seen.apiDeploy], ['worker', seen.workerDeploy], ['video worker', seen.videoDeploy]]) {
    const deployed = deploy?.commit ?? made;
    if (!deploy) problems.push(`Render has not reported a deploy of ${short(made)} for the ${name} yet.`);
    else if (deploy.state === 'failure' || deploy.state === 'error') {
      failed = true;
      problems.push(`Render reported the ${name}'s deploy of ${short(deployed)} as "${deploy.state}".`);
    } else if (deploy.state !== 'success') problems.push(`The ${name}'s deploy of ${short(deployed)} is "${deploy.state}".`);
  }
  if (seen.workerDeploy?.state === 'success') {
    const since = seen.now - seen.workerDeploy.at;
    if (!(since >= WORKER_SETTLE_MS)) {
      problems.push(`The new worker went live ${Number.isFinite(since) ? `${Math.round(since / 1000)} s` : 'an unknown time'} ago; /api/status is trusted from ${WORKER_SETTLE_MS / 1000} s.`);
    }
  }
  if (seen.appHealth?.error) problems.push(`${APP}/api/healthz did not answer: ${seen.appHealth.error}`);
  else if (seen.appHealth) {
    if (seen.appHealth.status !== 200) problems.push(`${APP}/api/healthz answered ${seen.appHealth.status}.`);
    if (!image.includes(seen.appHealth.apiCommit)) problems.push(`The API (through the web app) runs ${show(seen.appHealth.apiCommit)}, not ${short(made)}.`);
    if (!web.includes(seen.appHealth.webCommit)) problems.push(`The web app runs ${show(seen.appHealth.webCommit)}, not ${short(web.at(-1))}.`);
  } else problems.push(`${APP}/api/healthz was not read.`);
  if (seen.apiHealth?.error) problems.push(`The API's /api/healthz did not answer: ${seen.apiHealth.error}`);
  else if (seen.apiHealth) {
    if (!image.includes(seen.apiHealth.commit)) problems.push(`The API (directly) runs ${show(seen.apiHealth.commit)}, not ${short(made)}.`);
  } else problems.push("The API's own address is not known yet (Render's deploy record holds it), so it was not read.");
  if (seen.apiStatus?.error) problems.push(`The API's /api/status did not answer: ${seen.apiStatus.error}`);
  else if (seen.apiStatus) {
    if (seen.apiStatus.status !== 200 || seen.apiStatus.body?.status !== 'ok') {
      const said = Array.isArray(seen.apiStatus.body?.problems) ? seen.apiStatus.body.problems.join(' ') : '';
      problems.push(`/api/status answered ${seen.apiStatus.status}${said ? `: ${said}` : '.'}`);
    }
  } else problems.push('/api/status was not read.');
  for (const [name, page, host] of [['app.builtiz.com/sign-in', seen.appPage, new URL(APP).host], ['builtiz.com', seen.sitePage, new URL(SITE).host]]) {
    if (!page) problems.push(`${name} was not read.`);
    else if (page.error) problems.push(`${name} did not answer: ${page.error}`);
    else if (page.status !== 200) problems.push(`${name} answered ${page.status}.`);
    else if (page.host !== host) problems.push(`${name} ended on ${page.host ?? 'no host'}, not ${host}.`);
    else if (!page.deployment) problems.push(`${name} shows no Vercel deployment id.`);
  }
  if (seen.appPage?.deployment && seen.sitePage?.deployment && seen.appPage.deployment !== seen.sitePage.deployment) {
    problems.push(`builtiz.com is served by ${seen.sitePage.deployment}, app.builtiz.com by ${seen.appPage.deployment}.`);
  }
  return { ok: problems.length === 0, failed, problems };
}

/** The Vercel deployment id a page carries on its <html> element, or null. */
export function deploymentOf(html) {
  return /data-dpl-id="(dpl_[A-Za-z0-9]+)"/.exec(html ?? '')?.[1] ?? null;
}

const short = (sha) => sha.slice(0, 7);
const show = (commit) => (commit ? short(commit) : 'no commit it will name');

async function get(url, init = {}) {
  try {
    const response = await fetch(url, { ...init, redirect: 'follow', signal: AbortSignal.timeout(15_000) });
    return { response, text: await response.text() };
  } catch (error) {
    return { error: error.cause?.code ?? error.message };
  }
}

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Render's deploy of this commit for one service: its newest state and the service's address. */
async function deployOf(repo, token, sha, environment) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' };
  const list = await get(`https://api.github.com/repos/${repo}/deployments?sha=${sha}&environment=${encodeURIComponent(environment)}&per_page=5`, { headers });
  if (list.error || list.response.status !== 200) throw new Error(`GitHub's deployments did not answer: ${list.error ?? list.response.status}`);
  const deployment = json(list.text)?.[0];
  if (!deployment) return null;
  const statuses = await get(`https://api.github.com/repos/${repo}/deployments/${deployment.id}/statuses?per_page=1`, { headers });
  if (statuses.error || statuses.response.status !== 200) throw new Error(`GitHub's deploy statuses did not answer: ${statuses.error ?? statuses.response.status}`);
  const newest = json(statuses.text)?.[0];
  return newest
    ? { state: newest.state, url: newest.environment_url || null, at: Date.parse(newest.created_at) }
    : { state: 'pending', url: null, at: Number.NaN };
}

/**
 * A service's newest deploy record among the commits it may run (newest first), with the commit it is of; null when
 * none has one. Usually that is the commit its deploy was made for; a deploy made anyway from a later commit that
 * changed none of its files (by hand, say) is read in its place, service by service.
 */
export async function newestDeploy(commits, read) {
  for (const commit of commits) {
    const deploy = await read(commit);
    if (deploy) return { ...deploy, commit };
  }
  return null;
}

async function look(repo, token, want) {
  const [app, appPage, sitePage, apiDeploy, workerDeploy, videoDeploy] = await Promise.all([
    get(`${APP}/api/healthz`),
    get(`${APP}/sign-in`),
    get(`${SITE}/`),
    ...[API_ENV, WORKER_ENV, VIDEO_ENV].map((environment) => newestDeploy(want.image, (commit) => deployOf(repo, token, commit, environment))),
  ]);
  const page = (read) =>
    read.error ? { error: read.error } : { status: read.response.status, host: new URL(read.response.url).host, deployment: deploymentOf(read.text) };
  const seen = {
    now: Date.now(),
    apiDeploy,
    workerDeploy,
    videoDeploy,
    appHealth: app.error
      ? { error: app.error }
      : { status: app.response.status, apiCommit: json(app.text)?.commit ?? null, webCommit: app.response.headers.get('x-builtiz-web-commit') },
    appPage: page(appPage),
    sitePage: page(sitePage),
  };
  if (apiDeploy?.url) {
    const base = apiDeploy.url.replace(/\/+$/, '');
    const [health, status] = await Promise.all([get(`${base}/api/healthz`), get(`${base}/api/status`)]);
    seen.apiHealth = health.error ? { error: health.error } : { commit: json(health.text)?.commit ?? null };
    seen.apiStatus = status.error ? { error: status.error } : { status: status.response.status, body: json(status.text) };
  }
  return seen;
}

function repoOf() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const match = /github\.com[:/]([^/]+\/[^/.]+)(\.git)?$/.exec(remote);
  if (!match) throw new Error(`Cannot tell the GitHub repository from the remote "${remote}". Set GITHUB_REPOSITORY.`);
  return match[1];
}

async function main() {
  const sha = process.argv[2] ?? process.env.GITHUB_SHA;
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) {
    console.error('error    Give the full 40-character commit to check: node scripts/check-deploy.mjs <commit>');
    process.exit(2);
  }
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error('error    GITHUB_TOKEN is not set. Locally: GITHUB_TOKEN=$(gh auth token) node scripts/check-deploy.mjs <commit>');
    process.exit(2);
  }
  const repo = repoOf();
  const minutes = Number(process.env.DEADLINE_MINUTES || 20);
  if (!Number.isFinite(minutes) || minutes < 0) {
    console.error('error    DEADLINE_MINUTES must be a number of minutes, 0 or more.');
    process.exit(2);
  }
  let want;
  try {
    want = wanted(sha, historyOf(sha));
  } catch (error) {
    console.error(`error    ${error.message}`);
    process.exit(2);
  }
  const part = (commits) => (commits.length === 1 ? short(commits[0]) : `${short(commits.at(-1))} (the newest commit that changed its files)`);
  console.log(`want     the API, the worker and the video worker on ${part(want.image)}; the web app on ${part(want.web)}.`);
  const deadline = Date.now() + minutes * 60_000;
  let verdict = { problems: ['Nothing was read.'] };
  for (let round = 1; ; round += 1) {
    try {
      verdict = judge(want, await look(repo, token, want));
    } catch (error) {
      verdict = { ok: false, failed: false, problems: [error.message] };
    }
    if (verdict.ok) {
      console.log(`ok       production runs what ${short(sha)} needs and is healthy: the API, the worker and the video worker deployed from ${short(want.image.at(-1))} or later, the web app and builtiz.com from ${short(want.web.at(-1))} or later, /api/status ok.`);
      return;
    }
    if (verdict.failed || Date.now() >= deadline) break;
    console.log(`waiting  round ${round}: ${verdict.problems[0]}`);
    await new Promise((resolve) => setTimeout(resolve, 20_000));
  }
  console.error(`error    production is not running ${short(sha)} healthy (waited up to ${minutes} minutes):`);
  for (const problem of verdict.problems) console.error(`error    ${problem}`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
