import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectLaunch, loadSources, rejectsWrongPayer } from './check-billing-launch.mjs';

const sources = await loadSources();

test('the current sandbox cannot be launched by opening the public pricing page alone', async () => {
  const { blockers, warnings } = await inspectLaunch({ ...sources, pricingStatus: () => 'open' });
  assert.ok(blockers.some((entry) => entry.includes('Live startup')));
  assert.ok(blockers.some((entry) => entry.includes('plan route')));
  assert.ok(warnings.some((entry) => entry.includes('unlisted accounts')));
});

test('accepting live at startup alone still leaves checkout closed at both customer entry points', async () => {
  const { blockers } = await inspectLaunch({
    ...sources,
    readBilling: (env) => env.BILLING === 'live' ? sources.billingFor('live') : sources.readBilling(env),
  });
  assert.ok(blockers.some((entry) => entry.includes('Public pricing')));
  assert.ok(blockers.some((entry) => entry.includes('plan route')));
  assert.ok(!blockers.some((entry) => entry.includes('Live startup')));
});

test('a refused event counts only after the worker checked both sides of the customer mismatch', async () => {
  assert.equal(await rejectsWrongPayer(sources), true);
  assert.equal(await rejectsWrongPayer({ ...sources, workBillingEvent: async () => 'refused' }), false);
  assert.equal(await rejectsWrongPayer({ ...sources, workBillingEvent: async () => 'applied' }), false);
  assert.equal(await rejectsWrongPayer({ ...sources, readPaddleEnvelope: () => ({ ok: false }) }), false);
});

test('unexpected inspection failures cannot return an empty blocker list', async () => {
  await assert.rejects(inspectLaunch({ ...sources, PlanController: class {} }), TypeError);
});

test('the CLI refuses this release without configuration and ignores ambient billing values', () => {
  const cli = fileURLToPath(new URL('check-billing-launch.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli], {
    env: { BILLING: 'live', SIGNUPS: 'open', PADDLE_API_KEY: 'must-not-appear' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Blocked: Public pricing/);
  assert.match(result.stdout, /Blocked: Live startup/);
  assert.doesNotMatch(result.stdout + result.stderr, /must-not-appear/);
});
