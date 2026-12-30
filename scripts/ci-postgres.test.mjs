import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const start = fileURLToPath(new URL('../.github/actions/test-postgres/start.sh', import.meta.url));
const digest = `sha256:${'a'.repeat(64)}`;
const containerId = 'b'.repeat(64);
const primary = `public.ecr.aws/docker/library/postgres:17@${digest}`;
const mirror = `docker.io/library/postgres:17@${digest}`;

const docker = `#!/bin/bash
set -eu
printf '%s\\t' "$@" >> "$DOCKER_LOG"
printf '\\n' >> "$DOCKER_LOG"
case "$1" in
  pull)
    image=\${!#}
    if [[ "$image" == "$PG_PRIMARY" && "$FAIL_PRIMARY" == 1 ]]; then exit 1; fi
    if [[ "$image" == "$PG_MIRROR" && "$FAIL_MIRROR" == 1 ]]; then exit 1; fi
    [[ "$image" == "$PG_PRIMARY" || "$image" == "$PG_MIRROR" ]]
    ;;
  run)
    if [[ "$FAIL_START" == 1 ]]; then exit 1; fi
    printf '%s\\n' '${containerId}'
    ;;
  exec)
    if [[ "$INTERRUPT_PROBE" == 1 ]]; then kill -TERM "$PPID"; exit 1; fi
    # The output should only be available after a successful query.
    [[ ! -s "$GITHUB_OUTPUT" ]] || exit 2
    attempts=0
    while IFS=$'\\t' read -r command rest; do
      if [[ "$command" == exec ]]; then ((attempts += 1)); fi
    done < "$DOCKER_LOG"
    if ((attempts <= FAIL_PROBES)); then exit 1; fi
    printf '1\\n'
    ;;
  rm|stop|logs) ;;
  *) echo "Unexpected Docker command: $*" >&2; exit 2 ;;
esac
`;

function run(t, { failPrimary = false, failMirror = false, failStart = false, failProbes = 0, database = 'builtiz', mirrorImage = mirror, isolated = false, interruptProbe = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'builtiz-test-postgres-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'docker.log');
  const output = join(dir, 'output');
  writeFileSync(log, '');
  writeFileSync(output, '');
  writeFileSync(join(dir, 'docker'), docker, { mode: 0o755 });
  writeFileSync(join(dir, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  // macOS has no GNU timeout. Its arguments are just relayed to the stub Docker
  // command, and the parent process has its own timeout to catch a hung test.
  writeFileSync(join(dir, 'timeout'), '#!/bin/bash\nwhile [ "$#" -gt 0 ] && [ "$1" != docker ]; do shift; done\n[ "$#" -gt 0 ] || exit 2\nexec "$@"\n', { mode: 0o755 });
  const result = spawnSync('bash', [start], {
    encoding: 'utf8',
    timeout: 15_000,
    env: {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      PG_PRIMARY: primary,
      PG_MIRROR: mirrorImage,
      POSTGRES_DB: database,
      POSTGRES_ISOLATED: String(isolated),
      GITHUB_OUTPUT: output,
      DOCKER_LOG: log,
      FAIL_PRIMARY: String(Number(failPrimary)),
      FAIL_MIRROR: String(Number(failMirror)),
      FAIL_START: String(Number(failStart)),
      FAIL_PROBES: String(failProbes),
      INTERRUPT_PROBE: String(Number(interruptProbe)),
    },
  });
  assert.ifError(result.error);
  const calls = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => line.trimEnd().split('\t'));
  return { result, calls, output: readFileSync(output, 'utf8') };
}

function assertStarted({ result, calls, output }, pulls, image, database, isolated = false) {
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls.filter(args => args[0] === 'pull').map(args => args.at(-1)), pulls);
  const starts = calls.filter(args => args[0] === 'run');
  assert.equal(starts.length, 1);
  assert.ok(starts[0].includes('--pull=never'));
  assert.ok(starts[0].includes('--detach'));
  assert.ok(starts[0].includes('--rm'));
  assert.equal(starts[0].includes('127.0.0.1:5432:5432'), !isolated);
  assert.equal(starts[0].includes('--publish'), !isolated);
  assert.equal(starts[0].includes('--network'), isolated);
  assert.equal(starts[0].includes('none'), isolated);
  assert.ok(starts[0].includes(`POSTGRES_DB=${database}`));
  assert.ok(starts[0].includes('POSTGRES_HOST_AUTH_METHOD=trust'));
  assert.equal(starts[0].at(-1), image);
  const probe = calls.find(args => args[0] === 'exec' && args.includes('psql'));
  assert.ok(probe, 'Wait for PostgreSQL to accept queries');
  assert.ok(probe.includes(containerId));
  assert.ok(probe.includes('psql'));
  assert.ok(probe.includes('127.0.0.1'));
  assert.ok(probe.includes(database));
  assert.ok(probe.some(arg => /SELECT 1/i.test(arg)));
  assert.match(output, new RegExp(`^id=${containerId}$`, 'm'));
}

test('starts the primary pinned image without contacting the mirror', t => {
  assertStarted(run(t), [primary], primary, 'builtiz');
});

test('starts an isolated browser database without a published port', t => {
  assertStarted(run(t, { database: 'postgres', isolated: true }), [primary], primary, 'postgres', true);
});

test('starts the pinned mirror when pulling the primary fails', t => {
  assertStarted(run(t, { failPrimary: true, database: 'postgres' }), [primary, mirror], mirror, 'postgres');
});

test('fails before starting a container when neither registry can serve the image', t => {
  const { result, calls, output } = run(t, { failPrimary: true, failMirror: true });
  assert.notEqual(result.status, 0);
  assert.deepEqual(calls.filter(args => args[0] === 'pull').map(args => args.at(-1)), [primary, mirror]);
  assert.ok(!calls.some(args => args[0] === 'run' || args[0] === 'exec'));
  assert.equal(output, '');
});

test('fails without retrying a registry when PostgreSQL cannot start', t => {
  const { result, calls, output } = run(t, { failStart: true });
  assert.notEqual(result.status, 0);
  assert.deepEqual(calls.filter(args => args[0] === 'pull').map(args => args.at(-1)), [primary]);
  assert.equal(calls.filter(args => args[0] === 'run').length, 1);
  assert.ok(!calls.some(args => args[0] === 'exec'));
  assert.equal(output, '');
});

test('rejects different image digests before contacting either registry', t => {
  const mirrorImage = `docker.io/library/postgres:17@sha256:${'c'.repeat(64)}`;
  const { result, calls, output } = run(t, { mirrorImage });
  assert.notEqual(result.status, 0);
  assert.deepEqual(calls, []);
  assert.equal(output, '');
});

test('waits for a successful query before reporting the container ready', t => {
  const execution = run(t, { failProbes: 1 });
  assertStarted(execution, [primary], primary, 'builtiz');
  assert.equal(execution.calls.filter(args => args[0] === 'exec').length, 2);
  assert.ok(!execution.calls.some(args => args[0] === 'rm'));
});

test('stops after 50 failed queries and removes the unusable container', t => {
  const { result, calls, output } = run(t, { failProbes: 50 });
  assert.notEqual(result.status, 0);
  assert.deepEqual(calls.filter(args => args[0] === 'pull').map(args => args.at(-1)), [primary]);
  assert.equal(calls.filter(args => args[0] === 'run').length, 1);
  assert.equal(calls.filter(args => args[0] === 'exec').length, 50);
  assert.deepEqual(calls.filter(args => args[0] === 'rm'), [['rm', '-f', containerId]]);
  assert.equal(output, '');
});

test('removes its container when interrupted before readiness handoff', t => {
  const { result, calls, output } = run(t, { interruptProbe: true });
  assert.equal(result.status, 143);
  assert.deepEqual(calls.filter(args => args[0] === 'rm'), [['rm', '-f', containerId]]);
  assert.equal(output, '');
});

const isolatedRunner = fileURLToPath(new URL('./ci-e2e-isolated.sh', import.meta.url));

function runIsolated(t, status = 0, cancel = false) {
  const dir = mkdtempSync(join(tmpdir(), 'builtiz-isolated-runner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  const stub = (name, body) => writeFileSync(join(dir, name), '#!/bin/bash\nset -eu\n' + body, { mode: 0o755 });
  stub('docker', 'case "$3" in *NetworkMode*) echo none ;; *State.Pid*) echo 4321 ;; *) exit 2 ;; esac');
  stub('readlink', 'echo "${MOCK_NET:-host}"');
  stub('sudo', 'exec "$@"');
  stub('nsenter', '[[ "$1 $2 $3 $4" == "--target 4321 --net --" ]]; shift 4; export MOCK_NET=isolated; exec "$@"');
  const supervise = '[[ "$1 $2 $3 $4 $5" == "--pid --fork --kill-child=SIGKILL --mount-proc --" ]]; shift 5; ';
  stub('unshare', supervise + (cancel
    ? 'trap \'echo cancelled >> "$CALLS"; exit 143\' TERM; echo ready; while true; do sleep 0.05; done'
    : 'echo supervisor >> "$CALLS"; exec "$@"'));
  stub('ip', 'case "$*" in "-o link show") echo "1: lo: <UP>" ;; "-o -4 addr show dev lo") echo "1: lo inet 127.0.0.1/8 scope host lo" ;; *"route get"*) exit 1 ;; *) exit 2 ;; esac');
  stub('setpriv', '[[ "$3 $4 $5 $6 $7 $8" == "--clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all --pdeathsig=KILL" ]]; shift 8; echo privileges >> "$CALLS"; exec "$@"');
  stub('pnpm', '[[ "$*" == "--filter @builtiz/e2e run e2e --project=billing" ]]; [[ "$E2E_SKIP_BUILD" == 1 && -z "${MOCK_NET:-}" && -z "${CALLS:-}" ]]; exit ' + status);
  const env = { PATH: `${dir}${delimiter}${process.env.PATH}`, RUNNER_TEMP: dir, CONTAINER_ID: containerId, CALLS: calls };
  if (cancel) {
    return new Promise((resolve, reject) => {
      const child = spawn('bash', [isolatedRunner], { env });
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Supervisor did not cancel')); }, 10_000);
      child.once('error', reject);
      child.stdout.once('data', chunk => {
        if (chunk.toString().includes('ready')) child.kill('SIGTERM');
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        try {
          assert.equal(code, 143);
          assert.equal(readFileSync(calls, 'utf8'), 'cancelled\n');
          resolve();
        } catch (error) { reject(error); }
      });
    });
  }
  const result = spawnSync('bash', [isolatedRunner], { encoding: 'utf8', timeout: 15_000, env });
  assert.ifError(result.error);
  assert.equal(readFileSync(calls, 'utf8'), 'supervisor\nprivileges\n');
  return result;
}

test('runs billing through the PID namespace supervisor and drops privileges', t => {
  assert.equal(runIsolated(t).status, 0);
});

test('preserves billing failure status through the namespace supervisor', t => {
  assert.equal(runIsolated(t, 17).status, 17);
});

test('cancellation reaches the namespace supervisor directly', async t => {
  await runIsolated(t, 0, true);
});
