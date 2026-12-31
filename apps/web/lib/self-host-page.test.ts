import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { guideAnchor, guideHref, IN_THE_GUIDE, selfHostSections, WAITING, type SelfHostSection } from './self-host-page';
import { PUBLISHED_RELEASE } from './site-pages';

/**
 * Holds /docs/self-host to docs/self-host.md. CI runs it on a pull request of Markdown files alone too (the `check`
 * job runs the web app's tests on every one), so a change to the guide cannot pass without a look at the page.
 */
const guide = readFileSync(join(__dirname, '../../../docs/self-host.md'), 'utf8');

/** The release the guide tells people to get, or null while it still builds from the source. */
const releaseOf = (text: string) => text.match(/git clone --branch v(\d+\.\d+\.\d+)/)?.[1] ?? null;
const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0;
/** A release's number, hidden, so a new number alone is never a difference. */
const masked = (text: string) => text.replace(/v\d+\.\d+\.\d+/g, 'vX').replace(/\s+/g, ' ').trim();

/** Each heading (## and ###) with the text up to the next one. Lines inside a code block are never headings. */
function sectionsOf(text: string): Map<string, string> {
  const found = new Map<string, string>();
  let title = '';
  let code = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) code = !code;
    const heading = code ? null : line.match(/^#{2,3} (.+)$/);
    if (heading) {
      title = heading[1]!.trim();
      if (found.has(title)) throw new Error(`The guide has two sections named "${title}".`);
      found.set(title, '');
    } else if (title) found.set(title, `${found.get(title)}${line}\n`);
  }
  return found;
}
const commandsOf = (text: string) => [...text.matchAll(/^\s*```bash\n([\s\S]*?)^\s*```/gm)].map((match) => masked(match[1]!));
const fingerprint = (text: string) => createHash('sha256').update(masked(text)).digest('hex').slice(0, 12);

function pageCommands(section: SelfHostSection): string[] {
  return section.blocks
    .flatMap((block) => ('command' in block ? [block.command] : 'steps' in block ? block.steps.flatMap((step) => (step.command ? [step.command] : [])) : []))
    .map(masked);
}

/** The numbers, addresses and names in a section's words: each must be in the guide's section too. */
function facts(section: SelfHostSection): string[] {
  const said = section.blocks.flatMap((block) => ('text' in block ? [block.text] : 'bullets' in block ? block.bullets : 'steps' in block ? block.steps.map((step) => step.text) : 'warning' in block ? [block.warning] : []));
  return said.flatMap((text) => text.match(/`[^`]+`|\d+(?:\.\d+)*(?: [GM]B)?/g) ?? []).map((fact) => fact.replaceAll('`', ''));
}

/** Every way the page differs from a guide, in words that say what to do. */
function differences(sections: SelfHostSection[], text: string): { section: string; problem: string }[] {
  const parts = sectionsOf(text);
  const found: { section: string; problem: string }[] = [];
  for (const section of sections) {
    const part = parts.get(section.title);
    if (part === undefined) {
      found.push({ section: section.title, problem: 'the guide has no section with this heading' });
      continue;
    }
    const inGuide = commandsOf(part);
    let from = 0;
    for (const command of pageCommands(section)) {
      const at = inGuide.indexOf(command, from);
      if (at < 0) found.push({ section: section.title, problem: `the guide does not have this command here, or not in this order: ${command}` });
      else from = at + 1;
    }
    for (const fact of facts(section)) {
      if (!new RegExp(`(?<![\\w.])${fact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(part)) found.push({ section: section.title, problem: `the page says "${fact}" and the guide does not say it here` });
    }
    if (fingerprint(part) !== section.readFrom) {
      found.push({ section: section.title, problem: `the guide's section changed. Read both, fix the page if it needs it, then set readFrom to '${fingerprint(part)}'` });
    }
  }
  for (const { heading } of IN_THE_GUIDE) if (!parts.has(heading)) found.push({ section: heading, problem: 'the page links to this heading, and the guide has none' });
  return found;
}

const page = selfHostSections({ version: '0.1.0' });

describe('the self-host page and its guide', () => {
  it('says nothing the guide does not, once the guide names a release', () => {
    const named = releaseOf(guide);
    if (!named) {
      // Before the first release the guide builds from the source, so the page waits and the site shows none.
      expect(guide, 'the guide names no release and does not say why').toContain('There is no numbered release yet');
      expect(PUBLISHED_RELEASE, 'the site names a release the guide does not').toBeNull();
      return;
    }
    if (PUBLISHED_RELEASE) expect(newer(PUBLISHED_RELEASE.version, named), 'the site names a release the guide does not know yet').toBe(false);
    const found = differences(page, guide);
    const waiting = new Set(WAITING.map((one) => one.section));
    expect(found.filter((one) => !waiting.has(one.section))).toEqual([]);
    for (const one of WAITING) {
      expect(one.after, `${one.section}: another release is out, so change the page and take this off the list`).toBe(PUBLISHED_RELEASE?.version);
      expect(found.map((each) => each.section), `${one.section} matches again: take it off the list`).toContain(one.section);
      expect(one.why.length, one.section).toBeGreaterThan(20);
    }
  });

  // The check itself, on a small guide made here, so it is known to fail when it should.
  const small: SelfHostSection[] = [{ id: 'try', title: 'Try it', readFrom: '', blocks: [{ command: 'git clone --branch v0.1.0 url', what: 'x' }, { command: 'start', what: 'y' }] }];
  const headings = IN_THE_GUIDE.map(({ heading }) => `## ${heading}\n`).join('\n');
  const madeOf = (body: string) => `## Try it\n${body}\n${headings}`;
  const good = madeOf('```bash\ngit clone --branch v0.1.0 url\n```\n\n1. Start:\n\n   ```bash\n   start\n   ```\n');
  small[0]!.readFrom = fingerprint(sectionsOf(good).get('Try it')!);

  it('passes a guide that matches, and one where only the release number moved', () => {
    expect(differences(small, good)).toEqual([]);
    expect(differences(small, good.replace('v0.1.0', 'v0.2.0'))).toEqual([]);
  });

  it.each([
    ['a changed command', good.replace('   start\n', '   start --build\n'), /does not have this command/],
    ['changed words', good.replace('Start:', 'Start it twice:'), /section changed/],
    ['commands in another order', madeOf('```bash\nstart\n```\n```bash\ngit clone --branch v0.1.0 url\n```\n'), /not in this order/],
    ['a renamed section', good.replace('## Try it', '## Have a go'), /no section with this heading/],
    ['a heading the page links to that is gone', good.replace('## Restore\n', ''), /links to this heading/],
  ])('fails on %s', (_, changed, problem) => {
    expect(differences(small, changed).map((one) => one.problem).join('\n')).toMatch(problem);
  });

  it('fails on a number or a name the page changed by itself', () => {
    const say = (text: string): SelfHostSection[] => [{ ...small[0]!, blocks: [{ text }, ...small[0]!.blocks] }];
    const told = madeOf('It needs 5 GB at `localhost`.\n```bash\ngit clone --branch v0.1.0 url\n```\n```bash\nstart\n```\n');
    const problems = (text: string) => differences(say(text), told).filter((one) => one.problem.includes('the page says')).length;
    expect(problems('About 5 GB at `localhost`.')).toBe(0);
    expect(problems('About 2 GB at `localhost`.')).toBe(1);
    expect(problems('About 5 GB at `127.0.0.1`.')).toBe(1);
    expect([newer('0.10.0', '0.9.0'), newer('0.1.0', '0.1.0')]).toEqual([true, false]);
  });

  it('links to the guide of the release a person runs, at the heading GitHub makes', () => {
    expect(guideHref({ version: '0.1.0' }, 'Back up')).toBe('https://github.com/builtiz/builtiz/blob/v0.1.0/docs/self-host.md#back-up');
    expect(guideAnchor('Is it working?')).toBe('is-it-working');
    expect(guideHref({ version: '0.2.0' })).not.toContain('#');
  });

  it('puts the release in the command that gets it, and in no other', () => {
    const commands = selfHostSections({ version: '9.8.7' }).flatMap((section) => section.blocks.flatMap((block) => ('command' in block ? [block.command] : [])));
    expect(commands.filter((command) => command.includes('9.8.7'))).toEqual(['git clone --branch v9.8.7 https://github.com/builtiz/builtiz.git']);
  });
});
