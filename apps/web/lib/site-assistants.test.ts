import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { downloadLabel } from './assistant-step';
import { ACCOUNT_WORDS, accountLine, approvalsHref, ASSISTANT_CAN, ASSISTANT_PAGES, assistantConnectTitle, assistantRows, connectCount, connectWith, connectWords, DRAFT_ANSWER, faqWith, leadCopy, type ConnectStep } from './site-assistant-pages';
import captureList from './site-captures.json';
import { ADDRESS, ASSISTANTS, ASSISTANTS_HREF, ASSISTANTS_WORDS, assistantHref, isShown, pickerChoices, shownAssistants, stepWith, TEST_DUE_DAYS, TEST_GOOD_DAYS, testDue, type Assistant } from './site-assistants';
import { closedLine } from './site-claims';
import { sitemapXml } from './site-crawl';
import { footerGroups, siteMap } from './site-map';
import { SHARED_ROUTES } from './site-host';
import { networkPages } from './site-networks';
import { assistantSeo, SITE_SEO } from './site-seo';

/** One map of pictures.ts, from its declaration to its own closing brace, so a key in a later map cannot answer for it. */
function mapIn(source: string, name: string): string {
  const from = source.indexOf(`export const ${name}: Record`);
  if (from < 0) throw new Error(`pictures.ts has no map named ${name}.`);
  const to = source.indexOf('};', from);
  // Read past its end, a later map would answer for this one: say so, rather than read the rest of the file.
  if (to < 0) throw new Error(`pictures.ts's map ${name} has no closing "};" to read up to.`);
  return source.slice(from, to);
}

/** The name pictures.ts imports a file under (`import approvalsClaudePhone from '…/approvals-claude-phone.webp'`). */
function importName(source: string, file: string): string {
  const found = source.match(new RegExp(`^import (\\w+) from '[^']*/${file.replace(/\./g, '\\.')}';$`, 'm'));
  if (!found) throw new Error(`pictures.ts does not import ${file}.`);
  return found[1]!;
}

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const one = ASSISTANTS[1]!;
const tested = (lastTested: string | null): Assistant => ({ ...one, lastTested });

describe('which assistants are shown', () => {
  it('names no UNTESTED assistant anywhere: no address, no sitemap line, no step in Settings', () => {
    const untested = ASSISTANTS.filter((assistant) => assistant.lastTested === null);
    const sitemap = sitemapXml('https://builtiz.com');
    const choices = pickerChoices(new Date()).map((choice) => choice.id);
    for (const assistant of untested) {
      expect(shownAssistants().map((one) => one.id), assistant.id).not.toContain(assistant.id);
      expect(sitemap, assistant.id).not.toContain(assistantHref(assistant));
      expect(choices, assistant.id).not.toContain(assistant.id);
    }
    // The list itself is drawn only while one is shown.
    expect(sitemap.includes('<loc>https://builtiz.com/assistants</loc>')).toBe(shownAssistants().length > 0);
  });

  it('shows an assistant from one line, its test day, for 90 days counted by the calendar in UTC', () => {
    expect(TEST_GOOD_DAYS).toBe(90);
    expect(isShown(tested('2026-12-08'), day('2026-12-08'))).toBe(true);
    // Day 0 is the test day: 8 Dec to 7 Mar is 90 days, and 8 Mar, the 90th day after, is past it.
    expect(isShown(tested('2026-12-08'), day('2027-03-07'))).toBe(true);
    expect(isShown(tested('2026-12-08'), new Date('2027-03-07T23:59:59Z'))).toBe(true);
    expect(isShown(tested('2026-12-08'), new Date('2027-03-08T00:00:00Z'))).toBe(false);
    expect(isShown(tested('2026-12-08'), day('2027-03-09'))).toBe(false);
    expect(isShown(tested('2026-12-08'), day('2026-12-07'))).toBe(false);
    expect(isShown(tested(null), day('2026-12-08'))).toBe(false);
    expect(isShown(tested('not a day'), day('2026-12-08'))).toBe(false);
    expect(isShown(tested('2026-02-31'), day('2026-03-04'))).toBe(false);
  });

  it('says a test is due again from day 75, 15 days before the page is hidden, and keeps saying it once hidden', () => {
    expect(TEST_DUE_DAYS).toBe(75);
    // Tested 8 Dec: day 74 is 20 Feb, day 75 is 21 Feb.
    expect(testDue(tested('2026-12-08'), day('2027-02-20'))).toBe(false);
    expect(testDue(tested('2026-12-08'), new Date('2027-02-20T23:59:59Z'))).toBe(false);
    expect(testDue(tested('2026-12-08'), day('2027-02-21'))).toBe(true);
    expect(isShown(tested('2026-12-08'), day('2027-02-21'))).toBe(true);
    expect(testDue(tested('2026-12-08'), day('2027-03-08'))).toBe(true);
    expect(testDue(tested('2026-12-08'), day('2026-12-07'))).toBe(false);
    expect(testDue(tested(null), day('2027-06-01'))).toBe(false);
    expect(testDue(tested('2026-02-31'), day('2027-06-01'))).toBe(false);
  });

  it('keeps each test day where pnpm check:copy reads it, so its warning can never go quiet by missing one', () => {
    // scripts/check-copy.mjs step 7 reads `lastTested: 'YYYY-MM-DD'` and the two numbers from this file's source.
    const source = readFileSync(join(__dirname, 'site-assistants.ts'), 'utf8');
    const read = [...source.matchAll(/lastTested:\s*'(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]);
    expect(read).toEqual(ASSISTANTS.flatMap((assistant) => (assistant.lastTested ? [assistant.lastTested] : [])));
    expect(source).toMatch(new RegExp(`export const TEST_DUE_DAYS = ${TEST_DUE_DAYS};`));
    expect(source).toMatch(new RegExp(`export const TEST_GOOD_DAYS = ${TEST_GOOD_DAYS};`));
  });

  it('shows the four the founder tested, in the list\'s order and in Settings: ChatGPT tested 10 Dec 2026 and shown through 9 Mar 2027, Codex (11 Dec) through 10 Mar, Claude Code and Claude (12 Dec) through 11 Mar', () => {
    const four = ['claude', 'claude-code', 'codex', 'chatgpt'];
    expect(shownAssistants(day('2026-12-12')).map((one) => one.id)).toEqual(four);
    expect(pickerChoices(day('2026-12-12')).map((choice) => choice.id)).toEqual(four);
    expect(siteMap(day('2027-03-09')).filter((page) => page.group === 'assistants').map((page) => page.href)).toEqual([ASSISTANTS_HREF, ...four.map((id) => `/assistants/${id}`)]);
    // A test day ahead of the day shown hides the assistant: Claude's and Claude Code's walks were on 12 Dec, Codex's on 11 Dec.
    expect(shownAssistants(day('2026-12-11')).map((one) => one.id)).toEqual(['codex', 'chatgpt']);
    expect(shownAssistants(day('2026-12-10')).map((one) => one.id)).toEqual(['chatgpt']);
    expect(shownAssistants(day('2027-03-10')).map((one) => one.id)).toEqual(['claude', 'claude-code', 'codex']);
    expect(shownAssistants(day('2027-03-11')).map((one) => one.id)).toEqual(['claude', 'claude-code']);
    expect(shownAssistants(day('2027-03-12'))).toEqual([]);
    // The nine not yet tested stay hidden: Grok Build, VS Code, Antigravity, Devin Desktop, Gemini CLI and Zed, and the
    // three added on 14 Dec, Muse Code, Grok Bot and Grok, each until its walk.
    expect(ASSISTANTS.filter((one) => one.lastTested === null).map((one) => one.id)).toEqual(['grok-build', 'vs-code', 'antigravity', 'devin-desktop', 'gemini-cli', 'zed', 'muse-code', 'grok-bot', 'grok']);
  });

  it('draws the list and the page of a shown assistant, and nothing for one that is not', () => {
    const all = [tested('2026-12-08'), { ...ASSISTANTS[0]!, lastTested: null }];
    const drawn = (on: Date) => siteMap(on, { assistants: shownAssistants(on, all) }).filter((page) => page.group === 'assistants').map((page) => page.href);
    expect(drawn(day('2026-12-08'))).toEqual([ASSISTANTS_HREF, '/assistants/claude-code']);
    expect(drawn(day('2027-03-08'))).toEqual([]);
    expect(assistantHref(one)).toBe('/assistants/claude-code');
    expect(SITE_SEO).toHaveProperty([ASSISTANTS_HREF]);
  });
});

describe('the step in Settings', () => {
  it('never offers an untested assistant\'s step: Settings keeps the address to paste', () => {
    const all = [tested('2026-12-08'), { ...ASSISTANTS[0]!, lastTested: null }];
    const choices = pickerChoices(day('2026-12-08'), all);
    expect(choices.map((choice) => choice.id)).toEqual(['claude-code']);
    // One step with Copy (Register 7 Dec 6), the rest under "More steps".
    expect(stepWith(choices[0]!.step, 'https://app.builtiz.com/mcp').copy).toBe('claude mcp add --transport http --scope user builtiz https://app.builtiz.com/mcp');
    expect(choices[0]!.more).toEqual(one.steps);
    expect(pickerChoices(day('2027-06-01'), all)).toEqual([]);
  });

  it('keeps the list of assistants out of the app\'s code: Settings gets the shown ones from its server page', () => {
    const settings = readFileSync(join(__dirname, '..', 'components/settings-assistants.tsx'), 'utf8');
    const page = readFileSync(join(__dirname, '..', 'app/(app)/settings/page.tsx'), 'utf8');
    expect(settings).not.toMatch(/site-assistant/);
    expect(settings).not.toMatch(/new Date\(\)\)/);
    expect(page).not.toMatch(/^'use client'/m);
    expect(page).toContain('pickerChoices(new Date())');
  });

  it('fills Builtiz\'s address into every step that copies it, and leaves no placeholder', () => {
    for (const assistant of ASSISTANTS) {
      for (const step of [assistant.step, ...assistant.steps]) {
        const filled = stepWith(step, 'https://app.builtiz.com/mcp');
        expect(filled.copy ?? '', assistant.id).not.toContain(ADDRESS);
        expect(filled.words, assistant.id).not.toContain(ADDRESS);
      }
      // The first step always carries the address: it is the one Settings shows with Copy.
      expect(assistant.step.copy, assistant.id).toContain(ADDRESS);
    }
  });
});

describe('the footer\'s AI assistants group (Register 10 Dec, 6)', () => {
  it('lists "All assistants", then each shown assistant by name in the list\'s order, and nothing once every test lapsed', () => {
    // Tested on set days, so a later walk leaves this test as it is: Claude Code on 10 Dec, Claude on 12 Dec.
    const tested = ASSISTANTS.filter((one) => one.id === 'claude' || one.id === 'claude-code').map((one) => ({ ...one, lastTested: one.id === 'claude' ? '2026-12-12' : '2026-12-10' }));
    const group = (on: string) => {
      const day = new Date(`${on}T12:00:00Z`);
      return footerGroups(siteMap(day, { assistants: shownAssistants(day, tested) })).find((one) => one.title === 'AI assistants')?.links;
    };
    expect(group('2026-12-12')).toEqual([
      { href: '/assistants', label: 'All assistants' },
      { href: '/assistants/claude', label: 'Claude', mark: { assistant: 'claude' } },
      { href: '/assistants/claude-code', label: 'Claude Code', mark: { assistant: 'claude-code' } },
    ]);
    // Claude Code's 90 days end first.
    expect(group('2027-03-10')?.map((link) => link.label)).toEqual(['All assistants', 'Claude']);
    expect(group('2027-03-12')).toBeUndefined();
  });

  it('links the same pages as the sitemap, so every shown page is one click from the footer (9 Dec, 7)', () => {
    const day = new Date('2026-12-12T12:00:00Z');
    const map = siteMap(day);
    expect(footerGroups(map).find((one) => one.title === 'AI assistants')?.links.map((link) => link.href) ?? []).toEqual(map.filter((page) => page.group === 'assistants').map((page) => page.href));
  });
});

describe('the steps the 9 Dec 2026 tests and the re-checks since showed', () => {
  const steps = (id: string) => {
    const assistant = ASSISTANTS.find((one) => one.id === id)!;
    return [assistant.step.words, ...assistant.steps.map((step) => step.words)].join(' ');
  };
  const words = (id: string) => {
    const assistant = ASSISTANTS.find((one) => one.id === id)!;
    const page = ASSISTANT_PAGES[id]!;
    return [assistant.step.words, ...assistant.steps.map((step) => step.words), ...connectWords(page.connect), ...page.limits, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ');
  };

  it('asks for Codex 0.147 or later in the first step, the one Settings shows: 0.144 failed after Allow', () => {
    const codex = ASSISTANTS.find((one) => one.id === 'codex')!;
    expect(codex.step.words).toContain('codex --version');
    expect(codex.step.words).toContain('0.147 or later');
    expect(words('codex')).not.toMatch(/newest version/);
  });

  it('says only the ChatGPT plan that passed, Plus, and the "Continue to Builtiz" card and ChatGPT\'s own box', () => {
    expect(words('chatgpt')).not.toMatch(/\b(Business|Enterprise|Edu|Pro)\b/);
    expect(words('chatgpt')).toContain('We tested Builtiz on ChatGPT Plus');
    expect(words('chatgpt')).toContain('"Continue to Builtiz"');
    expect(words('chatgpt')).toContain('"Allow ChatGPT to use Builtiz?"');
  });

  it('says what the 10 Dec re-check of ChatGPT showed: its name clash, its "expired" card, "Uninstall", and no "Primary is now connected"', () => {
    // A Builtiz plugin removed earlier keeps its name, so adding it again is refused; "Install plugin" on the old one works.
    expect(words('chatgpt')).toContain('"An app with this name already exists"');
    expect(words('chatgpt')).toContain('"Install plugin"');
    // After a Disconnect in Builtiz, or after posting is turned on for a Drafts-only connection, ChatGPT shows this card.
    expect(words('chatgpt')).toContain('"Your Builtiz connection has expired"');
    expect(words('chatgpt')).toContain('"Reconnect"');
    // ChatGPT flagged its box twice on 10 Dec: Builtiz's wait-for-your-yes request, then words in the test message.
    expect(words('chatgpt')).toContain('"Suspicious Instruction"');
    expect(words('chatgpt')).toContain('In our test, ChatGPT showed this note twice.');
    // Off the main path, also from the 10 Dec walk: a second add under another name reused ChatGPT's sign-in.
    expect(words('chatgpt')).toContain('Builtiz does not open after "Continue to Builtiz".');
    expect(ASSISTANT_PAGES.chatgpt!.disconnect).toContain('"…" beside Builtiz, then "Uninstall"');
    // 9 Dec's "Primary is now connected" did not show on 10 Dec; "Primary" showed on the card that asks to reconnect.
    expect(words('chatgpt')).not.toMatch(/Primary is now connected/);
  });

  it('connects Claude from "Plugins" with "OAuth" and "Sign in when needed", then "Reconnect" from a chat, as the 12 Dec walk did (Register 12 Dec, 9)', () => {
    const claude = ASSISTANTS.find((one) => one.id === 'claude')!;
    // Settings shows only the first step unfolded: without the sign-in choice there, Claude never offers sign-in.
    expect(claude.step.words).toMatch(/^In Claude, open Plugins, press "Add", then "Add custom connector"/);
    expect(claude.step.words).toContain('Under "Sign-in method", choose "OAuth".');
    // Claude's place before 12 Dec, and the sign-in choice it no longer has.
    expect(steps('claude')).not.toMatch(/Customize|"Connectors"|"No sign-in"|Connected to Builtiz/);
    expect(steps('claude')).toContain('Claude shows a card, "Authorization required". Press "Reconnect" on it.');
    // The click that turns on "Sign in when needed", seen on 13 Dec: "…" in "Other options", then its tick box.
    expect(claude.step.words).toContain('In "Other options", press "…", tick "Sign in when needed", and press "Add".');
    // "Couldn't connect" was seen on 9 Dec only: a fix on the page, not a step.
    expect(steps('claude')).not.toContain('"Couldn\'t connect"');
    expect(claude.lastTested).toBe('2026-12-12');
  });

  it('adds Builtiz to Claude Code for all projects and signs in from the shell, as the 12 Dec walk did (Register 12 Dec, 1 and 3)', () => {
    const claudeCode = ASSISTANTS.find((one) => one.id === 'claude-code')!;
    // Settings shows only the first step unfolded: it says the add is for every project, as `--scope user` makes it.
    expect(claudeCode.step.copy).toContain('--scope user');
    expect(claudeCode.step.words).toContain('for all your projects');
    expect(claudeCode.steps[0]!.copy).toBe('claude mcp login builtiz');
    // Nobody types inside Claude Code: /mcp is only a fix, for someone already in it.
    expect(steps('claude-code')).not.toContain('/mcp');
    // The page's steps too: no command, line or printed line of a step sends a person to /mcp.
    const pageSteps = ASSISTANT_PAGES['claude-code']!.connect!.steps.flatMap((step) => [step.line, step.see ?? '', step.prints ?? '', step.kind === 'command' ? step.command : '']);
    expect(pageSteps.join(' ')).not.toContain('/mcp');
    expect(ASSISTANT_PAGES['claude-code']!.connect!.fixes!.map((fix) => fix.todo).join(' ')).toContain('Type `/mcp`, choose builtiz, then "Authenticate".');
  });
});

describe('what every assistant needs before it can be shown', () => {
  it('lists the first six decided on 2 Dec 2026, the four added on 8 Dec and the three on 14 Dec, each at its own address, none shared with the app', () => {
    expect(ASSISTANTS.map((assistant) => assistant.id)).toEqual(['claude', 'claude-code', 'codex', 'grok-build', 'vs-code', 'antigravity', 'chatgpt', 'devin-desktop', 'gemini-cli', 'zed', 'muse-code', 'grok-bot', 'grok']);
    for (const assistant of ASSISTANTS) {
      expect(assistant.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(SHARED_ROUTES.assistants).not.toContain(assistant.id);
    }
  });

  it('has its own picture: Approvals with a draft "From {its name}", taken by the capture job and imported for its page', () => {
    const pictures = readFileSync(join(__dirname, '..', 'app/(site)/site/assistants/[assistant]/pictures.ts'), 'utf8');
    for (const assistant of ASSISTANTS) {
      const capture = (captureList.captures as { id: string; assistant?: string; alt: string }[]).find((one) => one.id === `approvals-${assistant.id}`);
      expect(capture?.assistant, assistant.id).toBe(assistant.name);
      expect(capture?.alt, assistant.id).toContain(`From ${assistant.name}`);
      expect(pictures, assistant.id).toContain(`'${assistant.id}':`);
    }
  });

  it('promises only what Builtiz does: it cannot see the chat, so no page guarantees the yes there', () => {
    // Builtiz tells every assistant to wait for the yes in the chat, but cannot see the chat (the terms; PRODUCT.md).
    // A page names what Builtiz enforces itself: allowed accounts, 10 a day, Unschedule, the emailed Undo.
    const guarantees = [/Builtiz asks/i, /as well as Builtiz/i, /\bonly after\b/i, /Builtiz (schedules|posts|never posts)/i, /Nothing is posted until/i, /^No\. (It|An assistant) (schedules|posts|drafts|saves)/];
    const shared = [...ASSISTANT_CAN, ...Object.values(ACCOUNT_WORDS), ASSISTANTS_WORDS.lead, ...Object.values(ASSISTANTS_WORDS.example), ASSISTANTS_WORDS.asks.q, ASSISTANTS_WORDS.asks.a, SITE_SEO[ASSISTANTS_HREF].title, SITE_SEO[ASSISTANTS_HREF].description];
    const texts: [string, string][] = shared.map((text) => ['shared', text]);
    for (const assistant of ASSISTANTS) {
      const page = ASSISTANT_PAGES[assistant.id]!;
      const seo = assistantSeo(assistant.name);
      for (const text of [page.lead, assistant.step.words, ...assistant.steps.map((step) => step.words), ...connectWords(page.connect), ...page.limits, ...page.prompts, page.disconnect, ...page.faq.flatMap((item) => [item.q, item.a]), seo.title, seo.description]) {
        texts.push([assistant.id, text]);
      }
      // Builtiz keeps no reason for a failed post that an assistant can read.
      expect(page.prompts.join(' '), assistant.id).not.toMatch(/\bwhy\b/i);
    }
    for (const [where, text] of texts) for (const guarantee of guarantees) expect(text, where).not.toMatch(guarantee);
  });

  it('keeps every assistant picture out of public/, so none has an address before its page is shown', () => {
    for (const capture of captureList.captures.filter((one) => one.id.startsWith('approvals-'))) {
      expect(capture.file, capture.id).not.toMatch(/\/public\//);
    }
  });

  it('has its steps from its maker\'s own page, with the day they were read', () => {
    for (const assistant of ASSISTANTS) {
      expect(assistant.source.url, assistant.id).toMatch(/^https:\/\//);
      expect(assistant.source.readOn, assistant.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const step of [assistant.step, ...assistant.steps]) expect(step.words, assistant.id).toMatch(/^[A-Z].*[.?]$/);
    }
  });

  it('has its page written: limits, 3 to 5 prompts, how to disconnect, and 3 questions or more', () => {
    for (const assistant of ASSISTANTS) {
      const page = ASSISTANT_PAGES[assistant.id];
      expect(page, assistant.id).toBeDefined();
      expect(page!.limits.length, assistant.id).toBeGreaterThan(0);
      expect(page!.prompts.length, assistant.id).toBeGreaterThanOrEqual(3);
      expect(page!.prompts.length, assistant.id).toBeLessThanOrEqual(5);
      // 3: Claude's and ChatGPT's plan and phone questions went, as "What {name} needs" says them (Register 13 Dec, 4).
      expect(page!.faq.length, assistant.id).toBeGreaterThanOrEqual(3);
      expect(new Set(page!.faq.map((item) => item.q)).size, assistant.id).toBe(page!.faq.length);
    }
    expect(Object.keys(ASSISTANT_PAGES).sort()).toEqual(ASSISTANTS.map((assistant) => assistant.id).sort());
  });

  it('shares no more than half its runs of 5 words with another assistant page or a network page', () => {
    const runs = (text: string) => {
      const words = text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
      const all = new Set<string>();
      for (let i = 0; i + 5 <= words.length; i += 1) all.add(words.slice(i, i + 5).join(' '));
      return all;
    };
    const assistantText = (assistant: Assistant) => {
      const page = ASSISTANT_PAGES[assistant.id]!;
      return [page.lead, assistant.step.words, ...assistant.steps.map((step) => step.words), ...connectWords(page.connect), ...page.limits, ...page.prompts, page.disconnect, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ');
    };
    const pages = [
      ...ASSISTANTS.map((assistant) => ({ id: assistant.id, runs: runs(assistantText(assistant)) })),
      ...networkPages().map((page) => ({ id: page.slug, runs: runs([...page.steps, ...page.limits, ...page.access, ...page.faq.flatMap((item) => [item.q, item.a])].join(' ')) })),
    ];
    for (const a of pages.slice(0, ASSISTANTS.length)) {
      for (const b of pages) {
        if (a === b) continue;
        const shared = [...a.runs].filter((run) => b.runs.has(run)).length;
        expect(shared / a.runs.size, `${a.id} against ${b.id}`).toBeLessThan(0.5);
      }
    }
  });
});

describe('the steps you copy and see (Register 10 Dec, 9)', () => {
  const chatgpt = ASSISTANTS.find((one) => one.id === 'chatgpt')!;
  const connect = ASSISTANT_PAGES.chatgpt!.connect!;
  const of = <K extends ConnectStep['kind']>(kind: K) => connect.steps.find((step) => step.kind === kind) as Extract<ConnectStep, { kind: K }>;

  it('draws ChatGPT in 3 steps, a menu path with its fields, a button, then Builtiz\'s Allow, and then Try it', () => {
    expect(connect.steps.map((step) => step.kind)).toEqual(['path', 'press', 'allow']);
    expect(of('path').path).toEqual(['Plugins', 'Add', 'Add custom MCP server']);
    expect(of('path').fields.map((field) => field.label)).toEqual(['Icon', 'Name', 'Server URL', 'Authentication']);
    expect(of('path').fields.find((field) => field.label === 'Icon')!.download).toBe('/brand/builtiz-icon.png');
    // Settings offers the same file to download, kept through the address being filled in; /brand answers on every host.
    expect(chatgpt.step.download).toBe('/brand/builtiz-icon.png');
    expect(downloadLabel(chatgpt.step.download!)).toBe(of('path').fields.find((field) => field.label === 'Icon')!.value);
    expect(stepWith(chatgpt.step, 'https://app.builtiz.com/mcp').download).toBe('/brand/builtiz-icon.png');
    expect(pickerChoices(new Date('2026-12-10T12:00:00Z')).find((one) => one.id === 'chatgpt')!.step.download).toBe('/brand/builtiz-icon.png');
    // No other assistant's step offers a file.
    expect(ASSISTANTS.filter((one) => [one.step, ...one.steps].some((step) => step.download)).map((one) => one.id)).toEqual(['chatgpt']);
    // ChatGPT's form takes a PNG of at most 10 KB.
    expect(statSync(new URL('../public/brand/builtiz-icon.png', import.meta.url)).size).toBeLessThanOrEqual(10 * 1024);
    // The one thing to copy is Builtiz's address, as in the first step Settings shows.
    expect(of('path').fields.filter((field) => field.copy).map((field) => field.value)).toEqual([chatgpt.step.copy]);
    expect(of('press').line).toContain('"Continue to Builtiz"');
    expect(of('path').where).toBe("In ChatGPT's left sidebar, open");
    expect(connect.tryIt.prompt).toMatch(/^[A-Z].*[.:"]$/);
  });

  it('names in its menu path, fields and buttons only the labels ChatGPT\'s tested steps name, so the page and Settings agree', () => {
    const tested = [chatgpt.step.words, ...chatgpt.steps.map((step) => step.words)].join(' ');
    const quoted = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    // Every field's label but "Name", which the tested sentence says without quotes; "OAuth" is the Authentication value.
    const fields = of('path').fields.map((field) => field.label).filter((label) => label !== 'Name');
    const labels = [...of('path').path, ...fields, 'OAuth', ...quoted(of('path').line), ...quoted(of('press').line)];
    for (const label of labels) expect(tested, label).toContain(label);
  });

  it('says the Allow choice that lets it schedule, and what choosing it later takes, as the 10 Dec re-check showed', () => {
    expect(of('allow').line).toContain('"Schedule after you confirm in the chat"');
    // Changing the permission later has its own fix, which ends at "Reconnect".
    const draftsOnly = connect.fixes!.find((fix) => fix.happens === 'ChatGPT drafts but does not schedule.')!;
    expect(draftsOnly.todo).toContain('"Drafts only"');
    expect(connect.fixes!.find((fix) => fix.happens.includes('"Your Builtiz connection has expired"'))!.todo).toMatch(/^Press "Reconnect", then Allow in Builtiz\./);
    // ChatGPT's own box has the title of Builtiz's screen: the page says so, and offers the one choice that asks again.
    expect(connect.tryIt.asks).toContain('"Allow ChatGPT to use Builtiz?"');
    expect(connect.tryIt.asks).toContain('the same title as Builtiz\'s screen');
    // One of the two 10 Dec walks showed no box before the draft, so the page does not promise one.
    expect(connect.tryIt.asks).toMatch(/^ChatGPT may /);
    expect(connect.tryIt.asks).not.toContain('Always allow');
  });

  it('says after each step what shows next, as the walks saw it (Register 10 Dec, 10)', () => {
    expect(connect.steps.every((step) => step.see)).toBe(true);
    // The card is what step 1 leads to; step 2 presses it, and its line no longer says the card shows.
    expect(of('path').see).toContain('"Continue to Builtiz"');
    expect(of('press').line).not.toMatch(/shows a card/);
    expect(of('press').see).toContain('"Allow ChatGPT to use Builtiz?"');
    // ChatGPT's toast differed by day ("Primary is now connected" on 9 Dec, "Builtiz plugin installed" on 10 Dec): not quoted.
    expect(of('allow').see).toBe('Back in ChatGPT, Builtiz is listed in Plugins.');
  });

  it('keeps each fact off the main path in one place: the fixes, not also Questions', () => {
    const page = ASSISTANT_PAGES.chatgpt!;
    const faq = page.faq.map((item) => `${item.q} ${item.a}`).join(' ');
    for (const fix of connect.fixes!) {
      const quoted = fix.happens.match(/"[^"]+"/g) ?? [];
      for (const label of quoted) expect(faq, label).not.toContain(label === '"Allow ChatGPT to use Builtiz?"' ? 'In our test' : label);
    }
  });

  it('quotes Builtiz\'s own answer to a new draft, word for word as the API sends it', () => {
    const tools = readFileSync(join(__dirname, '../../api/src/assistant-tools.ts'), 'utf8');
    expect(tools).toContain(`answer(\`${DRAFT_ANSWER} `);
  });

  it('shows Builtiz\'s own Allow screen for each page with these steps, taken by the capture job, kept out of public/', () => {
    const pictures = readFileSync(join(__dirname, '..', 'app/(site)/site/assistants/[assistant]/pictures.ts'), 'utf8');
    const withSteps = ASSISTANTS.filter((one) => ASSISTANT_PAGES[one.id]!.connect);
    for (const assistant of withSteps) {
      const capture = (captureList.captures as { id: string; allow?: string; alt: string; file: string }[]).find((one) => one.id === `allow-${assistant.id}`);
      expect(capture?.allow, assistant.id).toBe(assistant.name);
      expect(capture?.alt, assistant.id).toContain(`Allow ${assistant.name} to use Builtiz?`);
      expect(capture?.file, assistant.id).not.toMatch(/\/public\//);
      expect(existsSync(join(__dirname, '..', '..', '..', capture!.file)), capture!.file).toBe(true);
      // The picture is imported and keyed by the assistant's id, so the page finds it (the page also stops the build without it).
      expect(pictures, assistant.id).toContain(`allow-${assistant.id}.webp`);
      expect(mapIn(pictures, 'ALLOW_PICTURES'), assistant.id).toMatch(new RegExp(`['"]${assistant.id}['"]: ${importName(pictures, `allow-${assistant.id}.webp`)},`));
    }
  });

  it('gives each page with these steps a phone capture of Approvals, so its words can be read at 390 px (the 13 Dec site audit)', () => {
    const pictures = readFileSync(join(__dirname, '..', 'app/(site)/site/assistants/[assistant]/pictures.ts'), 'utf8');
    const withSteps = ASSISTANTS.filter((one) => ASSISTANT_PAGES[one.id]!.connect);
    for (const assistant of withSteps) {
      const capture = (captureList.captures as { id: string; assistant?: string; phone?: boolean; alt: string; file: string }[]).find((one) => one.id === `approvals-${assistant.id}-phone`);
      expect(capture?.assistant, assistant.id).toBe(assistant.name);
      expect(capture?.phone, assistant.id).toBe(true);
      expect(capture?.alt, assistant.id).toContain(`From ${assistant.name}`);
      expect(capture?.file, assistant.id).not.toMatch(/\/public\//);
      expect(existsSync(join(__dirname, '..', '..', '..', capture!.file)), capture!.file).toBe(true);
      expect(pictures, assistant.id).toContain(`approvals-${assistant.id}-phone.webp`);
      // Keyed to the phone capture itself, not the wide one: the page would draw the wide one at half size in silence.
      expect(mapIn(pictures, 'APPROVALS_PHONE_PICTURES'), assistant.id).toMatch(new RegExp(`['"]${assistant.id}['"]: ${importName(pictures, `approvals-${assistant.id}-phone.webp`)},`));
    }
  });

  it('shows the assistant\'s own screens only as real captures taken by hand, dated, imported and kept out of public/', () => {
    const pictures = readFileSync(join(__dirname, '..', 'app/(site)/site/assistants/[assistant]/pictures.ts'), 'utf8');
    const captureIds = (captureList.captures as { id: string }[]).map((one) => one.id);
    for (const assistant of ASSISTANTS) {
      const connect = ASSISTANT_PAGES[assistant.id]!.connect;
      if (!connect) continue;
      const shots = [
        ...(connect.chat ? [{ file: `chat-${assistant.id}`, list: 'CHAT_PICTURES', shot: connect.chat }] : []),
        ...connect.steps.flatMap((step) => (step.kind === 'path' && step.picture ? [{ file: `form-${assistant.id}`, list: 'FORM_PICTURES', shot: step.picture }] : [])),
      ];
      for (const { file, list, shot } of shots) {
        // Not the capture job's: it draws Builtiz's screens on the sample account, and check:captures would want its .json.
        expect(captureIds, file).not.toContain(file);
        expect(existsSync(join(__dirname, '..', 'site-pictures/assistants', `${file}.webp`)), file).toBe(true);
        expect(pictures, file).toContain(`'@/site-pictures/assistants/${file}.webp'`);
        expect(mapIn(pictures, list), file).toMatch(new RegExp(`['"]${assistant.id}['"]: \\w+`));
        // Taken on a walk: on or before the day the page says it was last tested, and never in the future.
        expect(shot.takenOn, file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(shot.takenOn <= assistant.lastTested!, file).toBe(true);
        expect(shot.alt.length, file).toBeGreaterThan(40);
      }
    }
    // A path step has at most one form; a page with a chat says what was sent, in quotes.
    const chatgpt = ASSISTANT_PAGES.chatgpt!.connect!;
    expect(chatgpt.chat?.alt).toMatch(/"[^"]+"/);
    expect(chatgpt.steps.filter((step) => step.kind === 'path' && step.picture)).toHaveLength(1);
  });

  it('fills Builtiz\'s address into every field, command and printed line, and leaves no placeholder', () => {
    for (const assistant of ASSISTANTS) {
      const connect = ASSISTANT_PAGES[assistant.id]!.connect;
      if (!connect) continue;
      const filled = connectWith(connect, 'https://app.builtiz.com/mcp');
      expect(connectWords(filled).join(' '), assistant.id).not.toContain(ADDRESS);
      // The same swap as Settings: a command the page copies is the one Settings copies.
      const copies = filled.steps.flatMap((step) => (step.kind === 'command' ? [step.command] : step.kind === 'path' ? step.fields.filter((field) => field.copy).map((field) => field.value) : []));
      expect(copies[0], assistant.id).toBe(stepWith(assistant.step, 'https://app.builtiz.com/mcp').copy);
    }
    // The page's steps are the data's: filling the address changes nothing else.
    const chatgpt = ASSISTANT_PAGES.chatgpt!.connect!;
    expect(connectWith(chatgpt, ADDRESS)).toEqual(chatgpt);
    // A printed line on any kind is filled too, not only a command's (no page has one on an Allow step yet).
    const made = { ...chatgpt, steps: [{ kind: 'allow' as const, title: 'Allow in Builtiz', line: 'Press Allow.', prints: `Connected to ${ADDRESS}` }] };
    expect(connectWith(made, 'https://app.builtiz.com/mcp').steps[0]!.prints).toBe('Connected to https://app.builtiz.com/mcp');
  });

  it('keeps the other assistants in their tested sentences until each is walked again', () => {
    expect(Object.entries(ASSISTANT_PAGES).filter(([, page]) => page.connect).map(([id]) => id)).toEqual(['claude', 'claude-code', 'codex', 'chatgpt']);
  });
});

describe('Claude Code\'s steps you copy and see, as the 11 and 12 Dec 2026 walks showed them (Register 12 Dec, 1 to 4)', () => {
  const claudeCode = ASSISTANTS.find((one) => one.id === 'claude-code')!;
  const connect = ASSISTANT_PAGES['claude-code']!.connect!;
  const commands = connect.steps.flatMap((step) => (step.kind === 'command' ? [step] : []));

  it('draws 2 commands, then Builtiz\'s Allow, each with the line the terminal printed', () => {
    expect(connect.steps.map((step) => step.kind)).toEqual(['command', 'command', 'allow']);
    // The commands are the ones Settings copies, in the same order.
    expect(commands.map((step) => step.command)).toEqual([claudeCode.step.copy, claudeCode.steps[0]!.copy]);
    expect(commands[0]!.prints).toBe(`Added HTTP MCP server builtiz with URL: ${ADDRESS} to user config`);
    expect(commands[1]!.prints).toBe('Starting authentication for "builtiz"…');
    // The command of step 2 waits in the terminal for Allow, then prints this.
    expect(connect.steps[2]!.prints).toBe('Authenticated with "builtiz". Its tools are now available in Claude Code.');
    expect(connect.steps.every((step) => step.see || step.prints)).toBe(true);
    expect(connect.steps[1]!.see).toContain('"Allow Claude Code to use Builtiz?"');
    expect(connect.steps[2]!.line).toContain('"Schedule after you confirm in the chat"');
  });

  it('says in Settings what the page says: the add for every project, the sign-in command, then Allow', () => {
    const tested = [claudeCode.step.words, ...claudeCode.steps.map((step) => step.words)].join(' ');
    expect(tested).toContain('for all your projects');
    expect(tested).toContain('press Allow');
    expect(connect.steps[0]!.title).toBe('Add Builtiz for all your projects');
    // The step Settings shows unfolded holds the address; the sign-in has its command, shown under "More steps".
    expect(claudeCode.step.copy).toContain(ADDRESS);
    expect(claudeCode.steps.map((step) => step.copy)).toEqual(['claude mcp login builtiz', null]);
  });

  it('answers what went differently in the walks, each with what to do', () => {
    const fixes = connect.fixes!;
    const fix = (words: string) => fixes.find((one) => one.happens.includes(words))!;
    // Already inside Claude Code: the 9 Dec way, kept as a fix.
    expect(fix('already inside Claude Code').todo).toContain('Type `/mcp`, choose builtiz, then "Authenticate".');
    // Drafts only at Allow, then scheduling allowed in Settings: Claude Code's own words, and a second sign-in (proven 12 Dec).
    expect(fix('"needs additional permissions"').todo).toContain('run `claude mcp login builtiz` again.');
    // Moving from the one-project add: the order was not walked, so the page says so.
    expect(fix('one project only').todo).toContain('claude mcp remove builtiz -s local');
    expect(fix('one project only').todo).toContain('You may need to sign in again');
    expect(fix('one project only').todo).toContain('We did not test these steps in this order.');
    // The link is printed every time, for a browser that does not open.
    expect(fix('browser does not open').todo).toContain('"If the browser didn\'t open, visit:"');
    // Connected is not signed in: Builtiz's free tools answer without an account.
    expect(fix('"Connected"').todo).toContain('step 2');
    // Claude Code's own box, as 2.1.346 showed it in manual mode; not seen in auto mode, so "may".
    expect(connect.tryIt.asks).toMatch(/^Claude Code may ask "Do you want to proceed\?"/);
    expect(connect.tryIt.asks).toContain('"Yes, and don\'t ask again"');
  });

  it('keeps each fact off the main path in one place: the fixes, not also Questions', () => {
    const faq = ASSISTANT_PAGES['claude-code']!.faq.map((item) => `${item.q} ${item.a}`).join(' ');
    expect(faq).not.toMatch(/browser does not open|\/mcp|needs additional permissions/);
  });
});

describe('Claude\'s steps you copy and see, as the 12 Dec 2026 walk showed them (Register 12 Dec, 9)', () => {
  const claude = ASSISTANTS.find((one) => one.id === 'claude')!;
  const page = ASSISTANT_PAGES.claude!;
  const connect = page.connect!;
  const of = <K extends ConnectStep['kind']>(kind: K) => connect.steps.find((step) => step.kind === kind) as Extract<ConnectStep, { kind: K }>;
  const fix = (words: string) => connect.fixes!.find((one) => one.happens.includes(words))!;
  const quoted = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);

  it('draws the form from "Plugins", a card to press in a chat, then Builtiz\'s Allow, and then Try it', () => {
    expect(connect.steps.map((step) => step.kind)).toEqual(['path', 'press', 'allow']);
    expect(of('path').where).toBe("In Claude's left sidebar, open");
    expect(of('path').path).toEqual(['Plugins', 'Add', 'Add custom connector']);
    expect(of('path').fields.map((field) => `${field.label}: ${field.value}`)).toEqual([`Server URL: ${ADDRESS}`, 'Sign-in method: OAuth', 'Other options: Sign in when needed']);
    // The one thing to copy is Builtiz's address, as in the first step Settings shows.
    expect(of('path').fields.filter((field) => field.copy).map((field) => field.value)).toEqual([claude.step.copy]);
    // The click that turns "Sign in when needed" on, seen on 13 Dec: one line says it, so no form picture.
    expect(of('path').line).toContain('Claude then warns that Builtiz didn\'t ask for sign-in.');
    expect(of('path').line).toContain('In "Other options", press "…" and tick "Sign in when needed".');
    expect(of('path').line).not.toMatch(/help page/);
    // "Leave the rest" comes last, after the one change in "Other options".
    expect(of('path').line).toMatch(/Leave the rest as it is, and press "Add"\.$/);
    expect(of('path').picture).toBeUndefined();
    expect(of('press').line).toContain('"Authorization required"');
    expect(of('press').line).toContain('Press "Reconnect" on it.');
    expect(of('press').see).toContain('"Allow Claude to use Builtiz?"');
    expect(of('allow').line).toContain('"Schedule after you confirm in the chat"');
    // Claude did not ask again by itself after Allow.
    expect(of('allow').see).toContain('Ask Claude again');
    expect(connect.steps.every((step) => step.see)).toBe(true);
    expect(connect.tryIt.prompt).toBe('Save a draft in Builtiz that says: "Shipped dark mode today."');
  });

  it('names in its menu path, fields and buttons only the labels Claude\'s tested steps name, so the page and Settings agree', () => {
    const tested = [claude.step.words, ...claude.steps.map((step) => step.words)].join(' ');
    // Every field but the address, which Settings says as "this address"; "…" too, the button that opens the tick box.
    const fields = of('path').fields.filter((field) => !field.copy).flatMap((field) => [field.label, field.value]);
    const labels = [...of('path').path, ...fields, ...quoted(of('path').line), ...quoted(of('press').line)];
    for (const label of labels) expect(tested, label).toContain(label);
    // "Add" on its own, not only inside "Add custom connector".
    expect(labels).toContain('Add');
    expect(tested).toContain('press "Add".');
  });

  it('answers what went differently in the walks, each with what to do', () => {
    expect(fix('"Add anyway"').todo).toContain('In "Other options", press "…" and tick "Sign in when needed".');
    // Claude's own sentence on a first sign-in, from one run: the fix says it had not expired, and how to sign in.
    expect(fix('has expired').todo).toMatch(/^In our test, Claude said this before anyone had signed in/);
    expect(fix('has expired').todo).toContain('"Reconnect"');
    // Seen on 9 Dec only, so it says an earlier test.
    expect(fix('"Couldn\'t connect"').todo).toContain('In an earlier test, the second press opened Builtiz.');
    // Under "No sign-in" the walk saw no "…" in "Other options". An add without "Sign in when needed" was not walked:
    // its fix is step 1's add again, and claims no test.
    expect(fix('there is no "…"').todo).toMatch(/^Choose "OAuth" under "Sign-in method" first\./);
    expect(fix('shows no card').todo).toBe('Remove Builtiz in Plugins, and add it again as step 1 says, with "OAuth" and "Sign in when needed".');
    // "Drafts only" at Allow, then scheduling allowed in Settings: claude.ai's card, and "Reconnect" on it.
    expect(fix('does not schedule').todo).toContain('"Drafts only"');
    expect(fix('does not schedule').todo).toContain('"Allow additional access to continue"');
    expect(fix('does not schedule').todo).toContain('Then ask Claude to schedule again.');
    expect(fix('a card, "Allow additional access to continue"').todo).toMatch(/^Press "Reconnect" on the card, press Allow in Builtiz/);
    // "Draft a post…" got the words in the chat: the fix asks to save it in Builtiz.
    expect(fix('in the chat, not in Builtiz').todo).toContain('"Save a draft in Builtiz"');
    // In the order a person meets them: Try it's chat comes before scheduling.
    const order = connect.fixes!.map((one) => one.happens);
    expect(order.findIndex((one) => one.includes('in the chat'))).toBeLessThan(order.findIndex((one) => one.includes('does not schedule')));
    // Claude's own box was seen in "Manual" only, so the line says "If"; "Always allow" was not tested.
    expect(connect.tryIt.asks).toMatch(/^If Claude's "Permission mode" is "Manual"/);
    expect(connect.tryIt.asks).toContain('"Allow once"');
    expect(connect.tryIt.asks).not.toContain('Always allow');
  });

  it('keeps each fact off the main path in one place: the fixes, not also Questions', () => {
    const faq = page.faq.map((item) => `${item.q} ${item.a}`).join(' ');
    expect(faq).not.toMatch(/Couldn't connect|Allow additional access|Add anyway|Authorization required|has expired/);
  });

  it('claims only what the walk saw: the plan tested, the help page for the rest, and Remove in Plugins', () => {
    expect(page.limits[0]).toBe('We tested Builtiz in Claude on the web, on the Ultra plan. There, Claude drafted and scheduled posts. We did not test other plans.');
    expect(page.limits).toHaveLength(3);
    expect(page.limits.slice(1).every((limit) => limit.startsWith('Claude\'s help page says'))).toBe(true);
    // Cowork and the phone apps were not walked, and the help page read on 12 Dec does not say it.
    expect([...page.limits, ...page.faq.map((item) => item.a)].join(' ')).not.toMatch(/Cowork|phone|Customize/);
    expect(page.disconnect).toBe('In Claude, open Plugins, press "…" beside Builtiz, then "Remove".');
    // The prompts ask to save in Builtiz: "Draft a post…" alone got the words in the chat.
    expect(page.prompts.filter((prompt) => /^Draft /.test(prompt))).toEqual([]);
    expect(claude.source.readOn).toBe('2026-12-12');
  });

  it('shows the walk\'s chat, which says what was sent', () => {
    expect(connect.chat?.takenOn).toBe('2026-12-12');
    expect(connect.chat?.alt).toMatch(/^A chat in Claude\. The message: "Save 2 drafts in Builtiz/);
  });

  it('says the plans and the team once, under "What Claude needs", not also in Questions (Register 13 Dec, 4)', () => {
    expect(page.faq.map((item) => item.q).join(' ')).not.toMatch(/plan|team/i);
    expect(page.limits[2]).toContain('Each person then signs in with their own Builtiz account.');
  });
});

describe('Codex\'s steps you copy and see, as the 11 Dec 2026 walk showed them (Register 12 Dec, 1 to 4)', () => {
  const codex = ASSISTANTS.find((one) => one.id === 'codex')!;
  const page = ASSISTANT_PAGES.codex!;
  const connect = page.connect!;
  const fix = (words: string) => connect.fixes!.find((one) => one.happens.includes(words))!;

  it('draws one command that adds Builtiz and signs in, then Builtiz\'s Allow, each with the line the terminal printed', () => {
    expect(connect.steps.map((step) => step.kind)).toEqual(['command', 'allow']);
    const command = connect.steps[0] as Extract<ConnectStep, { kind: 'command' }>;
    expect(command.command).toBe(`codex mcp add builtiz --url ${ADDRESS}`);
    // The command Settings copies is the page's.
    expect(codex.step.copy).toBe(command.command);
    expect(command.prints.split('\n')[0]).toBe("Added global MCP server 'builtiz'.");
    // The command waits in the terminal for Allow, then prints this; `codex mcp login builtiz` prints a longer line.
    expect(connect.steps[1]!.prints).toBe('Successfully logged in.');
    expect(command.see).toContain('"Allow Codex to use Builtiz?"');
    expect(connect.steps[1]!.line).toContain('"Schedule after you confirm in the chat"');
    // The version, and how to check it, are in the step a person runs, not only under "What Codex needs"; and the
    // command waits for Allow, so nobody stops it early.
    expect(command.line).toContain('0.147 or later');
    expect(command.line).toContain('`codex --version`');
    expect(command.line).toContain('waits for you to press Allow');
    expect(codex.lastTested).toBe('2026-12-11');
  });

  it('says in Settings what the page says: the version check, the one command, then Allow', () => {
    expect(codex.step.words).toContain('`codex --version`');
    expect(codex.steps).toEqual([{ words: expect.stringContaining('press Allow'), copy: null }]);
    expect(codex.steps[0]!.words).toContain('prints "Successfully logged in."');
    // A person in Settings is often signed in already, so the sign-in is only for someone signed out, as on the page.
    expect(codex.steps[0]!.words).toMatch(/^If you're signed out of Builtiz, sign in first\./);
    // The settings lines and the separate sign-in are the old way: they live in Questions now (Register 12 Dec, 1).
    expect([codex.step.words, ...codex.steps.map((step) => step.words)].join(' ')).not.toContain('config.toml');
    expect(connectWords(connect).join(' ')).not.toContain('[mcp_servers.builtiz]');
    // The two lines step 1 writes, drawn with Copy under the answer, one per line, so `url = "…"` never breaks.
    const where = page.faq.find((item) => item.q === 'Where does Codex keep Builtiz?')!;
    expect(where.lines).toBe(`[mcp_servers.builtiz]\nurl = "${ADDRESS}"`);
    expect(where.a).toContain('`~/.codex/config.toml`');
    expect(where.a).toContain('`codex mcp login builtiz`');
  });

  it('answers what went differently in the walks, each with what to do (Register 12 Dec, 4)', () => {
    // Drafts only at Allow, then scheduling allowed in Settings: Codex's own words, and a new sign-in.
    expect(fix('"Insufficient scope"').todo).toContain('Run `codex mcp login builtiz`');
    expect(fix('"Insufficient scope"').todo).toContain('"Schedule after you confirm in the chat"');
    expect(fix('awaiting approval').todo).toContain('"Drafts only"');
    // Approvals set to never: the fix keeps a yes before any post, and was not walked.
    expect(fix('"MCP tool call requires approval, but approval policy is never"').todo).toContain('`codex -a on-request`');
    expect(fix('"MCP tool call requires approval, but approval policy is never"').todo).toContain('We did not test this.');
    // An old Codex, seen on 9 Dec: a fix now, no longer a question.
    expect(fix('"Authorization server response missing required issuer"').todo).toContain('`codex mcp login builtiz`');
    expect(fix('browser does not open').todo).toContain('"by opening this URL in your browser:"');
    // A Codex that adds without signing in prints no link: the sign-in is its own command then.
    expect(fix('browser does not open').todo).toContain('If it printed no link, run `codex mcp login builtiz`.');
    // After an earlier Allow that covered every choice, Builtiz may not ask again.
    expect(fix('"Authorization server response missing required issuer"').todo).toContain('If Builtiz\'s Allow screen opens, press Allow.');
    // No fix says to approve schedule_post in Codex's settings, which would drop the yes before a post (Register 12 Dec, 4).
    expect(connectWords(connect).join(' ')).not.toMatch(/approval_mode|approve"/);
  });

  it('says that Codex already has the Builtiz added in ChatGPT, and only what the 12 Dec test showed (Register 12 Dec, 3)', () => {
    const chatgpt = page.faq.find((item) => item.q.includes('ChatGPT'))!;
    expect(chatgpt.a).toMatch(/^Yes, if you sign in to Codex with that ChatGPT account\./);
    expect(chatgpt.a).toContain('"From ChatGPT"');
    expect(chatgpt.a).not.toMatch(/schedul|asdk_|app id/i);
    // With both added, Codex listed both; which one it uses was not tested, and the answer says so.
    expect(chatgpt.a).toContain('Codex has it twice');
    expect(chatgpt.a).toContain('We did not test which one Codex uses.');
  });

  it('claims only what the walk watched: how the test ran, 20 minutes signed in, and sign out before remove', () => {
    expect(page.limits.join(' ')).toContain('sending each message with `codex exec`');
    expect(page.faq.find((item) => item.q === 'Will I have to sign in again?')!.a).toMatch(/^Not in our test\..*20 minutes/);
    // Walked in this order: logout, then remove.
    expect(page.disconnect).toMatch(/^In your terminal, run `codex mcp logout builtiz`.*To remove Builtiz from Codex too, run `codex mcp remove builtiz`\.$/);
    // "What Codex can do" answers whether it posts on its own (docs/site-guide.md, "AI assistant", section 7).
    expect(page.faq.map((item) => item.q).join(' ')).not.toMatch(/on its own|without asking/i);
  });

  it('keeps each fact off the main path in one place: the fixes, not also Questions', () => {
    const faq = page.faq.map((item) => `${item.q} ${item.a}`).join(' ');
    expect(faq).not.toMatch(/Insufficient scope|issuer|approval policy|awaiting approval|browser does not open/);
  });

  it('shows no chat picture: the walk took none, and one is never taken on its own (Register 12 Dec, 6)', () => {
    expect(connect.chat).toBeUndefined();
  });
});

describe('commands inside sentences (written between backticks, drawn in monospace)', () => {
  const sentences = (id: string) => {
    const assistant = ASSISTANTS.find((one) => one.id === id)!;
    const page = ASSISTANT_PAGES[id]!;
    // The commands to copy are drawn whole in their own block, so they are not sentences.
    const commands = new Set(page.connect?.steps.flatMap((step) => (step.kind === 'command' ? [step.command] : [])) ?? []);
    return [assistant.step.words, ...assistant.steps.map((step) => step.words), ...connectWords(page.connect).filter((words) => !commands.has(words)), ...page.limits, page.disconnect, ...page.faq.flatMap((item) => [item.q, item.a])];
  };

  it('closes every backtick it opens, so no sentence draws the rest of itself as code', () => {
    for (const assistant of ASSISTANTS) {
      for (const sentence of sentences(assistant.id)) expect((sentence.match(/`/g) ?? []).length % 2, `${assistant.id}: ${sentence}`).toBe(0);
    }
    // A command to copy, a printed line and a message to send are drawn whole, never between backticks.
    for (const assistant of ASSISTANTS) {
      const connect = ASSISTANT_PAGES[assistant.id]!.connect;
      if (!connect) continue;
      for (const step of connect.steps) {
        expect(step.prints ?? '', assistant.id).not.toContain('`');
        if (step.kind === 'command') expect(step.command, assistant.id).not.toContain('`');
      }
      expect(connect.tryIt.prompt, assistant.id).not.toContain('`');
    }
  });

  it('marks the commands of the terminal assistants\' sentences, so none reads as plain words', () => {
    for (const id of ['claude-code', 'codex']) {
      for (const sentence of sentences(id)) {
        const plain = sentence.replace(/`[^`]*`/g, '');
        expect(plain, `${id}: ${sentence}`).not.toMatch(/\b(claude|codex) (mcp|--version|-a)\b|~\/\.codex|\/mcp\b/);
      }
    }
  });

  it('fills Builtiz\'s address into every answer and its lines, and leaves no placeholder', () => {
    for (const assistant of ASSISTANTS) {
      const faq = faqWith(ASSISTANT_PAGES[assistant.id]!.faq, 'https://app.builtiz.com/mcp');
      expect(faq.map((item) => `${item.q} ${item.a} ${item.lines ?? ''}`).join(' '), assistant.id).not.toContain(ADDRESS);
    }
    expect(faqWith(ASSISTANT_PAGES.codex!.faq, 'https://app.builtiz.com/mcp').find((item) => item.q === 'Where does Codex keep Builtiz?')!.lines).toBe('[mcp_servers.builtiz]\nurl = "https://app.builtiz.com/mcp"');
  });

  it('writes Builtiz\'s address only where it is filled in: a field, a command, a printed line, an answer or its lines', () => {
    for (const assistant of ASSISTANTS) {
      const page = ASSISTANT_PAGES[assistant.id]!;
      const connect = page.connect;
      const unfilled = [
        page.lead,
        ...page.limits,
        ...page.prompts,
        page.disconnect,
        ...page.faq.map((item) => item.q),
        assistant.step.words,
        ...assistant.steps.map((step) => step.words),
        ...(connect ? [...connect.steps.flatMap((step) => [step.title, step.line, step.see ?? '']), connect.tryIt.line, connect.tryIt.prompt, connect.tryIt.asks ?? '', ...(connect.fixes ?? []).flatMap((fix) => [fix.happens, fix.todo])] : []),
      ];
      for (const words of unfilled) expect(words, `${assistant.id}: ${words}`).not.toContain(ADDRESS);
    }
  });

  it('puts between backticks only what is typed: a command, a file or a settings line', () => {
    for (const assistant of ASSISTANTS) {
      for (const sentence of sentences(assistant.id)) {
        for (const code of sentence.match(/`[^`]*`/g) ?? []) {
          expect(code.slice(1, -1), `${assistant.id}: ${sentence}`).toMatch(/^((claude|codex|muse)( .+)?|\/mcp|~\/\S+|\[mcp_servers\.\w+\]|url = ".*")$/);
        }
      }
    }
  });

  it('keeps backticks out of what is drawn as it is: the lead, step titles, places and fields', () => {
    for (const assistant of ASSISTANTS) {
      const page = ASSISTANT_PAGES[assistant.id]!;
      const raw = [page.lead, ...(page.connect?.steps ?? []).flatMap((step) => [step.title, ...(step.kind === 'path' ? [step.where, ...step.path, ...step.fields.flatMap((field) => [field.label, field.value])] : [])])];
      for (const words of raw) expect(words, `${assistant.id}: ${words}`).not.toContain('`');
    }
  });
});

describe('what every assistant page offers first, and what it needs (Fable\'s review of #138, Register 12 Dec, 7)', () => {
  const address = 'https://app.builtiz.com/mcp';
  const filled = (id: string) => (ASSISTANT_PAGES[id]!.connect ? connectWith(ASSISTANT_PAGES[id]!.connect!, address) : undefined);

  it('offers a terminal assistant\'s first command under the lead, with the address filled in, the same as step 1\'s', () => {
    expect(leadCopy(filled('codex'), address)).toEqual({ kind: 'command', text: `codex mcp add builtiz --url ${address}` });
    expect(leadCopy(filled('claude-code'), address)).toEqual({ kind: 'command', text: `claude mcp add --transport http --scope user builtiz ${address}` });
    const codexFirst = filled('codex')!.steps[0]!;
    expect(codexFirst.kind === 'command' && codexFirst.command).toBe(leadCopy(filled('codex'), address)!.text);
  });

  it('keeps the address under the lead where the first step is not a command, and offers nothing for the tested sentences', () => {
    // ChatGPT's first step is its form, where the address is what you paste (Register 10 Dec, 10 (1)).
    expect(leadCopy(filled('chatgpt'), address)).toEqual({ kind: 'address', text: address });
    // Claude's first step is its form too, so the address; every page not yet walked in the steps you copy and see keeps
    // its sentences and offers nothing.
    expect(leadCopy(filled('claude'), address)).toEqual({ kind: 'address', text: address });
    for (const assistant of ASSISTANTS.filter((one) => !ASSISTANT_PAGES[one.id]!.connect)) expect(leadCopy(filled(assistant.id), address), assistant.id).toBeNull();
  });

  it('counts each page\'s steps one way, for its heading and for its rows on the home page and /assistants (Register 13 Dec, 3)', () => {
    const byId = (id: string) => ASSISTANTS.find((one) => one.id === id)!;
    expect(assistantConnectTitle(byId('claude'))).toBe('Connect Claude in 3 steps');
    expect(assistantConnectTitle(byId('claude-code'))).toBe('Connect Claude Code in 3 steps');
    expect(assistantConnectTitle(byId('codex'))).toBe('Connect Codex in 2 steps');
    expect(assistantConnectTitle(byId('chatgpt'))).toBe('Connect ChatGPT in 3 steps');
    // A page still in its tested sentences counts those: the first step and the rest.
    for (const assistant of ASSISTANTS.filter((one) => !ASSISTANT_PAGES[one.id]!.connect)) expect(connectCount(assistant), assistant.id).toBe(1 + assistant.steps.length);
    for (const assistant of ASSISTANTS.filter((one) => ASSISTANT_PAGES[one.id]!.connect)) expect(connectCount(assistant), assistant.id).toBe(ASSISTANT_PAGES[assistant.id]!.connect!.steps.length);
  });

  it('lists on the home page the assistants shown today, each with its heading, and none on a copy with no whole address (Register 13 Dec, 3)', () => {
    expect(assistantRows('', day('2026-12-12'))).toEqual([]);
    expect(assistantRows('/mcp', day('2026-12-12'))).toEqual([]);
    const rows = assistantRows('https://app.builtiz.com/mcp', day('2026-12-12'));
    expect(rows.map((row) => row.id)).toEqual(['claude', 'claude-code', 'codex', 'chatgpt']);
    for (const row of rows) {
      const assistant = ASSISTANTS.find((one) => one.id === row.id)!;
      expect(row).toEqual({ id: assistant.id, name: assistant.name, href: assistantHref(assistant), title: assistantConnectTitle(assistant) });
    }
    // Past every test's 90 days, nothing is shown, so the section is not drawn.
    expect(assistantRows('https://app.builtiz.com/mcp', day('2027-06-01'))).toEqual([]);
  });

  it('draws every assistant it shows in the steps you copy and see, so a command is never drawn on the light box', () => {
    // docs/assistant-recipe.md sets `lastTested` and `connect` in the same walk; the tested sentences carry no kind, and
    // a command among them (`gemini mcp add …`) would be drawn as an address.
    for (const assistant of ASSISTANTS.filter((one) => one.lastTested !== null)) expect(ASSISTANT_PAGES[assistant.id]!.connect, assistant.id).toBeDefined();
  });

  it('links "Approvals" in Try it only once anyone can make an account', () => {
    expect(approvalsHref({ prelaunch: true, appUrl: 'https://app.builtiz.com' })).toBeNull();
    expect(approvalsHref({ prelaunch: false, appUrl: 'https://app.builtiz.com' })).toBe('https://app.builtiz.com/approvals');
    expect(approvalsHref({ prelaunch: false, appUrl: null })).toBeNull();
  });

  it('says no sentence of "What {name} needs" again in Questions, on every page walked in the steps you copy and see (Register 13 Dec, 4)', () => {
    // A sentence ends at ".", "?" or "!" before a space and a capital, so "2.1.346" stays whole.
    const sentences = (text: string) => text.split(/(?<=[.?!])\s+(?=["A-Z])/);
    for (const assistant of ASSISTANTS.filter((one) => ASSISTANT_PAGES[one.id]!.connect)) {
      const page = ASSISTANT_PAGES[assistant.id]!;
      const answers = page.faq.map((item) => item.a).join(' ');
      for (const sentence of page.limits.flatMap(sentences)) expect(answers, `${assistant.id}: ${sentence}`).not.toContain(sentence);
      // "What {name} can do" answers whether it posts or schedules by itself (docs/site-guide.md, "AI assistant", 7).
      expect(page.faq.map((item) => item.q).join(' '), assistant.id).not.toMatch(/on its own|without asking|without me/i);
    }
  });

  it('names a Builtiz account under What it needs: the need alone before launch, every plan once open', () => {
    // Before launch, "not open yet" is said once, above the steps (closedLine), not again here (Register 13 Dec, 4 and 5).
    expect(accountLine({ prelaunch: true })).toBe('You need a Builtiz account.');
    // Open: every plan has the assistant connection, Free too (apps/web/PRODUCT.md), and no "not open" line.
    expect(accountLine({ prelaunch: false })).toBe('You need a Builtiz account. You can connect an AI assistant on every Builtiz plan, Free too.');
  });

  it('says Builtiz is not open yet above the steps before launch, with no date, and nothing once open (Register 13 Dec, 5)', () => {
    expect(closedLine({ prelaunch: true, emailList: true })).toEqual({ words: 'Builtiz is not open to new accounts yet.', email: true });
    expect(closedLine({ prelaunch: true, emailList: false })).toEqual({ words: 'Builtiz is not open to new accounts yet.', email: false });
    expect(closedLine({ prelaunch: false, emailList: true })).toBeNull();
    // No launch date on the page: the founder, 13 Dec, "I am fine with communicating message but not date".
    expect(closedLine({ prelaunch: true, emailList: true })!.words).not.toMatch(/\d|January|February|March|soon|week/i);
  });
});
