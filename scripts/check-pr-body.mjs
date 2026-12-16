#!/usr/bin/env node
// Checks a pull request's title and description (decided 10 Dec 2026: rules that run, not prose).
// Every pull request into dev: a "**Scope:**" line with words after it; no claude.ai link but a session's
// (docs/public-repo.md: strangers cannot open one); no founder's name in the title or the description.
// A pull request that changes a public page (apps/web/app/(site), apps/web/components/site, apps/web/lib/site-*,
// apps/web/public/site, apps/web/site-pictures; tests, robots.txt and sitemap.xml excepted) also needs a
// "## Preview" section with a link a stranger can open (a preview address or an uploaded screenshot), and a
// "## Audits" section with one line per lens, UX, design and accessibility, each giving a number
// ("- UX: 3 found, 3 fixed", or a table row "| UX | 3 |"). Fenced code, inline code and HTML comments are dropped
// first, so the template's own hints never pass.
//
// CI passes the description in PR_BODY and the title in PR_TITLE, never in the command, and the changed files as
// --range <base>...<head>. The blocked names come as check-names.mjs reads them (BLOCKED_NAMES, else the ignored
// .check-names.local), with the same rule when there are none: skipped locally, a warning on a fork or a pull request Dependabot opened, a failure in CI. Dependabot's description needs no scope line (PR_AUTHOR tells it). By hand: PR_BODY="$(cat body.md)" node scripts/check-pr-body.mjs --range origin/dev...HEAD
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { blockedNames, DEPENDABOT, namesIn, patternFor, withoutNames } from './check-names.mjs';

const SITE_FILES = [
  /^apps\/web\/app\/\(site\)\//,
  /^apps\/web\/components\/site\//,
  /^apps\/web\/lib\/site-/,
  /^apps\/web\/public\/site\//,
  /^apps\/web\/site-pictures\//,
];
// Tests, and the files crawlers read, draw nothing a visitor sees.
const NOT_DRAWN = /\.test\.[cm]?[jt]sx?$|\/(robots\.txt|sitemap\.xml)\//;
// A session link opens only for its owner and is allowed; so are claude.ai itself and the bare claude.ai/code.
// Every other claude.ai address (artifacts in any form, Projects, chats, shares) is a private document.
const CLAUDE_LINK = /claude\.ai(?::\d+)?\/?[^\s)<>\]"'`*]*/gi;
const ALLOWED_CLAUDE_LINK = /^claude\.ai(?::\d+)?(\/|\/code\/?|\/code\/session_[\w-]+\/?)?$/i;
// Addresses only the author's own computer or network can open.
const NOT_OPENABLE =
  /^https?:\/\/(?:[^/@]*@)?(?:(?:[^/]*\.)?claude\.ai|localhost\.?|[^/:]*\.local|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?:[:/]|$)|^https?:\/\/\[/i;
const LENSES = [
  ['UX', 'ux'],
  ['design', 'design'],
  ['accessibility', 'accessibility|a11y'],
];

/** True for a file that draws a public page on builtiz.com. */
export function isSiteFile(path) {
  return SITE_FILES.some((rule) => rule.test(path)) && !NOT_DRAWN.test(path);
}

/**
 * The description as GitHub shows it to a reader, with code taken out: fenced blocks first (a fence closes only on
 * its own marker), then inline code, then HTML comments, where an unclosed one hides the rest as it does on GitHub.
 */
export function readable(body) {
  const kept = [];
  let fence = null;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const marker = line.match(/^\s*(```|~~~)/)?.[1];
    if (fence) {
      if (marker === fence) fence = null;
    } else if (marker) {
      fence = marker;
    } else {
      kept.push(line);
    }
  }
  return kept.join('\n').replace(/`[^`\n]*`/g, '').replace(/<!--[\s\S]*?(-->|$)/g, '');
}

/** The lines under the first "## {name}" heading, up to the next heading of level 1 or 2; null when there is none. */
export function section(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${name}\\b`, 'i').test(line.trim()));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line.trim()));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

/** True when a line gives this lens a number: "- UX: 3 found", "**UX:** 0", "| UX | 3 |". */
function countsLens(line, words) {
  const lens = new RegExp(`^\\s*(?:[-*+]\\s+|\\|\\s*)?(?:\\*\\*)?(?:${words})\\b(?:\\*\\*)?\\s*[:|]\\s*(?:\\*\\*)?\\s*\\d`, 'i');
  return lens.test(line);
}

/** What the description still needs, in plain words; empty when it passes. */
export function problems({ body = '', title = '', files = [], names = [], author = '' }) {
  const text = readable(body);
  const found = [];

  const scope = text.match(/^[ \t>*+-]*\*\*Scope(?::\*\*|\*\*:)[ \t]*(.*)$/im);
  // Dependabot writes its own description, which no template shapes; every other rule holds for it too.
  if (author !== DEPENDABOT && (!scope || !scope[1].trim())) {
    found.push('A "**Scope:**" line: what this pull request covers, and what it leaves out on purpose.');
  }
  // The whole description is read for links and names, comments and code included: they go public too.
  const privateLinks = [...`${title}\n${body}`.matchAll(CLAUDE_LINK)]
    .map((match) => match[0].replace(/[.,;:!?]+$/, ''))
    .filter((link) => !ALLOWED_CLAUDE_LINK.test(link));
  if (privateLinks.length > 0) {
    found.push('No claude.ai link other than the session link: strangers cannot open it, and it goes public at launch. Name a decision by its date and what it says.');
  }
  if (names.length > 0 && namesIn(Buffer.from(`${title}\n${body}`), patternFor(names)).length > 0) {
    found.push('No personal name in the title or the description: write "the founder" (docs/public-repo.md).');
  }

  const siteFiles = files.filter(isSiteFile);
  if (siteFiles.length > 0) {
    const where = `it changes ${siteFiles.length} public-page file${siteFiles.length === 1 ? '' : 's'}, such as ${siteFiles[0]}`;
    const preview = section(text, 'Preview') ?? '';
    const openable = [...preview.matchAll(/https?:\/\/[^\s)<>\]"'`]+/gi)].filter((match) => !NOT_OPENABLE.test(match[0]));
    if (openable.length === 0) {
      found.push(`A "## Preview" section with the preview link, or screenshots at 375 and 1280 px uploaded to GitHub (${where}). A claude.ai or local address does not count: strangers cannot open it.`);
    }
    const audits = (section(text, 'Audits') ?? '').split('\n');
    const missing = LENSES.filter(([, words]) => !audits.some((line) => countsLens(line, words))).map(([name]) => name);
    if (missing.length > 0) {
      found.push(`A "## Audits" section with one line per lens giving its number, for ${missing.join(', ')}, from the site-auditor agent, such as "- UX: 3 found, 3 fixed" (${where}).`);
    }
  }
  return found;
}

function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--range');
  const range = at === -1 ? undefined : args[at + 1];
  if (at !== -1 && !range) {
    console.error('check-pr-body: --range needs a value, such as origin/dev...HEAD.');
    process.exit(1);
  }
  if (!range) console.log('check-pr-body: no --range given, so no changed files were read and the public-page rules were not checked.');
  // -z keeps paths with accents or spaces as they are; --no-renames lists a moved file under its old path too.
  const files = range
    ? execFileSync('git', ['diff', '-z', '--no-renames', '--name-only', range], { encoding: 'utf8' }).split('\0').filter(Boolean)
    : [];
  const inCi = process.env.GITHUB_ACTIONS === 'true';
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const names = blockedNames({ inCi, root });
  if (names.length === 0) {
    const skipped = 'check-pr-body: no blocked names set (BLOCKED_NAMES or .check-names.local), so the title and the description were not read for names.';
    const then = withoutNames({ inCi });
    if (then === 'skip') console.log(skipped);
    else if (then === 'warn') console.log(`::warning::${skipped}`);
    else {
      console.error('check-pr-body: BLOCKED_NAMES is empty in CI; the name check cannot run.');
      process.exit(1);
    }
  }
  // GitHub masks a secret only as its whole value. Ask it to mask each word too, before anything else is printed.
  if (inCi) for (const name of names) console.log(`::add-mask::${name}`);
  const found = problems({ body: process.env.PR_BODY ?? '', title: process.env.PR_TITLE ?? '', files, names, author: process.env.PR_AUTHOR ?? '' });
  if (found.length === 0) {
    console.log(`check-pr-body: the description is complete (${files.filter(isSiteFile).length} public-page files changed).`);
    return;
  }
  console.error('check-pr-body: the pull request description needs:');
  found.forEach((problem, index) => console.error(`  ${index + 1}. ${problem}`));
  console.error('Edit the description on GitHub; this check runs again by itself.');
  process.exit(1);
}

// Run as a command, through a link or a folder with spaces too, but not when a test imports it.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
