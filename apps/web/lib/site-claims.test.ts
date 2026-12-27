import { NETWORKS, RULES } from '@builtiz/connectors/rules';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { startingChoice } from './assistants';
import { pricingNotice } from './site-pricing';
import { CLOSED_WORDS, closedLine, emailListOpen, FEATURES, HOME_WORDS, PRIVACY_HREF, PRODUCT_LINES, SITE_PAGES, HOSTED_NETWORKS, liveNetworkNames, NETWORK_LINES, SITE_NETWORK_ORDER, networksAnswer, networksSentence, phaseFrom, phaseMismatch, soonAnswer } from './site-claims';

describe('phaseFrom', () => {
  it('is open only when sign-ups are open', () => {
    expect(phaseFrom('open')).toBe('open');
    expect(phaseFrom(' open ')).toBe('open');
  });

  it('is before launch for the API default, first-person and closed', () => {
    expect(phaseFrom(undefined)).toBe('prelaunch');
    expect(phaseFrom('')).toBe('prelaunch');
    expect(phaseFrom('first-person')).toBe('prelaunch');
    expect(phaseFrom('closed')).toBe('prelaunch');
  });

  it('refuses a value the API would refuse', () => {
    expect(() => phaseFrom('maybe')).toThrow(/SIGNUPS/);
    expect(() => phaseFrom('Open')).toThrow(/SIGNUPS/);
  });
});

describe('phaseMismatch', () => {
  it('is quiet when the site and the API agree', () => {
    expect(phaseMismatch('open', 'open')).toBeNull();
    expect(phaseMismatch('prelaunch', 'closed')).toBeNull();
    expect(phaseMismatch('prelaunch', 'set_up')).toBeNull();
  });

  it('stops a site that says open while the API takes no accounts', () => {
    expect(phaseMismatch('open', 'closed')?.message).toMatch(/SIGNUPS/);
    expect(phaseMismatch('open', 'set_up')?.message).toMatch(/SIGNUPS/);
  });

  it('stops a site that says not yet while the API takes accounts', () => {
    expect(phaseMismatch('prelaunch', 'open')?.message).toMatch(/SIGNUPS/);
  });
});

describe('the hosted networks', () => {
  it('give every network a state, so a new network is never claimed by accident', () => {
    expect(Object.keys(HOSTED_NETWORKS).sort()).toEqual([...NETWORKS].sort());
  });

  it('name only the live ones, in the site order: Bluesky, Mastodon, Discord, LinkedIn, Threads, Telegram, then X', () => {
    expect([...SITE_NETWORK_ORDER].sort()).toEqual([...NETWORKS].sort());
    const live = SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === 'live');
    expect(liveNetworkNames()).toEqual(live.map((network) => RULES[network].name));
    expect(liveNetworkNames()).toEqual(['Bluesky', 'Mastodon', 'Discord', 'LinkedIn', 'Telegram', 'X']);
  });

  it('give every network that is not hidden its line for its network page', () => {
    for (const network of NETWORKS.filter((n) => HOSTED_NETWORKS[n] !== 'hidden')) {
      expect(NETWORK_LINES[network], `add a line for "${network}" to NETWORK_LINES`).toBeTruthy();
    }
  });
});

describe('networksSentence', () => {
  it('joins names the way a sentence does', () => {
    expect(networksSentence([])).toBe('');
    expect(networksSentence(['Bluesky'])).toBe('Bluesky');
    expect(networksSentence(['Bluesky', 'LinkedIn'])).toBe('Bluesky and LinkedIn');
    expect(networksSentence(['Bluesky', 'LinkedIn', 'X'])).toBe('Bluesky, LinkedIn and X');
  });
});

describe('FEATURES', () => {
  it('claim nothing that is not built yet', () => {
    expect(FEATURES).toEqual({ aiDrafting: false, billing: false, export: false, foundingOpen: false, inAppDelete: false, plansShown: true, repoPublic: false, xImagePostsConfirmed: false });
  });
});

describe('the questions about networks', () => {
  it('says each answer as whole sentences, for one network or several', () => {
    expect(networksAnswer(['Bluesky'])).toBe('You can schedule posts on Bluesky.');
    expect(networksAnswer(['Bluesky', 'LinkedIn'])).toBe('You can schedule posts on Bluesky and LinkedIn.');
    expect(networksAnswer(['Bluesky','X'])).toBe('Free covers Bluesky. X requires a paid plan. Paid plans aren’t available yet.');
    expect(networksAnswer(['Bluesky','X'], true)).toBe('Free covers Bluesky. X requires a paid plan.');
    expect(soonAnswer([])).toBeNull();
    expect(soonAnswer(['Threads'])).toBe('You can preview posts for Threads. Posting there is not available yet.');
    expect(soonAnswer(['LinkedIn', 'X'])).toBe('You can preview posts for LinkedIn and X. Posting there is not available yet.');
  });
});

describe('the email list', () => {
  it('opens only once the privacy page is among the site pages (decided 25 Nov)', () => {
    expect(emailListOpen([])).toBe(false);
    expect(emailListOpen([{ href: '/how-it-works' }])).toBe(false);
    expect(emailListOpen([{ href: PRIVACY_HREF }])).toBe(true);
  });

  it('is open: the privacy page exists (26 Nov 2026)', () => {
    expect(emailListOpen()).toBe(true);
  });

  it('names every legal page a reviewer looks for, each at its own address', () => {
    const legal = SITE_PAGES.filter((page) => page.group === 'legal').map((page) => page.href);
    expect(legal).toEqual(['/privacy', '/data-deletion', '/terms', '/refunds']);
  });
});

describe('LOAD_TEST, the numbers the home page quotes', () => {
  it('quotes the measured burst run of docs/load-test.md, with its date, and never the hosted copy', async () => {
    const { readFileSync } = await import('node:fs');
    const doc = readFileSync(new URL('../../../docs/load-test.md', import.meta.url), 'utf8');
    const { LOAD_TEST } = await import('./site-claims');
    // The burst row of the day measured: its posts, 0 sent twice, all posted, and the worst lateness, read from the doc.
    const day = LOAD_TEST.measuredOn.split(' ').slice(0, 2).join(' ');
    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const row = doc.split('\n').find((line) => line.startsWith('| `burst`') && line.includes(`(${day}`));
    expect(row, `a burst row dated ${day} in docs/load-test.md`).toBeDefined();
    expect(row).toMatch(new RegExp(`\\| ${LOAD_TEST.posts} in one minute[^|]*\\| 0 \\| ${LOAD_TEST.posts} posted \\| [^|]*/ ${escape(String(LOAD_TEST.latestSeconds))} s \\|`));
    expect(LOAD_TEST.line).toContain(LOAD_TEST.measuredOn);
    expect(LOAD_TEST.line).toContain(String(LOAD_TEST.latestSeconds));
    expect(LOAD_TEST.line).toContain('stand-in network');
    expect(LOAD_TEST.line).not.toMatch(/hosted|app\.builtiz\.com|live/i);
  });

  it('says what the run did not cover, as docs/load-test.md does: one computer, and no real social account', async () => {
    const { readFileSync } = await import('node:fs');
    const doc = readFileSync(new URL('../../../docs/load-test.md', import.meta.url), 'utf8');
    const { LOAD_TEST, LOAD_TEST_CAVEATS } = await import('./site-claims');
    const day = LOAD_TEST.measuredOn.split(' ').slice(0, 2).join(' ');
    const row = doc.split('\n').find((line) => line.startsWith('| `burst`') && line.includes(`(${day}`))!;
    // The doc's own caveats for that run: everything on one machine, and posts with no social account.
    expect(doc).toMatch(/Everything here runs on one machine/);
    expect(row).toMatch(/no social account/);
    expect(row).toMatch(/A post with a social account is not load tested yet/);
    // And the line on the home page says both, beside the numbers.
    expect(LOAD_TEST.line).toContain(LOAD_TEST_CAVEATS.machine);
    expect(LOAD_TEST.line).toContain(LOAD_TEST_CAVEATS.account);
    expect(LOAD_TEST.line.indexOf(LOAD_TEST_CAVEATS.account)).toBeLessThan(LOAD_TEST.line.indexOf(String(LOAD_TEST.posts)));
  });
});

describe('the home page promise', () => {
  it('explains uncertainty by account without promising delivery or an automatic retry', () => {
    expect(PRODUCT_LINES.delivery).toContain('each account');
    expect(PRODUCT_LINES.delivery).toContain('may ask you to check the network');
    expect(PRODUCT_LINES.delivery).not.toMatch(/posts each post once|or marks it Failed|sends the post again/i);
  });

  it('separates manual review from assistant scheduling authority', () => {
    expect(startingChoice(null, ['a', 'b'])).toEqual({ canPost: true, socialAccountIds: ['a', 'b'] });
    expect(HOME_WORDS.scheduling).toContain('scheduling enabled and all eligible accounts selected');
    expect(HOME_WORDS.scheduling).toContain('prevent the assistant from scheduling or posting');
    expect(HOME_WORDS.chat).toContain('can’t check what you agreed to in chat');
    expect(PRODUCT_LINES.promises[0]).toBe('You choose which accounts your assistant can post to.');
    expect(PRODUCT_LINES.asks).toContain('Drafts only');
    expect(PRODUCT_LINES.asks).toContain('your assistant can post to the accounts you choose');
    expect(PRODUCT_LINES.asks).toContain('cannot check what you agreed to in chat');
    expect(PRODUCT_LINES.asks).toContain('You can unschedule a post until posting starts.');
  });
});

describe('the home page\'s words (HOME_WORDS, the 13 Dec site audit)', () => {
  const web = join(__dirname, '..');
  const home = readFileSync(join(web, 'app/(site)/site/page.tsx'), 'utf8');

  it('are all in lib, where the copy check reads them: the page types no sentence of its own', () => {
    // No question, answer or sentence in quotes in the page; its words come from HOME_WORDS and the lists beside it.
    // Read as JSX, so code (`=>`) is never taken for text: a sentence is words ending in . ? or !, whatever its case,
    // typed between tags, as a string in braces, or as a `q`; a heading's few words ("Where Builtiz posts") are not one.
    const sentence = (text: string) => /\p{L}{2,}/u.test(text) && /[.?!]\s*$/.test(text.trim());
    const typed: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isJsxText(node) && sentence(node.text)) typed.push(node.text.trim());
      if (ts.isJsxAttribute(node) && node.name.getText() === 'q' && node.initializer) {
        const init = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
        if (init && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) || ts.isTemplateExpression(init))) typed.push(`q=${init.getText()}`);
      }
      if (ts.isJsxExpression(node) && node.expression && (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression)) && sentence(node.expression.text)) typed.push(node.expression.text);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile('page.tsx', home, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    expect(typed).toEqual([]);
    expect(home).toContain('HOME_WORDS.demo.a');
  });

  it('keeps the home page\'s headline, titles and questions as written, so a change to them is a choice someone sees', () => {
    const { marketingHeadline: headline, subline, weekTitle, deliveryTitle, promisesTitle, questionsTitle, launchTitle, now, networksQ, asksQ, demo, cost } = HOME_WORDS;
    expect({ headline, subline, weekTitle, deliveryTitle, promisesTitle, questionsTitle, launchTitle, questions: [now.q, networksQ, asksQ, demo.q, cost.q] }).toEqual({
      headline: 'One update. A different post for each network.',
      subline: 'Edit each version yourself or with your AI assistant. Schedule posts and check each result.',
      weekTitle: 'See your whole week.',
      deliveryTitle: 'What happened to my post?',
      promisesTitle: 'You choose who can post',
      questionsTitle: 'Questions',
      launchTitle: 'Get an email when Builtiz opens.',
      questions: ['Can I use Builtiz now?', 'Which networks does Builtiz post on?', 'Will Builtiz post without asking?', 'Is the demo saved anywhere?', 'What does Builtiz cost?'],
    });
  });

  it('says the demo sends nothing you type, which stays true while the demo calls no address and counts only that it was used', () => {
    expect(HOME_WORDS.demo.a).toBe('No. The demo runs in your browser. Nothing you type in it is sent to Builtiz.');
    for (const file of ['components/site/demo.tsx', 'lib/site-demo.ts']) {
      const code = readFileSync(join(web, file), 'utf8');
      expect(code, file).not.toMatch(/\bfetch\(|sendBeacon|XMLHttpRequest|localStorage|sessionStorage|WebSocket/);
      // An event names what happened, with no fields: never what was typed (lib/site-analytics.ts holds the allowlist).
      for (const call of code.match(/siteEvent\([^)]*\)/g) ?? []) expect(call, file).toMatch(/^siteEvent\(SITE_EVENTS\.\w+\)$/);
    }
  });

  it('asks "Can I use Builtiz now?" with the form below while the list is open, and with launch alone when it is not', () => {
    expect(HOME_WORDS.now.withList).toContain('Leave your email below');
    expect(HOME_WORDS.now.withoutList).not.toMatch(/email/i);
    for (const line of [HOME_WORDS.now.withList, HOME_WORDS.now.withoutList, CLOSED_WORDS]) expect(line).not.toMatch(/\d|January|February|soon|week/i);
  });

  it('says "not open yet" in one sentence everywhere: the home, pricing notice and the line under a page\'s lead', () => {
    // Its words by value, as the Register (13 Dec, 5) settled them.
    expect(CLOSED_WORDS).toBe('Builtiz is not open to new accounts yet.');
    expect(HOME_WORDS.launchLine).toBe(CLOSED_WORDS);
    expect(closedLine({ prelaunch: true, emailList: true })).toEqual({ words: CLOSED_WORDS, email: true });
    expect(closedLine({ prelaunch: false, emailList: true })).toBeNull();
    expect(pricingNotice({ prelaunch: true, emailList: true }).rest).toBe(CLOSED_WORDS);
    expect(readFileSync(join(web, 'lib/site-assistant-pages.ts'), 'utf8')).toContain('closed: CLOSED_WORDS');
  });

  it('draws the line under the header of every page whose steps need an account, from one piece', () => {
    for (const page of ['networks/page.tsx', 'networks/[network]/page.tsx', 'assistants/page.tsx', 'assistants/[assistant]/connection-guide.tsx']) {
      const code = readFileSync(join(web, 'app/(site)/site', page), 'utf8');
      expect(code, page).toContain('<ClosedLine />');
      expect(code, page).not.toContain('closedLine(');
    }
  });
});

describe('a network whose review is not asked for yet', () => {
  it('says "not open yet" and that Builtiz is getting ready to ask, never that a review is under way (15 Dec 2026)', async () => {
    const { reviewLabel, reviewLine } = await import('./site-claims');
    expect(reviewLine('instagram')).toBe("Instagram is not open yet. Builtiz is getting ready to ask Meta to check how it uses Instagram. Until Meta approves, only Builtiz's test accounts can connect Instagram.");
    expect(reviewLine('youtube')).toBe("YouTube is not open yet. Builtiz is getting ready to ask Google to check how it uses YouTube. Until Google approves, only Builtiz's test accounts can connect YouTube.");
    for (const network of ['instagram', 'youtube'] as const) {
      expect(reviewLabel(network)).toBe('Not open yet.');
      expect(reviewLine(network)).not.toMatch(/in review|is reviewing/i);
    }
  });
});
