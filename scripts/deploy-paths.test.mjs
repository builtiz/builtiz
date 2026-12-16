import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { test } from 'node:test';
import { commitsFor, globPattern, historyOf, isShallow, IGNORED, pathsFor, REPO_ROOT, TARGETS, touches, withDependencies, workspacePackages } from './deploy-paths.mjs';

const read = (path) => readFileSync(join(REPO_ROOT, path), 'utf8');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
const packages = workspacePackages();

test('a glob reads as Render reads it', () => {
  assert.equal(globPattern('apps/api/**').test('apps/api/src/deep/file.ts'), true);
  assert.equal(globPattern('apps/api/**').test('apps/api-old/file.ts'), false);
  assert.equal(globPattern('**/*.md').test('README.md'), true);
  assert.equal(globPattern('**/*.md').test('docs/deep/note.md'), true);
  assert.equal(globPattern('**/*.md').test('docs/note.mdx'), false);
  assert.equal(globPattern('*.json').test('apps/api/package.json'), false);
  assert.equal(globPattern('.pnpmfile.cjs').test('xpnpmfile.cjs'), false);
});

test('a package brings the packages it depends on, and theirs', () => {
  const fake = new Map([
    ['app', { dir: 'apps/app', deps: ['a'] }],
    ['a', { dir: 'packages/a', deps: ['b'] }],
    ['b', { dir: 'packages/b', deps: ['a'] }],
    ['other', { dir: 'packages/other', deps: [] }],
  ]);
  assert.deepEqual(withDependencies(fake, 'app'), ['a', 'app', 'b']);
  assert.deepEqual(pathsFor('image', new Map([['@builtiz/api', { dir: 'apps/api', deps: ['x'] }], ['x', { dir: 'packages/x', deps: [] }]])).slice(0, 2), [
    'apps/api/**',
    'packages/x/**',
  ]);
  assert.throws(() => withDependencies(fake, 'missing'), /No workspace package/);
});

test('a docs-only change touches nothing; code touches what is built from it', () => {
  for (const file of ['docs/architecture.md', 'README.md', 'CLAUDE.md', 'apps/api/CLAUDE.md', 'apps/web/PRODUCT.md', 'reviews/audit.md', 'reviews/shot.png', '.github/workflows/ci.yml', 'scripts/check-deploy.mjs', 'docs/brief.png']) {
    assert.equal(touches('image', file), false, `image: ${file}`);
    assert.equal(touches('web', file), false, `web: ${file}`);
  }
  const expected = {
    'apps/api/src/main.ts': [true, false],
    'apps/api/test/posts.test.ts': [true, false],
    'packages/db/migrations/0038_x.sql': [true, false],
    'packages/queue/src/index.ts': [true, false],
    'packages/analytics/src/index.ts': [true, false],
    'packages/contracts/src/index.ts': [true, true],
    'packages/connectors/src/rules.ts': [true, true],
    'apps/web/app/page.tsx': [false, true],
    'apps/web/vercel.json': [false, true],
    'apps/e2e/tests/x.spec.ts': [false, false],
    'pnpm-lock.yaml': [true, true],
    'package.json': [true, true],
    '.pnpmfile.cjs': [true, true],
    'tsconfig.base.json': [true, true],
    Dockerfile: [true, false],
    'render.yaml': [true, false],
    'certs/supabase-ca.crt': [true, false],
    '.nvmrc': [false, true],
  };
  for (const [file, [image, web]] of Object.entries(expected)) {
    assert.equal(touches('image', file), image, `image: ${file}`);
    assert.equal(touches('web', file), web, `web: ${file}`);
  }
});

/** The lines under one service's `buildFilter:` key, as { paths, ignoredPaths }. */
function buildFilterOf(yaml, service) {
  const lines = yaml.split('\n');
  const from = lines.findIndex((line, index) => index > 0 && line.trim() === `name: ${service}` && /^  - type:/.test(lines[index - 1]));
  assert.notEqual(from, -1, `render.yaml has no service named ${service}`);
  const end = lines.findIndex((line, index) => index > from && /^  - type:/.test(line));
  const block = lines.slice(from, end === -1 ? lines.length : end);
  const at = block.findIndex((line) => /^    buildFilter:\s*$/.test(line));
  assert.notEqual(at, -1, `render.yaml: ${service} has no buildFilter`);
  const filter = { paths: [], ignoredPaths: [] };
  let list = null;
  for (const line of block.slice(at + 1)) {
    if (/^\s*#/.test(line)) continue;
    const key = /^      (paths|ignoredPaths):\s*$/.exec(line);
    const item = /^        - ["']?([^"'#]+?)["']?\s*(#.*)?$/.exec(line);
    if (key) list = filter[key[1]];
    else if (item && list) list.push(item[1]);
    else break;
  }
  return filter;
}

test("render.yaml's build filters are the derived list, on every service", () => {
  const yaml = read('render.yaml');
  const names = [...yaml.matchAll(/^    name: (\S+)$/gm)].map((match) => match[1]);
  assert.deepEqual(names.sort(), [...TARGETS.image.services].sort(), 'every service in render.yaml is one the image target names');
  for (const service of TARGETS.image.services) {
    const filter = buildFilterOf(yaml, service);
    assert.deepEqual(filter.paths, pathsFor('image'), `${service}: paths`);
    assert.deepEqual(filter.ignoredPaths, IGNORED, `${service}: ignoredPaths`);
  }
});

test('every service in render.yaml is built from the one Dockerfile', () => {
  const yaml = read('render.yaml');
  assert.equal([...yaml.matchAll(/^    dockerfilePath: (\S+)$/gm)].every((match) => match[1] === './Dockerfile'), true);
  assert.equal([...yaml.matchAll(/^    dockerfilePath:/gm)].length, TARGETS.image.services.length);
  assert.equal(/^\s+(rootDir|dockerContext):/m.test(yaml), false, 'a root folder or build context of its own changes what a service is built from');
});

test("everything the Dockerfile copies from the repo is in the image's paths", () => {
  const sources = [];
  for (const line of read('Dockerfile').split('\n')) {
    const copy = /^\s*(?:COPY|ADD)\s+(.*)$/i.exec(line);
    if (!copy || /--from=/.test(copy[1])) continue;
    const parts = copy[1].split(/\s+/).filter((part) => !part.startsWith('--'));
    sources.push(...parts.slice(0, -1));
  }
  assert.ok(sources.length >= 8, 'the Dockerfile copies from the repo');
  for (const source of sources) {
    // "COPY . ." takes the whole repo; the build then reads only what `pnpm --filter @builtiz/api...` builds.
    if (source === '.') continue;
    const files = tracked.filter((file) => file === source || file.startsWith(`${source.replace(/\/$/, '')}/`));
    assert.ok(files.length > 0, `the Dockerfile copies ${source}, which git does not track`);
    for (const file of files) {
      if (IGNORED.some((glob) => globPattern(glob).test(file))) continue;
      assert.equal(touches('image', file), true, `the Dockerfile copies ${file}, which the image's paths leave out`);
    }
  }
  assert.match(read('Dockerfile'), /pnpm --filter @builtiz\/api\.\.\. run build/, 'the image builds the API and what it depends on, as the paths assume');
});

/** The source files of a target's packages: what its build compiles or bundles. */
function sourcesOf(target) {
  const dirs = withDependencies(packages, TARGETS[target].package).map((name) => packages.get(name).dir);
  return tracked.filter((file) => dirs.some((dir) => file.startsWith(`${dir}/`)) && /\.(ts|tsx|mts|mjs|cjs|js|jsx|json|css)$/.test(file) && !/node_modules/.test(file));
}

for (const target of Object.keys(TARGETS)) {
  test(`${target}: every workspace package its code imports is one of its paths`, () => {
    const names = new Set(withDependencies(packages, TARGETS[target].package));
    for (const file of sourcesOf(target)) {
      if (!/\.(ts|tsx|mts|mjs|cjs|js|jsx)$/.test(file)) continue;
      for (const match of read(file).matchAll(/['"](@builtiz\/[a-z0-9-]+)(?:\/[^'"]*)?['"]/g)) {
        assert.equal(names.has(match[1]), true, `${file} imports ${match[1]}, which ${TARGETS[target].package} does not depend on: its changes would not deploy`);
      }
    }
  });

  test(`${target}: every path that leaves a package lands on one of its paths`, () => {
    let checked = 0;
    for (const file of sourcesOf(target)) {
      const text = read(file);
      const found = /\.json$/.test(file)
        ? [...text.matchAll(/"((?:\.\.\/)+[^"]*)"/g)]
        : [...text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|new URL\(\s*)['"]((?:\.\.\/)+[^'"]*)['"]/g)];
      for (const match of found) {
        const resolved = normalize(join(dirname(file), match[1])).replace(/\\/g, '/');
        const own = packages.get([...packages.keys()].find((name) => file.startsWith(`${packages.get(name).dir}/`))).dir;
        if (resolved === own || resolved.startsWith(`${own}/`)) continue;
        checked += 1;
        const hits = tracked.filter((path) => path === resolved || path.startsWith(`${resolved}/`) || path.startsWith(`${resolved}.`));
        // A path to nothing tracked is a build output (dist) or a folder made at run time: no source to deploy.
        for (const hit of hits) {
          if (IGNORED.some((glob) => globPattern(glob).test(hit))) continue;
          assert.equal(touches(target, hit), true, `${file} reaches ${hit}, which the ${target}'s paths leave out`);
        }
      }
    }
    assert.ok(checked > 0, 'at least one file reaches outside its package (tsconfig.base.json), so the check saw something');
  });

  test(`${target}: no build reads a Markdown file, so ignoring them all is safe`, () => {
    for (const file of sourcesOf(target)) {
      if (!/\.(ts|tsx|mts|mjs|cjs|js|jsx)$/.test(file) || /\.test\.|\/test\/|\/tests\//.test(file)) continue;
      const code = read(file).split('\n').filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line)).join('\n');
      assert.equal(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|readFile(?:Sync)?\s*\(\s*|new URL\(\s*)['"`][^'"`\n]*\.mdx?['"`]/.test(code), false, `${file} reads a Markdown file: IGNORED would keep its change from deploying`);
    }
  });
}

test("the web app's ignored build step is the script, run from apps/web", () => {
  const vercel = JSON.parse(read('apps/web/vercel.json'));
  assert.equal(vercel.ignoreCommand, 'node ../../scripts/vercel-ignore.mjs');
});

test('the commits a target may run: back to the newest one that changed its files', (t) => {
  // CI's checkout holds one commit; the After deploy workflow fetches them all. Skipped out loud, never passed blind.
  if (isShallow()) return t.skip('this clone is shallow: no history to read');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  for (const target of Object.keys(TARGETS)) {
    const commits = commitsFor(target, historyOf(head));
    assert.ok(commits, `${target}: a commit within reach changed its files`);
    assert.equal(commits[0], head);
    const last = commits.at(-1);
    const files = execFileSync('git', ['show', '-m', '--first-parent', '--no-renames', '--name-only', '--format=', last], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    assert.equal(files.some((file) => touches(target, file)), true, `${target}: ${last} changed one of its files`);
    for (const commit of commits.slice(0, -1)) {
      const between = execFileSync('git', ['show', '-m', '--first-parent', '--no-renames', '--name-only', '--format=', commit], { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
      assert.equal(between.some((file) => touches(target, file)), false, `${target}: ${commit} changed none of its files`);
    }
  }
});

test('a clone cut short is refused', () => {
  assert.throws(() => historyOf('HEAD', { shallow: true }), /full history/);
});

test('deploys wait for CI: every service deploys after the checks pass, and the After deploy check is not one of them', () => {
  const yaml = read('render.yaml');
  assert.equal([...yaml.matchAll(/^    autoDeployTrigger: checksPass\s*(#.*)?$/gm)].length, TARGETS.image.services.length, 'each service in render.yaml waits for the checks');
  assert.equal(/^\s+autoDeploy:/m.test(yaml), false, 'the older autoDeploy field is not used beside it');
  // Render waits for every check on the merged commit. A check that itself waits for the deploy would never end,
  // so the After deploy workflow must not start on the push: it starts when CI has finished.
  const after = read('.github/workflows/after-deploy.yml');
  const on = after.slice(after.indexOf('\non:'), after.indexOf('\npermissions:'));
  assert.equal(/^\s+push:/m.test(on), false, 'after-deploy.yml does not start on a push');
  assert.match(on, /workflow_run:\s*\n\s+workflows: \[CI\]\s*\n\s+types: \[completed\]/);
  // And no other workflow starts on a push to dev but CI: its checks are the ones Render waits for.
  for (const file of tracked.filter((path) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) && !path.endsWith('/ci.yml'))) {
    const text = read(file);
    const triggers = text.slice(text.indexOf('\non:'), text.search(/\n(permissions|concurrency|jobs|env):/));
    assert.equal(/^\s+push:/m.test(triggers), false, `${file} starts on a push, so Render would wait for it too`);
  }
});
