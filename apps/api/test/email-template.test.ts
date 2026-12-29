import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { box, button, emailHtml, link, say, writeEmail } from '../src/email-template.js';
import { SITE } from '../src/hosted.js';
import { APP, everyEmail, HOSTILE } from './every-email.js';

/** The addresses a press in the HTML opens, as the browser reads them. */
const linksIn = (html: string) => [...html.matchAll(/<a href="([^"]*)"/g)].map(([, url]) => url!.replaceAll('&amp;', '&'));
const seen = (html: string) => html.replace(/<style[\s\S]*?<\/style>|<[^>]*>/g, ' ').replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/\s+/g, ' ');
const all = Object.entries(everyEmail());

describe('an email written once, as plain text and as HTML', () => {
  const email = writeEmail({ to: 'ada@builtiz.test', subject: 'One & two', preview: 'What to do.', blocks: [say('Do it here:'), button('Do it', `${APP}/a?b=1&c=2`), box('Name: Ada\nPlace: London'), link('Look', `${APP}/look`)] });

  it('writes the address where the HTML has a button or a link', () => {
    expect(email.text).toBe(`Do it here:\n\n${APP}/a?b=1&c=2\n\nName: Ada\nPlace: London\n\n${APP}/look`);
  });

  it('draws the button with its address below it, for a mail app that draws no button', () => {
    const html = emailHtml(email, APP)!;
    expect(linksIn(html)).toEqual([`${APP}/a?b=1&c=2`, `${APP}/a?b=1&c=2`, `${APP}/look`, APP]);
    expect(seen(html)).toContain(`open this link: ${APP}/a?b=1&c=2`);
    expect(html).toContain('Name: Ada<br>Place: London');
    expect(html).toContain('<title>One &amp; two</title>');
  });

  it('writes no HTML for an email that is plain text alone', () => {
    expect(emailHtml({ to: 'help@builtiz.test', subject: 'Help', text: 'Question' }, APP)).toBeUndefined();
  });
});

/** Builtiz's own places: this copy's app, and the public pages (the terms, what a deletion leaves). */
const OURS = [APP, SITE];
/** The one email with nothing to open: the account is gone, and a copy someone else runs has no page about it. */
const NOTHING_TO_OPEN = ['account-deleted-self-hosted'];

describe.each(all)('the email "%s"', (name, email) => {
  const html = emailHtml(email, APP)!;

  it('says in HTML every word the plain text says', () => {
    const page = seen(html);
    // An address is the next case's: under a link the page shows its label.
    const lines = email.text.split('\n').filter((line) => line && !OURS.some((origin) => line.startsWith(origin)));
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(page).toContain(line.replace(/\s+/g, ' ').trim());
    for (const block of email.blocks!) if ('label' in block) expect(page).toContain(block.label);
  });

  it('opens the same addresses in both, all of them ours', () => {
    const inText = [...email.text.matchAll(/https?:\/\/\S+/g)].map(([url]) => url);
    const inHtml = linksIn(html);
    expect(inHtml.at(-1)).toBe(APP); // the last line's: which copy of Builtiz wrote
    expect(new Set(inHtml.slice(0, -1))).toEqual(new Set(inText));
    for (const url of inHtml) expect(OURS).toContain(new URL(url).origin);
  });

  it('has one heading and one button, a subject that fits and a preview of its own', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(email.blocks!.filter((block) => block.kind === 'button')).toHaveLength(NOTHING_TO_OPEN.includes(name) ? 0 : 1);
    expect(email.subject.length).toBeLessThanOrEqual(50);
    expect(email.preview!.length).toBeGreaterThan(0);
    expect(email.preview!.length).toBeLessThanOrEqual(90);
    // A button's own paragraph leads to it, so the plain text never shows an address nothing introduces.
    email.blocks!.forEach((block, n) => {
      if (block.kind === 'button') expect(email.blocks![n - 1]).toMatchObject({ kind: 'text', text: expect.stringMatching(/:$/) });
    });
  });

  it('keeps to 25 words a sentence once its counts and names are in it', () => {
    for (const block of email.blocks!) {
      if (block.kind !== 'text') continue;
      for (const sentence of block.text.split(/(?<=[.?!])\s+/)) expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(25);
    }
  });
});

it('speaks of one post as one', () => {
  const { 'needs-reconnecting-telegram': reconnect, 'restore-checking': restore } = everyEmail();
  expect(reconnect!.text).toContain('1 post is on hold. It posts at its time once you reconnect. If its time passes first, it waits for you.');
  expect(reconnect!.preview).toBe('1 post waits on hold until you reconnect.');
  expect(restore!.text).toContain('Open Builtiz to see it:');
});

it('links each list of late posts it names, not only the one the button opens', () => {
  const { 'late-both-kinds': both, 'late-failed-and-to-check': other } = everyEmail();
  expect(both!.text).toContain(`The failed one is under Failed:\n\n${APP}/?view=failed`);
  expect(other!.text).toContain(`say under Scheduled whether it is there:\n\n${APP}/?view=scheduled`);
});

describe('words from outside', () => {
  it('stay words: never a tag, an attribute or an address to press', () => {
    const carried = { text: 0, box: 0 };
    for (const [name, email] of Object.entries(everyEmail(HOSTILE))) {
      const html = emailHtml(email, APP)!;
      for (const block of email.blocks!) if ('text' in block && block.text.includes('evil.test')) carried[block.kind] += 1;
      expect(html.match(/<img /g), name).toHaveLength(1); // Builtiz's icon
      expect(html, name).not.toContain('onerror="');
      expect(linksIn(html).filter((url) => !OURS.includes(new URL(url).origin)), name).toEqual([]);
      expect(`${email.subject} ${email.preview}`, name).not.toMatch(/evil|<|>/);
    }
    // The case means nothing unless the words reached both kinds: Builtiz's own sentences (a handle) and a box.
    expect(carried.text).toBeGreaterThanOrEqual(5);
    expect(carried.box).toBeGreaterThanOrEqual(7);
  });
});

it('writes every email a person gets with the shared template', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '../src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
  // Each subject written in a file is counted against its calls, so one email built by hand beside others is seen too.
  const byHand = files.flatMap((file) => {
    const code = readFileSync(join(src, file), 'utf8');
    const subjects = code.match(/(?:^|[{,])\s*subject: (?!string|email\.subject)/gm)?.length ?? 0;
    const written = code.match(/(?<!function )\bwriteEmail\(\{/g)?.length ?? 0;
    return subjects === written ? [] : [file.split(sep).join('/')];
  });
  // The owner's alert about Builtiz's own account, and a person's message to support, are read by whoever runs the copy.
  expect(byHand.sort()).toEqual(['networks/held-email.ts', 'support.controller.ts']);
});
