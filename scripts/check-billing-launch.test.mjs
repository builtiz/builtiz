import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectHostedRegistration, inspectLaunch, loadSources, rejectsWrongPayer } from './check-billing-launch.mjs';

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


const registration = {
  'web-build-signups': 'open',
  'web-build-billing': 'live',
  'web-runtime-signups': 'open',
  'web-runtime-billing': 'live',
  'api-signups': 'open',
  'api-billing': 'live',
  'api-x-post-caps': 'on',
  'worker-billing': 'live',
  'worker-x-post-caps': 'on',
};

test('hosted registration blocks explicitly declared live modes while the source startup gate is closed', async () => {
  assert.match((await inspectHostedRegistration(sources, registration)).join(' '), /live billing startup/i);
});

test('hosted registration requires Free for a fresh account with no subscription when live billing can start', async () => {
  const ready = { ...sources, readBilling: () => sources.billingFor('live') };
  assert.deepEqual(await inspectHostedRegistration(ready, registration), []);
  const paid = { ...sources.billingFor('live'), planOf: async () => ({ name: 'builder' }) };
  assert.match((await inspectHostedRegistration({ ...ready, readBilling: () => paid }, registration)).join(' '), /Free plan/);
});

test('hosted registration reports every missing, unknown or incompatible declaration without echoing inputs', async () => {
  const input = {
    'web-build-signups': 'closed',
    'web-build-billing': 'live',
    'web-runtime-signups': 'unrecognized-value',
    'web-runtime-billing': 'off',
    'api-signups': 'open',
    'api-billing': 'sandbox',
    'api-x-post-caps': 'on',
    'worker-x-post-caps': 'off',
  };
  const blockers = await inspectHostedRegistration({
    readBilling: () => assert.fail('Invalid declarations should fail before probing startup'),
  }, input);
  for (const option of ['web-build-signups', 'web-runtime-signups', 'web-runtime-billing', 'api-billing', 'worker-billing', 'worker-x-post-caps']) {
    assert.ok(blockers.some((entry) => entry.includes('--' + option)), option);
  }
  assert.match(blockers.find((entry) => entry.includes('--api-billing')), /outside plan limits/);
  assert.doesNotMatch(blockers.find((entry) => entry.includes('--web-runtime-billing')), /outside plan limits/);
  assert.doesNotMatch(blockers.join(' '), /unrecognized-value/);
});

test('hosted registration CLI rejects omitted, duplicate or unknown options without using ambient configuration', () => {
  const cli = fileURLToPath(new URL('check-billing-launch.mjs', import.meta.url));
  for (const args of [[], ['--api-billing=live', '--api-billing=off'], ['--secret-field=must-not-appear']]) {
    const result = spawnSync(process.execPath, [cli, '--hosted-registration', ...args], {
      env: { BILLING: 'live', SIGNUPS: 'open', PADDLE_API_KEY: 'must-not-appear' },
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout + result.stderr, /Blocked:.*hosted registration|Blocked:.*--api-billing/i);
    assert.doesNotMatch(result.stdout + result.stderr, /must-not-appear/);
  }
});

test('hosted registration CLI applies the source gate after accepting explicit declarations', () => {
  const cli = fileURLToPath(new URL('check-billing-launch.mjs', import.meta.url));
  const options = Object.entries(registration).map(([name, value]) => `--${name}=${value}`);
  const result = spawnSync(process.execPath, [cli, '--hosted-registration', ...options], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Blocked: This release refuses live billing startup/);
});

test('hosted registration accepts Free on both services with web checkout off', async () => {
  const free = {
    ...registration,
    'web-build-billing': 'off',
    'web-runtime-billing': 'off',
    'api-billing': 'free',
    'worker-billing': 'free',
  };
  assert.deepEqual(await inspectHostedRegistration(sources, free), []);
  assert.match((await inspectHostedRegistration(sources, { ...free, 'worker-billing': 'off' })).join(' '), /--worker-billing=free/);
  assert.match((await inspectHostedRegistration(sources, { ...free, 'web-runtime-billing': 'live' })).join(' '), /--web-runtime-billing=off/);
});

test('hosted registration CLI identifies a passing Free check as a simulation', () => {
  const cli = fileURLToPath(new URL('check-billing-launch.mjs', import.meta.url));
  const options = Object.entries({
    ...registration,
    'web-build-billing': 'off',
    'web-runtime-billing': 'off',
    'api-billing': 'free',
    'worker-billing': 'free',
  }).map(([name, value]) => `--${name}=${value}`);
  const result = spawnSync(process.execPath, [cli, '--hosted-registration', ...options], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /simulated account/);
  assert.match(result.stdout, /does not verify enrollment in a database/);
});
