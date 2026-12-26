import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { box, button, emailHtml, link, say, writeEmail } from '../src/email-template.js';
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

describe.each(all)('the email "%s"', (_name, email) => {
  const html = emailHtml(email, APP)!;

  it('says in HTML every word the plain text says', () => {
    const page = seen(html);
    // An address is the next case's: under a link the page shows its label.
    const lines = email.text.split('\n').filter((line) => line && !line.startsWith(APP));
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(page).toContain(line.replace(/\s+/g, ' ').trim());
    for (const block of email.blocks!) if ('label' in block) expect(page).toContain(block.label);
  });

  it('opens the same addresses in both, all of them ours', () => {
    const inText = [...email.text.matchAll(/https?:\/\/\S+/g)].map(([url]) => url);
    const inHtml = linksIn(html);
    expect(inHtml.at(-1)).toBe(APP); // the last line's: which copy of Builtiz wrote
    expect(new Set(inHtml.slice(0, -1))).toEqual(new Set(inText));
    for (const url of inHtml) expect(new URL(url).origin).toBe(APP);
  });

  it('has one heading and one button, a subject that fits and a preview of its own', () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(email.blocks!.filter((block) => block.kind === 'button')).toHaveLength(1);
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
  expect(restore!.text).toContain('Open Builtiz to see it:');
});

describe('words from outside', () => {
  it('stay words: never a tag, an attribute or an address to press', () => {
    let carried = 0;
    for (const [name, email] of Object.entries(everyEmail(HOSTILE))) {
      const html = emailHtml(email, APP)!;
      if (email.text.includes('evil.test')) carried += 1;
      expect(html.match(/<img /g), name).toHaveLength(1); // Builtiz's icon
      expect(html, name).not.toContain('onerror="');
      expect(linksIn(html).filter((url) => new URL(url).origin !== APP), name).toEqual([]);
      expect(`${email.subject} ${email.preview}`, name).not.toMatch(/evil|<|>/);
    }
    // The case means nothing unless the words reached some emails (the assistant's name, its address, a post's words).
    expect(carried).toBeGreaterThanOrEqual(7);
  });
});

it('writes every email a person gets with the shared template', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '../src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'));
  const senders = files.filter((file) => /^\s*subject: /m.test(readFileSync(join(src, file), 'utf8'))).map((file) => relative(src, join(src, file)).split(sep).join('/'));
  const plain = senders.filter((file) => !readFileSync(join(src, file), 'utf8').includes('writeEmail('));
  expect(senders.length).toBeGreaterThan(6);
  // The owner's alert about Builtiz's own account, and a person's message to support, are read by whoever runs the copy.
  expect(plain.sort()).toEqual(['networks/held-email.ts', 'support.controller.ts']);
});
