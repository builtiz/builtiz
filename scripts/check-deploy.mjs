#!/usr/bin/env node
// After a merge into dev: is production running that commit, and is it healthy? (docs/testing.md, rule 2)
//
//   GITHUB_TOKEN=$(gh auth token) node scripts/check-deploy.mjs <commit>
//
// It waits, up to DEADLINE_MINUTES (20), until all of these hold, and fails loudly if they never do:
// - Render reported a successful deploy of this commit for the API and for the worker (GitHub's deployments);
// - the API answers this commit at /api/healthz, directly and through app.builtiz.com;
// - the web app on Vercel answers this commit (its header x-builtiz-web-commit);
// - builtiz.com is served by that same Vercel deployment (the page's deployment id matches app.builtiz.com's);
// - the API's /api/status says posting works, read at least 4 minutes after Render reported the new worker live:
//   /api/status fails only after 2 minutes without a heartbeat, so an earlier read could still see the old worker's.
// The API's own address comes from Render's deploy record, so no file here names it. Nothing seen is a failure,
// never a pass: a missing commit, header, deployment id or record keeps the check red.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const APP = 'https://app.builtiz.com';
export const SITE = 'https://builtiz.com';
const API_ENV = 'dev - builtiz-api';
const WORKER_ENV = 'dev - builtiz-worker';
/**
 * /api/status calls posting stopped after 120 s without a heartbeat (apps/api/src/status.ts), and the worker beats every
 * 30 s. That Render stops the old worker by the time it reports the new one live is not verified, so two minutes more.
 */
export const WORKER_SETTLE_MS = 240_000;

/**
 * Judges one look at production. Pure, so its tests need no network and no clock.
 * Returns `failed` when waiting cannot help (a deploy Render reported as failed), else `ok` with the problems left.
 */
export function judge(sha, seen) {
  const problems = [];
  let failed = false;
  for (const [name, deploy] of [['API', seen.apiDeploy], ['worker', seen.workerDeploy]]) {
    if (!deploy) problems.push(`Render has not reported a deploy of ${short(sha)} for the ${name} yet.`);
    else if (deploy.state === 'failure' || deploy.state === 'error') {
      failed = true;
      problems.push(`Render reported the ${name}'s deploy of ${short(sha)} as "${deploy.state}".`);
    } else if (deploy.state !== 'success') problems.push(`The ${name}'s deploy of ${short(sha)} is "${deploy.state}".`);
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
    if (seen.appHealth.apiCommit !== sha) problems.push(`The API (through the web app) runs ${show(seen.appHealth.apiCommit)}, not ${short(sha)}.`);
    if (seen.appHealth.webCommit !== sha) problems.push(`The web app runs ${show(seen.appHealth.webCommit)}, not ${short(sha)}.`);
  } else problems.push(`${APP}/api/healthz was not read.`);
  if (seen.apiHealth?.error) problems.push(`The API's /api/healthz did not answer: ${seen.apiHealth.error}`);
  else if (seen.apiHealth) {
    if (seen.apiHealth.commit !== sha) problems.push(`The API (directly) runs ${show(seen.apiHealth.commit)}, not ${short(sha)}.`);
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

async function look(repo, token, sha) {
  const [apiDeploy, workerDeploy, app, appPage, sitePage] = await Promise.all([
    deployOf(repo, token, sha, API_ENV),
    deployOf(repo, token, sha, WORKER_ENV),
    get(`${APP}/api/healthz`),
    get(`${APP}/sign-in`),
    get(`${SITE}/`),
  ]);
  const page = (read) =>
    read.error ? { error: read.error } : { status: read.response.status, host: new URL(read.response.url).host, deployment: deploymentOf(read.text) };
  const seen = {
    now: Date.now(),
    apiDeploy,
    workerDeploy,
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
  const deadline = Date.now() + minutes * 60_000;
  let verdict = { problems: ['Nothing was read.'] };
  for (let round = 1; ; round += 1) {
    try {
      verdict = judge(sha, await look(repo, token, sha));
    } catch (error) {
      verdict = { ok: false, failed: false, problems: [error.message] };
    }
    if (verdict.ok) {
      console.log(`ok       production runs ${short(sha)} and is healthy: API and worker deployed, API, web app and builtiz.com on this commit, /api/status ok.`);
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
