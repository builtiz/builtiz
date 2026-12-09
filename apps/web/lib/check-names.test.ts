import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * `scripts/check-names.mjs`, run on a small git repo made for each case. The blocked name is built here reversed, so
 * no line of this file holds it (the check reads this file too).
 */
const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const NAME = [...'natnihC'].reverse().join('');
let root = '';

function run(files: Record<string, string | Buffer>, options: { commitMessage?: string; prTitle?: string } = {}) {
  root = mkdtempSync(join(tmpdir(), 'check-names-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, 'README.md'), 'start\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', options.commitMessage ?? 'change');
  const args = [join(repo, 'scripts/check-names.mjs'), ...(options.commitMessage ? ['--commits', 'HEAD~1..HEAD'] : [])];
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env: { ...process.env, PR_TITLE: options.prTitle ?? '' } });
  return { failed: result.status !== 0, out: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

describe('the name check', () => {
  it('passes a repo that names no one', () => {
    expect(run({ 'docs/a.md': 'The founder decided.\n' }).failed).toBe(false);
  });

  it('finds the name in any case, in text and in a path, and says where', () => {
    const result = run({ 'docs/a.md': `one\nasked ${NAME.toUpperCase()} today\n`, [`docs/${NAME.toLowerCase()}-notes.md`]: 'x\n' });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('docs/a.md:2');
    expect(result.out).toContain('(its path)');
  });

  it('skips only third-party licence texts: notice.tsx and a licence-looking code file are read', () => {
    const skipped = run({ LICENSE: `Copyright ${NAME}\n`, 'COPYING.txt': `${NAME}\n`, 'vendor/licenses/lib/NOTICE.md': `${NAME}\n` });
    expect(skipped.failed).toBe(false);
    for (const file of ['apps/web/components/notice.tsx', 'docs/LICENSE.ts', 'docs/NOTICE']) {
      const result = run({ [file]: `// by ${NAME}\n` });
      expect(result.failed, file).toBe(true);
      expect(result.out).toContain(file);
    }
  });

  it("finds it in an image's metadata and in UTF-16 text", () => {
    // A PNG's signature, then an XMP packet naming its author, as an editor writes it.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), Buffer.from(`<dc:creator>${NAME}</dc:creator>`)]);
    expect(run({ 'public/a.png': png }).out).toContain('public/a.png:its bytes');
    const utf16 = Buffer.from(`﻿by ${NAME}\n`, 'utf16le');
    expect(run({ 'docs/u.txt': utf16 }).failed).toBe(true);
  });

  it("with --commits, reads the commits' messages, and the pull request's title from PR_TITLE", () => {
    const message = run({}, { commitMessage: `Fix what ${NAME} found` });
    expect(message.failed).toBe(true);
    expect(message.out).toContain('(its message)');
    const title = run({}, { commitMessage: 'A clean message', prTitle: `For ${NAME}` });
    expect(title.failed).toBe(true);
    expect(title.out).toContain('the pull request title');
    expect(run({}, { commitMessage: 'A clean message', prTitle: 'A clean title' }).failed).toBe(false);
  });
});
