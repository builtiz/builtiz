// The after-deploy check's judge (scripts/check-deploy.mjs). Pure: no network, no clock.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deploymentOf, judge, WORKER_SETTLE_MS } from './check-deploy.mjs';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);

/** Everything as it is after a good deploy of SHA. */
function healthy() {
  return {
    now: 1_000_000_000,
    apiDeploy: { state: 'success', url: 'https://api.example', at: 1_000_000_000 - 200_000 },
    workerDeploy: { state: 'success', url: null, at: 1_000_000_000 - WORKER_SETTLE_MS },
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

test('a worker live for under 3 minutes keeps it waiting: /api/status may still show the old one', () => {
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
