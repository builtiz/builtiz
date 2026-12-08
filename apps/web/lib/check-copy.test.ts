import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * `pnpm check:copy` (scripts/check-copy.mjs), run on a small copy of the repo: the rules from docs/ui-copy.md and
 * only the files each case writes. Telegram's words ("channel", "bot token") are allowed in its connect form and its
 * refusals only (decided 8 Dec 2026, "Allow, scoped"): by file name and by the refusals object, never by a pattern.
 */
const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
let root = '';

function copyOfRepo(files: Record<string, string>): string {
  root = mkdtempSync(join(tmpdir(), 'check-copy-'));
  mkdirSync(join(root, 'docs'));
  copyFileSync(join(repo, 'docs/ui-copy.md'), join(root, 'docs/ui-copy.md'));
  // The check reads code with the TypeScript compiler the web app installs.
  mkdirSync(join(root, 'apps/web'), { recursive: true });
  copyFileSync(join(repo, 'apps/web/package.json'), join(root, 'apps/web/package.json'));
  symlinkSync(join(repo, 'apps/web/node_modules'), join(root, 'apps/web/node_modules'));
  // The check also reads the network pages' dates (step 6), so the copy holds that file as the repo has it.
  mkdirSync(join(root, 'apps/web/lib'), { recursive: true });
  copyFileSync(join(repo, 'apps/web/lib/site-networks.ts'), join(root, 'apps/web/lib/site-networks.ts'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function check(files: Record<string, string>): { failed: boolean; errors: string[] } {
  const run = spawnSync(process.execPath, [join(repo, 'scripts/check-copy.mjs')], { cwd: copyOfRepo(files), encoding: 'utf8' });
  return { failed: run.status !== 0, errors: run.stdout.split('\n').filter((line) => line.startsWith('error')) };
}

const TELEGRAM_SENTENCE = "export const words = 'Your bot can post in that channel now.';\n";

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = '';
});

describe("Telegram's words in the copy check", () => {
  it('allows them in the connect form and its plain code', () => {
    const result = check({ 'apps/web/lib/telegram-connect.ts': TELEGRAM_SENTENCE, 'apps/web/components/telegram-dialog.tsx': 'export const D = () => <p>Choose a channel for your bot.</p>;\n' });
    expect(result.errors).toEqual([]);
    expect(result.failed).toBe(false);
  });

  it('still refuses them in any other file named telegram-*, in the web app and in the API', () => {
    const result = check({
      'apps/web/lib/telegram-other.ts': TELEGRAM_SENTENCE,
      'apps/web/components/telegram-preview.tsx': 'export const P = () => <p>Choose a channel for your bot.</p>;\n',
      'apps/api/src/telegram-email.ts': TELEGRAM_SENTENCE,
    });
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/telegram-other\.ts/);
    expect(result.errors.join('\n')).toMatch(/telegram-preview\.tsx/);
    expect(result.errors.join('\n')).toMatch(/telegram-email\.ts/);
  });

  it("allows them in the API's Telegram refusals, and nowhere else in that file", () => {
    const controller = [
      "export const TELEGRAM_REFUSALS = { chat: 'Your bot cannot see that channel. Nothing was connected.' };",
      "export const OTHER = 'Your bot can post in that channel now.';",
      '',
    ].join('\n');
    const result = check({ 'apps/api/src/telegram-connect.controller.ts': controller });
    expect(result.failed).toBe(true);
    expect(result.errors.length).toBeGreaterThan(0);
    for (const error of result.errors) expect(error).toMatch(/telegram-connect\.controller\.ts:2:/);
  });

  it('reads an email sentence that leads to a link, so its words are checked too', () => {
    const result = check({ 'apps/api/src/networks/reconnect-email.ts': "export const STEP = 'Reconnect it in Builtiz with its bot token:';\n" });
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/"token" is not a word users see/);
  });
});

describe("Discord's words in the copy check", () => {
  it('refuses a place sentence that names no network, written with the place as a placeholder', () => {
    const result = check({ 'apps/web/lib/place-words.ts': 'export const empty = (place: string) => `Type a name for this ${place}.`;\n' });
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/"channel" is not a word users see/);
  });

  it('allows the same sentence once it names the network, by name or by its placeholder', () => {
    const result = check({
      'apps/web/lib/place-words.ts': [
        "declare const RULES: Record<string, { name: string; place: string }>;",
        'export const empty = (network: string) => { const { name, place } = RULES[network]!; return `Type a name for this ${name} ${place}.`; };',
        'export const other = (network: string) => `Pick the same ${RULES[network]!.place} on ${RULES[network]!.name}.`;',
        "export const said = 'Check the Discord channel there.';",
        '',
      ].join('\n'),
    });
    expect(result.errors).toEqual([]);
  });

  it('counts a placeholder as naming the network only when it holds the network\'s name, never any other name', () => {
    const result = check({ 'apps/web/lib/place-words.ts': 'export const hi = (name: string, place: string) => `Hi ${name}, your ${place} is ready.`;\n' });
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/"channel" is not a word users see/);
    // The same for a quoted Discord label: a person's name does not name Discord.
    const label = check({ 'apps/web/lib/labels.ts': 'export const tip = (name: string) => `${name}, open "Webhooks" in the server settings.`;\n' });
    expect(label.failed).toBe(true);
  });

  it("allows Discord's own labels only in a sentence that names Discord", () => {
    const ok = check({ 'apps/web/lib/labels.ts': 'export const tip = \'Open "Integrations", then "Webhooks", in the Discord server settings.\';\n' });
    expect(ok.errors).toEqual([]);
    const elsewhere = check({ 'apps/web/lib/labels.ts': 'export const tip = \'Open "Integrations", then "Webhooks", in your account settings.\';\n' });
    expect(elsewhere.failed).toBe(true);
  });
});
