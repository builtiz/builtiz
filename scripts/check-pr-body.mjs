#!/usr/bin/env node
// Checks a pull request's title and description (decided 10 Dec 2026: rules that run, not prose).
// Every pull request into dev: a "**Scope:**" line with words after it; no claude.ai link but a session's
// (docs/public-repo.md: strangers cannot open one); no founder's name in the title or the description.
// A pull request that changes a public page (apps/web/app/(site), apps/web/components/site, apps/web/lib/site-*,
// tests excepted) also needs a "## Preview" section with a link a stranger can open (a preview address or an
// uploaded screenshot), and a "## Audits" section with one line per lens, UX, design and accessibility, each
// giving a number ("- UX: 3 found, 3 fixed", or a table row "| UX | 3 |"). HTML comments and fenced code are
// dropped first, so the template's own hints never pass.
//
// CI passes the description in PR_BODY and the title in PR_TITLE, never in the command, and the changed files as
// --range <base>...<head>. By hand: PR_BODY="$(cat body.md)" node scripts/check-pr-body.mjs --range origin/dev...HEAD
import { execFileSync } from 'node:child_process';
import { namesIn } from './check-names.mjs';

const SITE_FILES = [/^apps\/web\/app\/\(site\)\//, /^apps\/web\/components\/site\//, /^apps\/web\/lib\/site-/];
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
// A session link opens only for its owner and is allowed; so is the bare claude.ai/code. Every other claude.ai
// address (artifacts in any form, Projects, chats, shares) is a private document.
const CLAUDE_LINK = /claude\.ai\/[^\s)<>\]"']*/gi;
const ALLOWED_CLAUDE_LINK = /^claude\.ai\/code(\/session_[\w-]+)?\/?$/i;
const NOT_OPENABLE = /^https?:\/\/(?:[^/]*\.)?(?:claude\.ai|localhost|127\.0\.0\.1|0\.0\.0\.0)(?:[:/]|$)/i;
const LENSES = [
  ['UX', 'ux'],
  ['design', 'design'],
  ['accessibility', 'accessibility|a11y'],
];

/** True for a file that draws a public page on builtiz.com. */
export function isSiteFile(path) {
  return SITE_FILES.some((rule) => rule.test(path)) && !TEST_FILE.test(path);
}

/** The description without HTML comments (an unclosed one hides the rest on GitHub) and without fenced code. */
export function readable(body) {
  const text = body.replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?(-->|$)/g, '');
  const kept = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) kept.push(line);
  }
  return kept.join('\n');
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
export function problems({ body = '', title = '', files = [] }) {
  const text = readable(body);
  const found = [];

  const scope = text.match(/^[ \t>*+-]*\*\*Scope(?::\*\*|\*\*:)[ \t]*(.*)$/im);
  if (!scope || !scope[1].trim()) {
    found.push('A "**Scope:**" line: what this pull request covers, and what it leaves out on purpose.');
  }
  // The whole description is read for links and names, comments and code included: they go public too.
  const privateLinks = [...`${title}\n${body}`.matchAll(CLAUDE_LINK)].filter((match) => !ALLOWED_CLAUDE_LINK.test(match[0]));
  if (privateLinks.length > 0) {
    found.push('No claude.ai link other than the session link: strangers cannot open it, and it goes public at launch. Name a decision by its date and what it says.');
  }
  if (namesIn(Buffer.from(`${title}\n${body}`)).length > 0) {
    found.push('No personal name in the title or the description: write "the founder" (docs/public-repo.md).');
  }

  const siteFiles = files.filter(isSiteFile);
  if (siteFiles.length > 0) {
    const where = `it changes ${siteFiles.length} public-page file${siteFiles.length === 1 ? '' : 's'}, such as ${siteFiles[0]}`;
    const preview = section(text, 'Preview') ?? '';
    const openable = [...preview.matchAll(/https?:\/\/[^\s)<>\]"']+/g)].filter((match) => !NOT_OPENABLE.test(match[0]));
    if (openable.length === 0) {
      found.push(`A "## Preview" section with the preview link, or screenshots at 1280 and 390 px uploaded to GitHub (${where}). A claude.ai or localhost link does not count: strangers cannot open it.`);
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
  if (!range) console.log('check-pr-body: no --range given, so no changed files were read and the public-page rules were not checked.');
  // -z keeps paths with accents or spaces as they are; without it git quotes them.
  const files = range
    ? execFileSync('git', ['diff', '-z', '--name-only', range], { encoding: 'utf8' }).split('\0').filter(Boolean)
    : [];
  const found = problems({ body: process.env.PR_BODY ?? '', title: process.env.PR_TITLE ?? '', files });
  if (found.length === 0) {
    console.log(`check-pr-body: the description is complete (${files.filter(isSiteFile).length} public-page files changed).`);
    return;
  }
  console.error('check-pr-body: the pull request description needs:');
  found.forEach((problem, index) => console.error(`  ${index + 1}. ${problem}`));
  console.error('Edit the description on GitHub; this check runs again by itself.');
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
