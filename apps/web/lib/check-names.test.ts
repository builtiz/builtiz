import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * `scripts/check-names.mjs`, run on a small git repo made for each case. The blocked word here is made up: the real
 * ones are in no file (docs/public-repo.md). Each case sets the environment itself, so a run inside CI, or on a machine
 * that has the real words set, reads the same.
 */
const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const NAME = 'Quillfeather';
let root = '';

type Options = {
  commitMessage?: string;
  prTitle?: string;
  /** BLOCKED_NAMES as the check gets it; null leaves it unset. */
  names?: string | null;
  /** The lines of an untracked `.check-names.local` at the repo's root. */
  localFile?: string;
  /** Run as GitHub Actions does. */
  ci?: boolean;
  /** Run as a pull request from a fork does (true), or as any other CI run does (false). */
  fork?: boolean;
  /** The script's path, when it is not the repo's own. */
  script?: string;
  /** Tracked links: the path of each, and the text it points at (which need not exist). */
  links?: Record<string, string>;
  /** Take every file out of git's list before the run, leaving them on disk. */
  untrackAll?: boolean;
  /** The folder inside the repo to run from, when it is not the root. */
  from?: string;
};

function run(files: Record<string, string | Buffer>, options: Options = {}) {
  root = mkdtempSync(join(tmpdir(), 'check-names-'));
  // A worktree or hook can set GIT_DIR and redirect even git init and commit to the caller's checkout.
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', PATH: process.env.PATH, PR_TITLE: options.prTitle ?? '' };
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, env, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, 'README.md'), 'start\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  for (const [path, target] of Object.entries(options.links ?? {})) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    symlinkSync(target, join(root, path));
  }
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', options.commitMessage ?? 'change');
  if (options.untrackAll) git('rm', '-r', '-q', '--cached', '.');
  // Written after the commit, so it is untracked, as the ignored file is in the real repo.
  if (options.localFile !== undefined) writeFileSync(join(root, '.check-names.local'), options.localFile);
  const names = options.names === undefined ? NAME : options.names;
  if (names !== null) env.BLOCKED_NAMES = names;
  if (options.ci) env.GITHUB_ACTIONS = 'true';
  if (options.fork !== undefined) env.PR_FROM_FORK = String(options.fork);
  const args = [options.script ?? join(repo, 'scripts/check-names.mjs'), ...(options.commitMessage ? ['--commits', 'HEAD~1..HEAD'] : [])];
  const result = spawnSync(process.execPath, args, { cwd: options.from ? join(root, options.from) : root, encoding: 'utf8', env });
  return { failed: result.status !== 0, out: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

describe('the name check', () => {
  it('passes a repo that names no one', () => {
    const result = run({ 'docs/a.md': 'The founder decided.\n' });
    expect(result.failed).toBe(false);
    // It says what it read, so a run that did nothing cannot look like a pass.
    expect(result.out).toContain('check-names: 2 tracked files, none names the founder.');
  });

  it('fails when git lists no files: a check that read nothing is not a pass', () => {
    const result = run({ 'docs/a.md': 'The founder decided.\n' }, { untrackAll: true });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('git lists no tracked files here; the check read nothing.');
  });

  it('reads the whole repo, and the local word file at its root, when run from a folder inside it', () => {
    const files = { 'notes.md': `asked ${NAME} today\n`, 'docs/a.md': 'The founder decided.\n' };
    const result = run(files, { from: 'docs' });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('notes.md:1');
    const local = run(files, { from: 'docs', names: null, localFile: `${NAME}\n` });
    expect(local.failed).toBe(true);
    expect(local.out).toContain('notes.md:1');
  });

  it('reads where a tracked link points, without following it', () => {
    // Git keeps a link as the text it points at, so that text goes public. The targets here do not exist.
    const result = run({}, { links: { 'docs/latest': `../${NAME.toLowerCase()}/notes.md`, 'docs/fine': '../nowhere.md' } });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('docs/latest (where its link points)');
    expect(result.out).not.toContain('docs/fine');
    expect(result.out).not.toMatch(new RegExp(NAME, 'i'));
    expect(run({}, { links: { 'docs/fine': '../nowhere.md' } }).failed).toBe(false);
  });

  it('finds the name in any case, in text and in a path, and says where', () => {
    const result = run({ 'docs/a.md': `one\nasked ${NAME.toUpperCase()} today\n`, [`docs/${NAME.toLowerCase()}-notes.md`]: 'x\n' });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('docs/a.md:2');
    // A path that holds the word is shown with the word struck out: a CI log is public, and GitHub masks only the
    // secret's whole value.
    expect(result.out).toContain('docs/***-notes.md (its path)');
    expect(result.out.toLowerCase()).not.toContain(NAME.toLowerCase());
  });

  it('in CI, asks GitHub to mask each word before it prints anything else', () => {
    const result = run({ 'docs/a.md': 'The founder decided.\n' }, { names: `${NAME},Vandersnoot`, ci: true });
    expect(result.out.startsWith(`::add-mask::${NAME}\n::add-mask::Vandersnoot\n`)).toBe(true);
    expect(run({ 'docs/a.md': 'The founder decided.\n' }).out).not.toContain('::add-mask::');
  });

  it('runs from a folder with a space in its name, and through a link', () => {
    const folder = mkdtempSync(join(tmpdir(), 'check names '));
    try {
      copyFileSync(join(repo, 'scripts/check-names.mjs'), join(folder, 'check-names.mjs'));
      symlinkSync(join(folder, 'check-names.mjs'), join(folder, 'link.mjs'));
      for (const script of ['check-names.mjs', 'link.mjs']) {
        const result = run({ 'docs/a.md': `by ${NAME}\n` }, { script: join(folder, script) });
        expect(result.failed, script).toBe(true);
        expect(result.out).toContain('docs/a.md:1');
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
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

  it('reads several words, and is not fooled by a stray comma, a space or a dot in the list', () => {
    const names = ` ${NAME},, Vandersnoot. ,\n`;
    expect(run({ 'docs/a.md': 'The founder decided. Every line is fine.\n' }, { names }).failed).toBe(false);
    expect(run({ 'docs/a.md': 'by quillfeather\n' }, { names }).failed).toBe(true);
    expect(run({ 'docs/a.md': 'by Vandersnoot.\n' }, { names }).failed).toBe(true);
    // The dot is a dot, not "any letter".
    expect(run({ 'docs/a.md': 'by Vandersnooty\n' }, { names }).failed).toBe(false);
  });

  it('reads the words from .check-names.local, one per line, when BLOCKED_NAMES is not set', () => {
    const localFile = `${NAME}\n\nVandersnoot\n`;
    const result = run({ 'docs/a.md': 'asked vandersnoot today\n' }, { names: null, localFile });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('docs/a.md:1');
    expect(run({ 'docs/a.md': 'The founder decided.\n' }, { names: null, localFile }).failed).toBe(false);
  });

  it('with no words on a local run, says it was skipped and passes', () => {
    for (const names of [null, '', ' , ']) {
      const result = run({ 'docs/a.md': `asked ${NAME} today\n` }, { names });
      expect(result.failed).toBe(false);
      expect(result.out).toContain('check-names: skipped, no blocked names set (BLOCKED_NAMES or .check-names.local).');
      expect(result.out).not.toContain('none names the founder');
    }
  });

  it('with no words in CI, fails: the secret is expected there', () => {
    const result = run({ 'docs/a.md': 'The founder decided.\n' }, { names: '', ci: true });
    expect(result.failed).toBe(true);
    expect(result.out).toContain('check-names: BLOCKED_NAMES is empty in CI; the check cannot run.');
    // An ignored local file does not stand in for the secret in CI.
    const withFile = run({}, { names: null, ci: true, localFile: `${NAME}\n` });
    expect(withFile.failed).toBe(true);
    expect(withFile.out).toContain('BLOCKED_NAMES is empty in CI');
    // What GitHub passes on a push, and on a pull request from this repo.
    expect(run({}, { names: '', ci: true, fork: false }).failed).toBe(true);
  });

  it('with no words in CI on a pull request from a fork, warns and passes', () => {
    const result = run({ 'docs/a.md': 'The founder decided.\n' }, { names: '', ci: true, fork: true });
    expect(result.failed).toBe(false);
    expect(result.out).toContain('::warning::check-names: skipped, no blocked names set');
    // A fork with the words set is still checked.
    expect(run({ 'docs/a.md': `by ${NAME}\n` }, { ci: true, fork: true }).failed).toBe(true);
  });
});
