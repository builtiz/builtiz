import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountLine, approvalsHref, ASSISTANT_CAN, assistantRows, isMcpAddress } from './site-assistant-pages';
import captureList from './site-captures.json';
import { ADDRESS, ASSISTANTS, ASSISTANTS_HREF, ASSISTANTS_WORDS, assistantHref, isShown, pickerChoices, shownAssistants, stepWith, TEST_DUE_DAYS, TEST_GOOD_DAYS, testDue, type Assistant } from './site-assistants';
import { closedLine } from './site-claims';
import { dailyAssistantExample } from './site-pricing';
import { sitemapXml } from './site-crawl';
import { footerGroups, siteMap } from './site-map';
import { SHARED_ROUTES } from './site-host';
import { assistantSeo, SITE_SEO } from './site-seo';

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
    // The general MCP guide stays available even without a named assistant.
    expect(sitemap).toContain('<loc>https://builtiz.com/assistants</loc>');
  });

  it('includes the verified Gemini web guide on the public site and in Settings', () => {
    const current = day('2027-01-01');
    const ids = ['claude', 'claude-code', 'codex', 'chatgpt', 'gemini'];
    expect(shownAssistants(current).map(({ id }) => id)).toEqual(ids);
    expect(pickerChoices(current).map(({ id }) => id)).toEqual(ids);
    expect(assistantRows('https://app.builtiz.test/mcp', current).map(({ id }) => id)).toEqual(ids);
    const gemini = ASSISTANTS.find(({ id }) => id === 'gemini')!;
    expect(gemini.lastTested).toBe('2027-01-01');
    const choice = pickerChoices(current).find(({ id }) => id === 'gemini');
    expect(choice?.checkHint).toContain('Allow once');
    expect(choice?.checkHint).toContain('From Google');
    expect(choice?.checkHint).toContain('Approvals');
    expect(choice?.checkHint).toContain('Scheduled');
    expect(choice?.checkHint).toMatch(/(?:second|again|another|separate).*?(?:prompt|approval)|(?:prompt|approval).*?(?:second|again|another|separate)/i);
    expect(choice?.sourceUrl).toBe('https://support.google.com/gemini/answer/17209137');
    expect(stepWith(choice!.step, 'https://app.builtiz.test/mcp').copy).toBe('https://app.builtiz.test/mcp');
    expect(shownAssistants(day('2026-12-31')).map(({ id }) => id)).not.toContain('gemini');
    expect(testDue(gemini, day('2027-03-16'))).toBe(false);
    expect(testDue(gemini, day('2027-03-17'))).toBe(true);
    expect(pickerChoices(day('2027-03-31')).map(({ id }) => id)).toEqual(['opencode', 'gemini', 'mistral-vibe']);
    expect(pickerChoices(day('2027-04-01')).map(({ id }) => id)).toEqual(['opencode', 'mistral-vibe']);
    expect(pickerChoices(day('2027-04-02'))).toEqual([]);
  });

  it('includes the verified Mistral Vibe web guide, correct address and recovery in Settings', () => {
    const mistral = ASSISTANTS.find(({ id }) => id === 'mistral-vibe')!;
    const current = day('2027-01-02');
    expect(mistral.lastTested).toBe('2027-01-02');
    expect(shownAssistants(day('2027-01-01'))).not.toContain(mistral);
    expect(shownAssistants(current)).toContain(mistral);
    expect(assistantRows('https://app.builtiz.test/mcp', current).map(({ id }) => id)).toContain(mistral.id);
    const choice = pickerChoices(current).find(({ id }) => id === mistral.id)!;
    expect(choice.sourceUrl).toBe('https://docs.mistral.ai/vibe/work/web/connectors/mcp-connectors');
    const first = stepWith(choice.step, 'https://app.builtiz.test/mcp');
    expect(first.copy).toBe('https://app.builtiz.test/mcp?auth=required');
    expect(isMcpAddress(first.copy!)).toBe(true);
    expect(first.words).toMatch(/sidebar.*New connector.*Add custom connector/);
    expect(mistral.steps[0]?.words).toMatch(/Server.*No Authentication.*OAuth2.1.*stop/);
    expect(choice.checkHint).toMatch(/My connectors.*Try now.*social accounts or an empty list.*Connect.*later ask Vibe to save a draft.*From mistral-mcp-client.*Approvals/);
    expect(mistral.recovery).toContain('Don’t paste credentials');
    expect(testDue(mistral, day('2027-03-17'))).toBe(false);
    expect(testDue(mistral, day('2027-03-18'))).toBe(true);
    expect(pickerChoices(day('2027-04-01')).map(({ id }) => id)).toEqual(['opencode', mistral.id]);
    expect(pickerChoices(day('2027-04-02'))).toEqual([]);
    for (const client of ASSISTANTS.filter(({ id }) => id !== mistral.id && id !== 'opencode')) {
      expect(stepWith(client.step, 'https://app.builtiz.test/mcp').copy, client.id).not.toContain('?auth=required');
    }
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

  it('keeps the named links, Settings and sitemap in sync through each verification window', () => {
    for (const client of ASSISTANTS) {
      if (!client.lastTested) continue;
      for (const offset of [-1, 0, TEST_GOOD_DAYS - 1, TEST_GOOD_DAYS]) {
        const current = day(client.lastTested);
        current.setUTCDate(current.getUTCDate() + offset);
        const expected = offset >= 0 && offset < TEST_GOOD_DAYS;
        expect(shownAssistants(current).includes(client)).toBe(expected);
        expect(pickerChoices(current).some(choice => choice.id === client.id)).toBe(expected);
        const links = siteMap(current).filter(page => page.group === 'assistants').map(page => page.href);
        expect(links).toContain(ASSISTANTS_HREF);
        expect(links.includes(assistantHref(client))).toBe(expected);
      }
    }
  });

  it('draws the list and the page of a shown assistant, and nothing for one that is not', () => {
    const all = [tested('2026-12-08'), { ...ASSISTANTS[0]!, lastTested: null }];
    const drawn = (on: Date) => siteMap(on, { assistants: shownAssistants(on, all) }).filter((page) => page.group === 'assistants').map((page) => page.href);
    expect(drawn(day('2026-12-08'))).toEqual([ASSISTANTS_HREF, '/assistants/claude-code']);
    expect(drawn(day('2027-03-08'))).toEqual([ASSISTANTS_HREF]);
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
  it('lists "All assistants", then each shown assistant by name in the list\'s order, including the general guide after every test lapsed', () => {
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
    expect(group('2027-03-12')).toEqual([{ href: ASSISTANTS_HREF, label: 'All assistants' }]);
  });

  it('links the same pages as the sitemap, so every shown page is one click from the footer (9 Dec, 7)', () => {
    const day = new Date('2026-12-12T12:00:00Z');
    const map = siteMap(day);
    expect(footerGroups(map).find((one) => one.title === 'AI assistants')?.links.map((link) => link.href) ?? []).toEqual(map.filter((page) => page.group === 'assistants').map((page) => page.href));
  });
});

describe('what every assistant needs before it can be shown', () => {
  it('keeps documented integrations private until the connection has been tested', () => {
    for (const id of ['grok', 'notion', 'figma', 'replit', 'qwen-code', 'kimi-code']) {
      const assistant = ASSISTANTS.find((one) => one.id === id)!;
      expect(assistant.lastTested, id).toBeNull();
      expect(assistant.step.copy, id).toContain(ADDRESS);
      expect(assistant.setupLink, id).toBeUndefined();
    }
    const notion = ASSISTANTS.find(({ id }) => id === 'notion')!;
    expect(notion.step.words).toContain('manual runs');
    expect(notion.steps.map(({ words }) => words).join(' ')).toContain('Anyone who can use a shared agent may use the connected account.');
    const qwen = ASSISTANTS.find(({ id }) => id === 'qwen-code')!;
    expect(qwen.step.copy).toContain('qwen mcp add --scope project --transport http builtiz');
    const approval = qwen.steps.find(({ copy }) => copy === 'qwen mcp approve builtiz');
    expect(approval?.words).toContain('If Qwen asks for approval');
    expect(approval?.words).toContain('review its address');
    expect(qwen.steps[0]?.words).toContain('Sign in to Qwen Code or use your existing AI connection');
    const kimi = ASSISTANTS.find(({ id }) => id === 'kimi-code')!;
    expect(kimi.steps[0]?.copy).toBe('/mcp-config login builtiz');
    expect(kimi.steps[0]?.words).toContain('sign in to Kimi Code. Then');
  });

  it('keeps Gemini web separate and combines the former Gemini CLI with Antigravity', () => {
    const antigravity = ASSISTANTS.find(({ id }) => id === 'antigravity')!;
    expect(antigravity.name).toBe('Google Antigravity');
    expect(antigravity.lastTested).toBeNull();
    expect(ASSISTANTS.some(({ id }) => id === 'gemini-cli')).toBe(false);
    expect(ASSISTANTS.find(({ id }) => id === 'gemini')?.name).toBe('Gemini');
    expect(antigravity.method).toBe('command');
    expect(stepWith(antigravity.step, 'https://app.builtiz.test/mcp').copy)
      .toBe('agy mcp add --type http builtiz https://app.builtiz.test/mcp');
    expect(antigravity.step.words).toContain('Install the Antigravity CLI');
    expect(antigravity.steps.map(({ words }) => words).join(' ')).toContain('/mcp');
    expect(antigravity.steps[0]?.words).toContain('sign in to your Google account');
  });

  it('uses the Grok Build desktop project file with the Builtiz HTTP URL and a restart', () => {
    const grokBuild = ASSISTANTS.find((assistant) => assistant.id === 'grok-build')!;
    const address = 'https://app.builtiz.test/mcp';
    const setup = stepWith(grokBuild.step, address);
    expect(JSON.parse(setup.copy!)).toEqual({ mcpServers: { builtiz: { url: address } } });
    expect(setup.words).toContain('Grok Build desktop app');
    expect(setup.words).toMatch(/\.cursor\/mcp\.json for this project.*Save the file and restart Grok Build/);
    expect(grokBuild.steps[0]?.words).toContain('If prompted to sign in to Builtiz');
  });

  it('keeps the VS Code setup on the Copilot Global path', () => {
    const vscode = ASSISTANTS.find((assistant) => assistant.id === 'vs-code')!;
    expect(vscode.step.copy).toBe(ADDRESS);
    expect(vscode.step.words).toContain('"Global", then "Copilot Global"');
    expect(vscode.step.words).toContain('Microsoft VS Code desktop app with Copilot enabled');
    expect(vscode.steps[0]?.words).toContain('Review any server trust prompt');
  });

  it('includes the verified OpenCode terminal guide and its sign-in-required address in Settings', () => {
    const opencode = ASSISTANTS.find(({ id }) => id === 'opencode')!;
    const current = day('2027-01-02');
    expect(opencode.lastTested).toBe('2027-01-02');
    expect(opencode.method).toBe('command');
    expect(shownAssistants(day('2027-01-01'))).not.toContain(opencode);
    expect(shownAssistants(current)).toContain(opencode);
    expect(assistantRows('https://app.builtiz.test/mcp', current).map(({ id }) => id)).toContain(opencode.id);
    const choice = pickerChoices(current).find(({ id }) => id === opencode.id)!;
    const first = stepWith(choice.step, 'https://app.builtiz.test/mcp');
    expect(first.copy).toBe('opencode mcp add builtiz --url "https://app.builtiz.test/mcp?auth=required"');
    expect(first.words).toContain('can use tools');
    expect(first.words).toContain('`opencode mcp list`');
    expect(first.words).toContain('skip this command');
    expect(first.words).toContain('replace its address across projects');
    expect(choice.more[0]?.words).toContain('If the address differs, stop');
    expect(choice.more[0]?.copy).toBe('opencode mcp auth builtiz');
    expect(choice.more[0]?.words).toContain('even if OpenCode already says connected');
    expect(choice.checkHint).toContain('"From OpenCode" in Approvals');
    expect(opencode.recovery).toMatch(/opencode mcp list.*opencode mcp auth list.*opencode mcp auth builtiz/);
    expect(choice.sourceUrl).toBe('https://opencode.ai/docs/mcp-servers/');
    expect(testDue(opencode, day('2027-03-17'))).toBe(false);
    expect(testDue(opencode, day('2027-03-18'))).toBe(true);
    expect(pickerChoices(day('2027-04-01')).map(({ id }) => id)).toContain('opencode');
    expect(pickerChoices(day('2027-04-02'))).toEqual([]);
  });

  it('keeps unique public slugs and one source for each assistant', () => {
    expect(new Set(ASSISTANTS.map(({ id }) => id)).size).toBe(ASSISTANTS.length);
    for (const assistant of ASSISTANTS) {
      expect(assistant.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(SHARED_ROUTES.assistants).not.toContain(assistant.id);
      expect(new URL(assistant.source.url).protocol).toBe('https:');
      expect(assistant.source.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('uses the same commands, provider link and sign-in exception in Settings', () => {
    for (const assistant of ASSISTANTS) {
      const enabled = { ...assistant, lastTested: '2026-12-08' };
      const [choice] = pickerChoices(day('2026-12-08'), [enabled]);
      expect(choice?.sourceUrl).toBe(assistant.source.url);
      expect(choice?.setupLink).toEqual(assistant.setupLink);
      expect(choice?.step).toEqual(assistant.step);
      expect(choice?.more).toEqual(assistant.steps);
      expect(choice?.checkHint).toBe(assistant.checkHint);
      const seo = assistantSeo(assistant.name);
      for (const words of [seo.title, seo.description, assistant.step.words, ...assistant.steps.map(step => step.words), ASSISTANTS_WORDS.lead, ...ASSISTANT_CAN]) {
        expect(words).not.toMatch(/Builtiz asks|only after your yes|Builtiz never posts|Nothing is posted until/i);
      }
    }
    expect(ASSISTANT_CAN[3]).toContain(dailyAssistantExample());
  });

  it('keeps direct setup links and copy instructions together for web assistants', () => {
    const choices = pickerChoices(day('2026-12-31'));
    const chatgpt = choices.find((choice) => choice.id === 'chatgpt')!;
    const claude = choices.find((choice) => choice.id === 'claude')!;
    expect(chatgpt.setupLink).toEqual({ href: 'https://chatgpt.com/plugins', label: 'Open ChatGPT Plugins', action: 'copy-and-open' });
    expect(chatgpt.step.words).toContain('Create and install the plugin.');
    expect(chatgpt.checkHint).toContain('@Builtiz');
    expect(claude.setupLink).toEqual({ href: 'https://claude.ai/customize/connectors', label: 'Open Claude Connectors', action: 'prefill-claude' });
    expect(claude.step.words).toContain('the three-dot menu under Other options');
    expect(pickerChoices(day('2027-04-02'))).toEqual([]);
  });

  it('rejects incomplete, non-web and credential-bearing setup addresses', () => {
    for (const input of ['https://', '/mcp', 'httpsnotvalid', 'ftp://test.invalid', 'https://name@example.invalid/']) {
      expect(isMcpAddress(input)).toBe(false);
    }
    expect(isMcpAddress('https://app.builtiz.test/mcp')).toBe(true);
  });

  it('keeps the capture registry limited to screenshots still shown on public pages', () => {
    const assistantCaptures = captureList.captures.filter((one) => /^(allow|approvals)-/.test(one.id));
    expect(assistantCaptures.map((one) => one.id)).toEqual(['approvals-chatgpt-phone']);
    const capture = assistantCaptures[0]!;
    expect(capture.alt).toContain('From ChatGPT');
    expect(capture.file).not.toMatch(/\/public\//);
    expect(existsSync(join(__dirname, '..', '..', '..', capture.file))).toBe(true);
  });
  it('lists on the home page the assistants shown today, each with its name, and none on a copy with no whole address (Register 13 Dec, 3)', () => {
    expect(assistantRows('', day('2026-12-12'))).toEqual([]);
    expect(assistantRows('/mcp', day('2026-12-12'))).toEqual([]);
    const rows = assistantRows('https://app.builtiz.com/mcp', day('2026-12-12'));
    expect(rows.map((row) => row.id)).toEqual(['claude', 'claude-code', 'codex', 'chatgpt']);
    for (const row of rows) {
      const assistant = ASSISTANTS.find((one) => one.id === row.id)!;
      expect(row).toEqual({ id: assistant.id, name: assistant.name, href: assistantHref(assistant) });
    }
    // Past every test's 90 days, nothing is shown, so the section is not drawn.
    expect(assistantRows('https://app.builtiz.com/mcp', day('2027-06-01'))).toEqual([]);
  });

  it('links "Approvals" in Try it only once anyone can make an account', () => {
    expect(approvalsHref({ prelaunch: true, appUrl: 'https://app.builtiz.com' })).toBeNull();
    expect(approvalsHref({ prelaunch: false, appUrl: 'https://app.builtiz.com' })).toBe('https://app.builtiz.com/approvals');
    expect(approvalsHref({ prelaunch: false, appUrl: null })).toBeNull();
  });

  it('names a Builtiz account under What it needs: the need alone before launch, every plan once open', () => {
    // Before launch, "not open yet" is said once, above the steps (closedLine), not again here (Register 13 Dec, 4 and 5).
    expect(accountLine({ prelaunch: true })).toBe('You need a Builtiz account.');
    // Open: every plan has the assistant connection, Free too (apps/web/PRODUCT.md), and no "not open" line.
    expect(accountLine({ prelaunch: false })).toBe('You need a Builtiz account. All Builtiz plans include AI connections, even Free.');
  });

  it('says Builtiz is not open yet above the steps before launch, with no date, and nothing once open (Register 13 Dec, 5)', () => {
    expect(closedLine({ prelaunch: true, emailList: true })).toEqual({ words: 'Builtiz is not open to new accounts yet.', email: true });
    expect(closedLine({ prelaunch: true, emailList: false })).toEqual({ words: 'Builtiz is not open to new accounts yet.', email: false });
    expect(closedLine({ prelaunch: false, emailList: true })).toBeNull();
    // No launch date on the page: the founder, 13 Dec, "I am fine with communicating message but not date".
    expect(closedLine({ prelaunch: true, emailList: true })!.words).not.toMatch(/\d|January|February|March|soon|week/i);
  });
});
