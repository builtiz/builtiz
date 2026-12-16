// The after-deploy check's judge (scripts/check-deploy.mjs). Pure: no network, no clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deploymentOf, judge, newestDeploy, partsOf, supersededBy, wanted, WORKER_SETTLE_MS } from './check-deploy.mjs';
import { historyOf } from './deploy-paths.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);

/** Everything as it is after a good deploy of SHA. */
function healthy() {
  return {
    now: 1_000_000_000,
    apiDeploy: { state: 'success', url: 'https://api.example', at: 1_000_000_000 - 200_000 },
    workerDeploy: { state: 'success', url: null, at: 1_000_000_000 - WORKER_SETTLE_MS },
    videoDeploy: { state: 'success', url: null, at: 1_000_000_000 - 200_000 },
    appHealth: { status: 200, apiCommit: SHA, webCommit: SHA },
    apiHealth: { commit: SHA },
    apiStatus: { status: 200, body: { status: 'ok', problems: [] } },
    appPage: { status: 200, host: 'app.builtiz.com', deployment: 'dpl_one' },
    sitePage: { status: 200, host: 'builtiz.com', deployment: 'dpl_one' },
  };
}

test('passes only when every part runs the commit and posting works', () => {
  assert.deepEqual(judge(SHA, healthy()), { ok: true, failed: false, problems: [] });
});

test('nothing seen is a failure, never a pass', () => {
  const verdict = judge(SHA, {});
  assert.equal(verdict.ok, false);
  assert.ok(verdict.problems.length >= 7, verdict.problems.join('\n'));
});

test('an older commit on the API or the web app keeps it waiting', () => {
  const seen = healthy();
  seen.appHealth.webCommit = OLD;
  seen.apiHealth.commit = OLD;
  const verdict = judge(SHA, seen);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failed, false);
  assert.equal(verdict.problems.length, 2);
});

test('a missing commit header or a null commit is not a match', () => {
  const seen = healthy();
  seen.appHealth.webCommit = null;
  seen.appHealth.apiCommit = null;
  assert.equal(judge(SHA, seen).problems.length, 2);
});

test('a deploy Render reported as failed stops the wait', () => {
  const seen = healthy();
  seen.workerDeploy = { state: 'failure', url: null };
  const verdict = judge(SHA, seen);
  assert.equal(verdict.failed, true);
  assert.match(verdict.problems[0], /worker/);
});

test('a deploy not yet reported or still running keeps it waiting', () => {
  const seen = healthy();
  seen.apiDeploy = { state: 'in_progress', url: 'https://api.example' };
  seen.workerDeploy = null;
  const verdict = judge(SHA, seen);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failed, false);
  assert.equal(verdict.problems.length, 2);
});

test('a worker live for under 4 minutes keeps it waiting: /api/status may still show the old one', () => {
  const seen = healthy();
  seen.workerDeploy.at = seen.now - WORKER_SETTLE_MS + 1;
  const verdict = judge(SHA, seen);
  assert.equal(verdict.ok, false);
  assert.match(verdict.problems[0], /new worker went live/);
  const unknown = healthy();
  unknown.workerDeploy.at = Number.NaN;
  assert.equal(judge(SHA, unknown).ok, false);
});

test('a page that ends on another host is a failure, not a match', () => {
  const seen = healthy();
  seen.appPage.host = 'builtiz.com';
  assert.equal(judge(SHA, seen).problems.length, 1);
});

test('/api/status failing is a failure, with its sentences', () => {
  const seen = healthy();
  seen.apiStatus = { status: 503, body: { status: 'failing', problems: ['Posting has stopped.'] } };
  assert.deepEqual(judge(SHA, seen).problems, ['/api/status answered 503: Posting has stopped.']);
});

test('a host that does not answer is a failure', () => {
  const seen = healthy();
  seen.appHealth = { error: 'ENOTFOUND' };
  seen.sitePage = { error: 'ETIMEDOUT' };
  assert.equal(judge(SHA, seen).problems.length, 2);
});

test('builtiz.com on another deployment, or with no deployment id, is a failure', () => {
  const other = healthy();
  other.sitePage.deployment = 'dpl_two';
  assert.equal(judge(SHA, other).problems.length, 1);
  const none = healthy();
  none.sitePage.deployment = null;
  assert.equal(judge(SHA, none).problems.length, 1);
});

test('reads the deployment id from a page, and none from a page without one', () => {
  assert.equal(deploymentOf('<html data-dpl-id="dpl_EW1mQ5" lang="en">'), 'dpl_EW1mQ5');
  assert.equal(deploymentOf('<html lang="en">'), null);
  assert.equal(deploymentOf(undefined), null);
});

// A merge that changes nothing a service is built from deploys nothing (render.yaml's build filters, Vercel's
// ignored build step). Then each part rightly runs an older commit: the newest one that changed its files.
const DOCS = 'd'.repeat(40);
const MIDDLE = 'e'.repeat(40);

test('after a docs-only merge, the commit each part was last built from is a pass', () => {
  // DOCS and MIDDLE changed no file of the image or the web app; SHA was the last commit that did.
  const want = { sha: DOCS, image: [DOCS, MIDDLE, SHA], web: [DOCS, MIDDLE, SHA] };
  assert.deepEqual(judge(want, healthy()), { ok: true, failed: false, problems: [] });
});

test('each part has its own commit: an API-only merge leaves the web app where it was', () => {
  const want = { sha: DOCS, image: [DOCS], web: [DOCS, SHA] };
  const seen = healthy();
  seen.appHealth.apiCommit = DOCS;
  seen.apiHealth.commit = DOCS;
  assert.equal(judge(want, seen).ok, true);
  // The API still on the older commit is not a pass: its files changed in DOCS.
  const stale = judge(want, healthy());
  assert.equal(stale.ok, false);
  assert.match(stale.problems.join(' '), /The API \(through the web app\) runs aaaaaaa, not ddddddd/);
});

test('a part built anyway from a later commit that changed none of its files is a pass', () => {
  // Vercel builds when in doubt (scripts/vercel-ignore.mjs), so the web app may run MIDDLE or DOCS.
  const want = { sha: DOCS, image: [DOCS, MIDDLE, SHA], web: [DOCS, MIDDLE, SHA] };
  const seen = healthy();
  seen.appHealth.webCommit = MIDDLE;
  assert.equal(judge(want, seen).ok, true);
});

test('a commit older than the last one that changed its files is never a pass', () => {
  const want = { sha: DOCS, image: [DOCS, SHA], web: [DOCS, SHA] };
  const seen = healthy();
  seen.appHealth = { status: 200, apiCommit: OLD, webCommit: OLD };
  seen.apiHealth.commit = OLD;
  const verdict = judge(want, seen);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.problems.length, 3);
  assert.match(verdict.problems.join(' '), /not aaaaaaa/);
});

test('the video worker is one of the deploys: missing, running or failed is not a pass', () => {
  const none = healthy();
  delete none.videoDeploy;
  assert.match(judge(SHA, none).problems.join(' '), /has not reported a deploy of aaaaaaa for the video worker/);
  const failed = healthy();
  failed.videoDeploy.state = 'failure';
  assert.equal(judge(SHA, failed).failed, true);
});

test('each service is judged by its own newest deploy among the commits it may run', () => {
  const want = { sha: DOCS, image: [DOCS, SHA], web: [DOCS, SHA] };
  // The API was deployed by hand at DOCS; the workers stayed on SHA. Both hold the same code.
  const seen = healthy();
  seen.apiDeploy.commit = DOCS;
  seen.workerDeploy.commit = SHA;
  seen.appHealth.apiCommit = DOCS;
  seen.apiHealth.commit = DOCS;
  assert.equal(judge(want, seen).ok, true);
  delete seen.workerDeploy;
  assert.match(judge(want, seen).problems.join(' '), /has not reported a deploy of aaaaaaa for the worker/);
  const failed = healthy();
  failed.videoDeploy = { state: 'failure', commit: DOCS, at: 1 };
  assert.match(judge(want, failed).problems.join(' '), /the video worker's deploy of ddddddd as "failure"/);
});

test('the newest deploy record among the commits a service may run is the one read', async () => {
  const asked = [];
  const records = { [SHA]: { state: 'success', url: null, at: 1 } };
  const read = async (commit) => {
    asked.push(commit);
    return records[commit] ?? null;
  };
  assert.deepEqual(await newestDeploy([DOCS, MIDDLE, SHA], read), { state: 'success', url: null, at: 1, commit: SHA });
  assert.deepEqual(asked, [DOCS, MIDDLE, SHA]);
  assert.equal(await newestDeploy([DOCS], read), null);
});

test('a clone without the full history is refused, never read as if a commit changed every file', () => {
  assert.throws(() => historyOf('HEAD', { shallow: true }), /full history/);
});

test('the commits each part may run come from the files each commit changed', () => {
  const log = [
    { commit: DOCS, files: ['docs/PROGRESS.md', 'README.md'] },
    { commit: MIDDLE, files: ['apps/web/app/page.tsx', 'docs/site-guide.md'] },
    { commit: SHA, files: ['apps/api/src/main.ts'] },
    { commit: OLD, files: ['packages/contracts/src/index.ts'] },
  ];
  assert.deepEqual(wanted(DOCS, log), { sha: DOCS, image: [DOCS, MIDDLE, SHA], web: [DOCS, MIDDLE] });
  assert.deepEqual(wanted(SHA, log.slice(2)), { sha: SHA, image: [SHA], web: [SHA, OLD] });
  // History that ends before a commit that changed its files: unknown, never a guess.
  assert.throws(() => wanted(DOCS, log.slice(0, 1)), /full history/);
});

// With deploys waiting for CI, the check runs in two parts, so no check waits for a deploy that waits for it:
// the web app right after the push (Vercel does not wait), the image when Render reports a deploy.
test('the web part alone: judged without Render, so it never waits for a deploy that waits for checks', () => {
  const seen = { now: 1, appHealth: { status: 200, apiCommit: OLD, webCommit: SHA }, appPage: healthy().appPage, sitePage: healthy().sitePage };
  assert.deepEqual(judge(SHA, seen, ['web']), { ok: true, failed: false, problems: [] });
  seen.appHealth.webCommit = OLD;
  assert.match(judge(SHA, seen, ['web']).problems.join(' '), /The web app runs bbbbbbb/);
  // The API not answering through the web app still leaves the header: only the web commit is judged.
  const down = { now: 1, appHealth: { status: 502, apiCommit: null, webCommit: SHA }, appPage: healthy().appPage, sitePage: healthy().sitePage };
  assert.equal(judge(SHA, down, ['web']).ok, true);
  assert.equal(judge(SHA, { now: 1 }, ['web']).ok, false);
});

test('the image part alone: the web app on an older commit is not its business', () => {
  const seen = healthy();
  seen.appHealth.webCommit = OLD;
  delete seen.appPage;
  delete seen.sitePage;
  assert.deepEqual(judge(SHA, seen, ['image']), { ok: true, failed: false, problems: [] });
  seen.videoDeploy.state = 'failure';
  assert.equal(judge(SHA, seen, ['image']).failed, true);
});

test('with no part named, both are judged', () => {
  const seen = healthy();
  seen.appHealth.webCommit = OLD;
  assert.equal(judge(SHA, seen).ok, false);
});

test('the parts a run is asked for', () => {
  assert.deepEqual(partsOf(['abc']), ['image', 'web']);
  assert.deepEqual(partsOf(['--part', 'web', 'abc']), ['web']);
  assert.deepEqual(partsOf(['abc', '--part=image']), ['image']);
  assert.throws(() => partsOf(['--part', 'api']), /image or web/);
});

test('a newer merge that changed the same part takes the check over; one that did not leaves it', () => {
  const NEWER = 'f'.repeat(40);
  const mine = { sha: SHA, image: [SHA], web: [SHA, OLD] };
  // dev's head changed the image again: production moves on to it, and its own run checks it.
  assert.equal(supersededBy(mine, { sha: NEWER, image: [NEWER], web: [NEWER, SHA, OLD] }, ['image']), NEWER);
  // dev's head is docs on top of this commit: this commit is still what the image should run.
  assert.equal(supersededBy(mine, { sha: DOCS, image: [DOCS, SHA], web: [DOCS, SHA, OLD] }, ['image']), null);
  assert.equal(supersededBy(mine, { sha: NEWER, image: [NEWER], web: [NEWER, SHA, OLD] }, ['web']), null);
  assert.equal(supersededBy(mine, { sha: NEWER, image: [NEWER, SHA], web: [NEWER] }, ['image', 'web']), NEWER);
  assert.equal(supersededBy(mine, mine, ['image', 'web']), null);
});
