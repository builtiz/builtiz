import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

function copyOfRepo(files: Record<string, string>, folder = 'check-copy-'): string {
  root = mkdtempSync(join(tmpdir(), folder));
  mkdirSync(join(root, 'docs'));
  copyFileSync(join(repo, 'docs/ui-copy.md'), join(root, 'docs/ui-copy.md'));
  // The check reads code with the TypeScript compiler the web app installs.
  mkdirSync(join(root, 'apps/web'), { recursive: true });
  copyFileSync(join(repo, 'apps/web/package.json'), join(root, 'apps/web/package.json'));
  symlinkSync(join(repo, 'apps/web/node_modules'), join(root, 'apps/web/node_modules'));
  // The check also reads the network pages' dates (step 6) and the assistants' test days (step 7), so the copy holds
  // those files as the repo has them.
  mkdirSync(join(root, 'apps/web/lib'), { recursive: true });
  copyFileSync(join(repo, 'apps/web/lib/site-networks.ts'), join(root, 'apps/web/lib/site-networks.ts'));
  copyFileSync(join(repo, 'apps/web/lib/site-assistants.ts'), join(root, 'apps/web/lib/site-assistants.ts'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function check(files: Record<string, string>, today?: string, folder?: string): { failed: boolean; errors: string[]; warnings: string[] } {
  const env = { ...process.env, GITHUB_ACTIONS: '', CHECK_COPY_TODAY: today ?? '' };
  const run = spawnSync(process.execPath, [join(repo, 'scripts/check-copy.mjs')], { cwd: copyOfRepo(files, folder), encoding: 'utf8', env });
  const lines = run.stdout.split('\n');
  return { failed: run.status !== 0, errors: lines.filter((line) => line.startsWith('error')), warnings: lines.filter((line) => line.startsWith('warning')) };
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

  it('reads an email in any file by the function that writes it, its button too', () => {
    const long = 'Press this button now to finish';
    const result = check({
      'apps/api/src/assistant-posting.ts': `export function undoEmail() { return writeEmail({ blocks: [button('${long}', at)] }); }\nexport function answer() { return button('${long}', at); }\n`,
      'apps/api/src/sign-in/mailer.ts': "export const emails = { one: () => say('Please verify your address now.') };\n",
      'apps/api/src/restore-settle.ts': "export function restoreEmail() { return say('Please verify your address now.'); }\n",
    });
    expect(result.errors.filter((line) => /assistant-posting\.ts/.test(line))).toHaveLength(1);
    expect(result.errors.join('\n')).toMatch(/assistant-posting\.ts:1.*buttons are 1 to 4 words/);
    expect(result.errors.join('\n')).toMatch(/mailer\.ts/);
    expect(result.errors.join('\n')).toMatch(/restore-settle\.ts/);
  });

  it('reads a file by its place in the repo, never by the folder the repo is in', () => {
    // "email" is allowed 25 words and its own key; a page's rule must hold in a checkout whose folder is named after emails.
    const words = `export const words = '${Array.from({ length: 22 }, () => 'word').join(' ').replace('word', 'Word')}.';\n`;
    expect(check({ 'apps/web/lib/plain.ts': words }, undefined, 'customer-emails-').errors.join('\n')).toMatch(/plain\.ts.*22 words \(limit 20\)/);
    rmSync(root, { recursive: true, force: true });
    expect(check({ 'apps/api/src/late-posts-email.ts': words }, undefined, 'customer-emails-').errors).toEqual([]);
  });

  it('reads an email sentence that leads to a link, so its words are checked too', () => {
    const result = check({ 'apps/api/src/networks/reconnect-email.ts': "export const STEP = 'Reconnect it in Builtiz with its bot token:';\n" });
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/"token" is not a word users see/);
  });
});

describe('an assistant whose name holds a barred word, in the copy check (14 Dec 2026)', () => {
  const GROK_BOT = "export const words = 'Ask Grok Bot to save a draft in Builtiz.';\n";

  it('reads "Grok Bot" as a name on the assistant pages and in the steps Settings shows', () => {
    // The copy holds lib/site-assistants.ts as the repo has it, whose steps name Grok Bot and are read with both keys.
    const result = check({ 'apps/web/lib/site-assistant-pages.ts': GROK_BOT });
    expect(result.errors).toEqual([]);
    expect(result.failed).toBe(false);
  });

  it('still refuses "bot" alone on an assistant page, and "Grok Bot" in any other file', () => {
    const result = check({
      'apps/web/lib/site-assistant-pages.ts': "export const words = 'Ask the bot to save a draft in Builtiz.';\n",
      'apps/web/lib/approvals-words.ts': GROK_BOT,
      'apps/web/components/assistant-row.tsx': 'export const R = () => <p>Grok Bot can save drafts for you.</p>;\n',
    });
    expect(result.failed).toBe(true);
    const errors = result.errors.join('\n');
    expect(errors).toMatch(/site-assistant-pages\.ts:1: "bot"/);
    expect(errors).toMatch(/approvals-words\.ts:1: "Bot"/);
    expect(errors).toMatch(/assistant-row\.tsx:1: "Bot"/);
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

describe('words written in braces and in a question, in the copy check (13 Dec site audit)', () => {
  it("reads a question's q, a sentence in braces, and both sides of a choice", () => {
    for (const code of [
      'export const H = () => <Question q="Which channel is it on?" />;\n',
      "export const H = () => <p>{'Pick a channel to post in.'}</p>;\n",
      "export const H = ({ on }: { on: boolean }) => <Question q={on ? 'Which channel is it on?' : 'Is it on?'} />;\n",
      "export const H = ({ on }: { on: boolean }) => <p>{on && 'Pick a channel to post in.'}</p>;\n",
    ]) {
      const result = check({ 'apps/web/components/home-words.tsx': code });
      expect(result.failed, code).toBe(true);
      expect(result.errors.join('\n'), code).toMatch(/"channel" is not a word users see/);
    }
  });

  it("reads a picture's caption and a fieldset's legend, and words behind an `as`", () => {
    for (const code of [
      'export const H = () => <Shot caption="Pick a channel to post in." />;\n',
      'export const H = () => <Choice legend="Which channel is it on?" />;\n',
      "export const H = () => <p>{'Pick a channel to post in.' as string}</p>;\n",
    ]) {
      const result = check({ 'apps/web/components/home-words.tsx': code });
      expect(result.errors.join('\n'), code).toMatch(/"channel" is not a word users see/);
    }
  });

  it("reads every word of the home page's list and every label in the list of pages, short or not, as they were read in the page", () => {
    const home = "export const HOME_WORDS = { questionsTitle: 'Channel questions', cost: { link: 'See channel plans' }, sample: { rows: [{ state: 'scheduled' }], tryAgain: (network: string) => `Try that channel on ${network}` } } as const;\n";
    const map = "export const pages = [{ href: '/networks', label: 'Channels', all: 'All channels' }];\nconst own = (group: string, title: string) => ({ group, title });\nexport const g = own('legal', 'Channel rules');\n";
    const result = check({ 'apps/web/lib/site-claims.ts': home, 'apps/web/lib/site-map.ts': map });
    expect(result.errors.filter((line) => /"channels?" is not a word users see/i.test(line))).toHaveLength(6);
  });

  it('leaves a value built only from code, which holds no words of its own', () => {
    const result = check({ 'apps/web/components/home-words.tsx': 'export const H = ({ place }: { place: string }) => <p>{`${place[0].toUpperCase()}${place.slice(1)}`}</p>;\n' });
    expect(result.errors).toEqual([]);
  });
});

describe("the assistants' test days in the copy check (step 7)", () => {
  // Its own file, with set days, so a later walk of a real assistant leaves this test as it is.
  const assistants = (claude: string, codex = '2026-12-01') =>
    `export const TEST_GOOD_DAYS = 90;\nexport const TEST_DUE_DAYS = 75;\nexport const ASSISTANTS = [\n  { id: 'claude', name: 'Claude', lastTested: '${claude}' },\n  { id: 'codex', name: 'Codex', lastTested: '${codex}' },\n  { id: 'zed', name: 'Zed', lastTested: null },\n];\n`;
  const about = (result: { warnings: string[] }, name: string) => result.warnings.filter((line) => line.includes(`${name}'s steps`));

  it('warns from day 75 after a test, naming the assistant and when its page goes, and keeps warning once it is hidden; it never fails the check', () => {
    // Tested 12 Dec: day 74 is 24 Feb, day 75 is 25 Feb, hidden from 12 Mar.
    expect(about(check({ 'apps/web/lib/site-assistants.ts': assistants('2026-12-12') }, '2027-02-24'), 'Claude')).toEqual([]);
    const due = check({ 'apps/web/lib/site-assistants.ts': assistants('2026-12-12') }, '2027-02-25');
    expect(due.failed).toBe(false);
    expect(about(due, 'Claude').join('\n')).toMatch(/site-assistants\.ts:4: Claude's steps were last tested 75 days ago \(2026-12-12\), and its page is hidden in 15 days/);
    expect(about(check({ 'apps/web/lib/site-assistants.ts': assistants('2026-12-12') }, '2027-03-12'), 'Claude').join('\n')).toMatch(/and its page is hidden; test them again/);
    // Each assistant on its own line, by name; one never tested is not warned about.
    expect(about(due, 'Codex')).toHaveLength(1);
    expect(about(due, 'Zed')).toEqual([]);
  });

  it('fails on a test day that does not exist, which would hide the page at once without a word', () => {
    const result = check({ 'apps/web/lib/site-assistants.ts': assistants('2026-02-31') }, '2026-12-13');
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/Claude's lastTested '2026-02-31' is not a day/);
  });

  it('fails when it can read no test day, so its warning never goes quiet by finding nothing', () => {
    const result = check({ 'apps/web/lib/site-assistants.ts': 'export const TEST_GOOD_DAYS = 90;\n' });
    expect(result.failed).toBe(true);
    expect(result.errors.join('\n')).toMatch(/step 7 found no TEST_DUE_DAYS/);
  });

  it('refuses a CHECK_COPY_TODAY that is not a day, rather than printing "NaN days"', () => {
    const result = check({}, '2026-13-45');
    expect(result.failed).toBe(true);
  });
});

describe('Assistant settings labels', () => {
  it('keeps the exact quoted labels in the guide and flags those words in general copy', () => {
    const path = 'apps/web/lib/site-assistants.ts';
    const source = readFileSync(join(repo, path), 'utf8');
    const quoted = check({ [path]: source + `
export const tip = 'Choose "Add MCP connector", then "Streamable HTTP".';
export const choice = 'Open "My connectors". Choose "New connector", "Add custom connector", "OAuth2.1" and "Add connector".';
` });
    expect(quoted.errors).toEqual([]);
    const plain = check({ [path]: source + `
export const tip = 'Add a connector with Streamable HTTP.';
` });
    expect(plain.errors.some(line => line.includes('"connector"'))).toBe(true);
    expect(plain.errors.some(line => line.includes('"HTTP"'))).toBe(true);
  });
});
