#!/usr/bin/env node
// Checks the words Builtiz shows people against docs/ui-copy.md.
// No new dependency: Node 22, plus the TypeScript compiler the web app already installs.
// Run from the repo root: pnpm check:copy
//
// Until the message catalogue exists, the check reads text written in components and in
// API errors and holds it to the same rules. Once the catalogue exists, that text must
// move into it, and text written in code fails.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';

const root = process.cwd();
const CATALOGUE = 'packages/messages/locales/en'; // the localization design sets this
const JSX_DIRS = ['apps/web/app', 'apps/web/components'];
// The public legal pages and their pieces: their text is read with the key `site.legal.page`, where the names of
// the services Builtiz runs on are allowed (the list of processors). Every other rule still applies.
const LEGAL_FILES = /^apps\/web\/(app\/\(site\)\/site\/(privacy|data-deletion|terms|refunds)\/|components\/site\/legal-)/;
const API_DIRS = ['apps/api/src'];
// Sentences people see that live in plain code: the web app's rules and words (lib/), and the API's emails and
// refusals. A string counts as a sentence when it has 3 words or more, starts with a capital letter or a
// placeholder, and ends with ".", "?" or "…". Files whose name holds "email", "mailer" or "reminder" are emails, and
// so is a function whose name ends in "Email" (`undoEmail`), whatever its file. In the API only emails, controllers and the MCP server's tools and answers hold words people see; the rest speak to whoever runs the copy (logs, scripts).
// Text given to an Error, `super(…)` or the console is for developers and is not read.
const SENTENCE_DIRS = ['apps/web/lib', 'apps/api/src'];
const PEOPLE_FILES = /(^|[\\/])apps[\\/]web[\\/]lib[\\/]|(email|mailer|reminder|controller)[^\\/]*\.ts$|(assistant-tools|assistant-posting|restore-settle|draft-input|approvals|mcp-server|terms-changes)\.ts$/;
// Read against the path inside the repo, never the whole one: a checkout in a folder named "emails" made every file an email.
const EMAIL_FILES = /(email|mailer|reminder)[^/]*\.ts$/;
const EMAIL_FUNCTION = /Email$/;
const PROPER_NOUNS = new Set(['Builtiz', 'X', 'LinkedIn', 'Bluesky', 'GitHub']);

const errors = [];
const warnings = [];
const notes = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warnings.push(`${where}: ${msg}`);

// 1. Banned terms live in one place: the copy-banned block in docs/ui-copy.md.
const guide = readFileSync(join(root, 'docs/ui-copy.md'), 'utf8');
const block = guide.match(/```copy-banned\n([\s\S]*?)```/);
if (!block) {
  console.error('docs/ui-copy.md has no copy-banned block.');
  process.exit(1);
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const banned = block[1]
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((line) => {
    const [term, instead = '', allowed = ''] = line.split('|').map((s) => s.trim());
    const stem = term.endsWith('*');
    const bare = stem ? term.slice(0, -1) : term;
    const caseSensitive = /[A-Z]{2}/.test(bare) && bare === bare.toUpperCase(); // DID, UTC, API
    const core = escape(bare).replace(/ /g, '\\s+');
    const re = new RegExp(`(?<![\\w-])${core}${stem ? '' : '(?![\\w-])'}`, caseSensitive ? '' : 'i');
    return { term, instead, allowed: allowed ? allowed.split(',').map((s) => s.trim()) : [], re };
  });

function walk(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    return statSync(p).isDirectory() ? walk(p, ext) : p.endsWith(ext) ? [p] : [];
  });
}
function flatten(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj)) {
    const key = `${prefix}.${k}`;
    if (typeof v === 'string') out.push([key, v]);
    else if (v && typeof v === 'object') flatten(v, key, out);
  }
  return out;
}

// ICU messages: keep only the "other" branch of plural and select, turn {name} into one word.
function plainText(msg) {
  let s = msg;
  for (let guard = 0; guard < 20; guard++) {
    const m = s.match(/\{\s*\w+\s*,\s*(plural|select|selectordinal)\s*,/);
    if (!m) break;
    let depth = 0;
    let end = -1;
    for (let i = m.index; i < s.length; i++) {
      if (s[i] === '{') depth++;
      if (s[i] === '}' && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) break;
    const body = s.slice(m.index, end + 1);
    const other = body.match(/other\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/);
    s = s.slice(0, m.index) + (other ? other[1] : '') + s.slice(end + 1);
  }
  // `code` (a field or header name in an API answer) is not checked as words.
  // A network's place (`${place}`, a Discord channel) is read as the word it stands for, so a sentence that says it
  // must name its network; a network's name (`${name}`) is read as naming one.
  return s.replace(/\{place\}/g, 'channel').replace(/\{network\}/g, 'NetworkName').replace(/\{\s*(\w+)\s*\}/g, 'Value').replace(/`[^`]*`/g, 'Code').replace(/#/g, '2');
}

const words = (s) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’.@-]*/gu) ?? [];
const syllables = (w) => {
  const v = w.toLowerCase().replace(/[^a-z]/g, '').replace(/e$/, '').match(/[aeiouy]+/g);
  return Math.max(1, v ? v.length : 1);
};
const MONTH = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*';
const hardCoded = [
  [/\b\d{1,2}:\d{2}\b/, 'a clock time'],
  [/\b\d{1,2}\s?(AM|PM|am|pm)\b/, 'a clock time'],
  [new RegExp(`\\b${MONTH}\\.?\\s+\\d`), 'a date'],
  [new RegExp(`\\b\\d{1,2}\\s+${MONTH}\\b`), 'a date'],
  [/[$€£¥]\s?\d/, 'a price'],
  [/\b(PT|PST|PDT|ET|EST|EDT|CT|CST|MT|MST|UTC|GMT|CET|CEST|IST|BST|AEST)\b/, 'a time zone abbreviation'],
];
/** Labels of other sites quoted on the public pages that hold a word the list bars (X's settings section, Mastodon's "Revoke", Meta Business's settings for Instagram, Discord's settings, Claude's and VS Code's connect labels). */
const QUOTED_LABELS = ['Apps and sessions', 'Revoke', 'Integrations'];
/**
 * The assistants' own connect labels, quoted only on their pages and in the steps (`site.assistants.page`), and the
 * lines an assistant prints that hold a word the list bars: Codex's after Allow, and its refusal after a Drafts only
 * sign-in (11 Dec 2026). A printed line (`prints`) is read as quoted, as the page draws it as the terminal's words.
 */
// Exact labels in Perplexity's custom MCP form. Only exempt them when quoted in assistant instructions.
// Exact third-party controls in Vibe, Figma Make and Replit. Limit to quoted assistant setup copy.
const PROVIDER_SETUP_LABELS = ['Connectors', 'Add Connector', 'Custom MCP Connector', 'New connector', 'Add custom connector', 'Add connector', 'My connectors', 'OAuth2.1', 'Integrations', 'Manage integrations'];
const PERPLEXITY_LABELS = ['Add MCP connector', 'Streamable HTTP'];
const ASSISTANT_QUOTED_LABELS = [...QUOTED_LABELS, ...PERPLEXITY_LABELS, ...PROVIDER_SETUP_LABELS, 'OAuth', 'HTTP (HTTP or Server-Sent Events)', 'Successfully logged in.', 'Insufficient scope', 'Submit'];
/**
 * Assistants' names that hold a word the list bars ("Bot", kept for Telegram), read as a name on the assistant pages and
 * in Settings' steps (14 Dec 2026): xAI's agent is called "Grok Bot". The word alone is still barred there.
 */
const ASSISTANT_NAMES = ['Grok Bot'];
/**
 * Names Google's policies ask the privacy policy to say as they are (14 Dec 2026, YouTube's Developer Policies III.A.2
 * and the Limited Use sentence): read as names on the legal pages only, where "API" is otherwise barred.
 */
const LEGAL_NAMES = ['YouTube API Services', 'Google API Services User Data Policy', 'Google APIs'];
/**
 * A network's own words for its places, allowed only in a sentence that names the network (decided 8 Dec 2026,
 * "Allow, scoped"): a Discord channel and its server, and a Mastodon server (Mastodon's own word, and the free tool's
 * job: "Mastodon character limit by server", 2 Dec 2026), and a YouTube channel. Such a sentence may also quote the labels above. Nowhere
 * else is "channel" or "server" a word people see.
 */
// YouTube's "channel" is where its videos go, its own word for it (14 Dec 2026, the YouTube pages and the review pack).
const NETWORK_PLACE_WORDS = { Discord: ['channel', 'channels', 'server', 'servers'], Mastodon: ['server', 'servers'], YouTube: ['channel', 'channels'] };
/**
 * Where a network's place words are allowed, by key prefix, when not everywhere: Mastodon's "server" only on the public
 * pages (9 Dec 2026), so the app's Mastodon screens still never say it (docs/ui-copy.md, "Connect by address").
 */
const NETWORK_PLACE_KEYS = { Mastodon: 'site.' };
/**
 * A network's own labels, quoted only in a sentence that names that network: Discord's settings page ("Integrations",
 * "Webhooks") and its authorize page ("Add a webhook to", read 8 Dec 2026).
 */
const NETWORK_QUOTED_LABELS = { Discord: ['Integrations', 'Webhooks', 'Add a webhook to'] };
// The network pages (lib/site-networks.ts) quote each network's own labels too, with the key `site.networks.page`.
const NETWORK_PAGE_FILES = /^apps\/web\/(lib\/site-networks\.ts|app\/\(site\)\/site\/networks\/)/;
// The free tools (lib/site-tools.ts, app/(site)/site/tools/, their components) and the public pages' search fields
// (lib/site-seo.ts) are public pages too, with the keys `site.tools.page` and `site.seo.page`.
const TOOL_PAGE_FILES = /^apps\/web\/(lib\/site-tools\.ts|app\/\(site\)\/site\/tools\/|components\/site\/mastodon-lookup\.tsx)/;
const SEO_FILES = /^apps\/web\/lib\/site-seo\.ts$/;
// The self-host page speaks to the person running the server (docs/ui-copy.md, "Where a technical word may appear"), with
// the key `selfhost.page`. The changelog names the free skill for Claude, with the key `site.changelog.page`.
const SELF_HOST_FILES = /^apps\/web\/(lib\/self-host-page\.ts|app\/\(site\)\/site\/docs\/self-host\/)/;
const CHANGELOG_FILES = /^apps\/web\/(lib\/site-changelog\.ts|app\/\(site\)\/site\/changelog\/)/;
// The AI assistant pages and the steps they share with Settings (lib/site-assistants.ts) name each assistant and quote
// its labels and commands, with the key `site.assistants.page`.
const ASSISTANT_PAGE_FILES = /^apps\/web\/(lib\/site-assistant(s|-pages)\.ts|app\/\(site\)\/site\/assistants\/)/;
// The steps in lib/site-assistants.ts are shown in Settings too ("Which assistant do you use?"), so they are also read
// with the key `settings.assistants.steps`: Settings' own rules, plus only the labels below, each quoted exactly as
// the assistant shows it.
const SETTINGS_STEP_FILES = /^apps\/web\/lib\/site-assistants\.ts$/;
const SETTINGS_STEP_LABELS = [...PERPLEXITY_LABELS, ...PROVIDER_SETUP_LABELS, 'Add a custom connector', 'OAuth', 'HTTP (HTTP or Server-Sent Events)', 'Successfully logged in.', 'Submit', 'grok.com/connectors', 'New Connector'];
// Telegram's connect form and refusals say Telegram's own words ("channel", "bot token"), with the key `telegram.connect`
// (decided 8 Dec 2026, "Allow, scoped"): only these two files, and in the API only the `TELEGRAM_REFUSALS` object.
// Every other rule still applies to them, and any other file named telegram-* is read like every file.
// Words that were text in a page and moved into lib/ (13 Dec site audit): the home page's list, and the labels in the
// list of pages (a page's label, its group's "All …" link, a footer group's title). Read whatever their shape.
const WORD_LISTS = { 'apps/web/lib/site-claims.ts': 'HOME_WORDS' };
const WORD_FIELDS = { 'apps/web/lib/site-map.ts': /^(label|all|title)$/ };
const TELEGRAM_FILES = new Set(['apps/web/components/telegram-dialog.tsx', 'apps/web/lib/telegram-connect.ts']);
const TELEGRAM_REFUSALS_FILE = 'apps/api/src/telegram-connect.controller.ts';
const TELEGRAM_REFUSALS = 'TELEGRAM_REFUSALS';

const OK_CONTRACTIONS = new Set(["don't", "doesn't", "didn't", "can't", "couldn't", "won't", "isn't", "aren't", "wasn't", "weren't", "hasn't", "haven't", "it's", "you're", "we're", "that's", "there's", "let's"]);

// The rules for one string. `key` decides where a technical word is allowed and which limits apply.
function checkText(at, key, raw) {
  const text = plainText(raw);
  // The legal pages quote a network's own labels exactly: these, and only these, are the network's words, not Builtiz's.
  const labels = key === 'settings.assistants.steps' ? SETTINGS_STEP_LABELS : key.startsWith('site.assistants.') ? ASSISTANT_QUOTED_LABELS : key.startsWith('site.legal.') || key.startsWith('site.networks.') ? QUOTED_LABELS : [];
  const quoted = (left, list) => list.reduce((rest, label) => rest.split(`"${label}"`).join('""'), left);
  const names = key === 'settings.assistants.steps' || key.startsWith('site.assistants.') ? ASSISTANT_NAMES : key.startsWith('site.legal.') ? LEGAL_NAMES : [];
  const named = names.reduce((rest, name) => rest.split(name).join('Name'), text);
  const pages = quoted(named, labels);
  // In a sentence that names a network with words of its own for its places, those words and its quoted labels are its own.
  const ours = pages
    .split(/(?<=[.?!])\s+/)
    .map((sentence) => {
      // Named by its name, or by a placeholder that holds a network's name (`${name}`): the only network with place words.
      const network = Object.keys(NETWORK_PLACE_WORDS).find((name) => (NETWORK_PLACE_KEYS[name] === undefined || key.startsWith(NETWORK_PLACE_KEYS[name])) && new RegExp(`(?<![\\w-])(${name}|NetworkName)(?![\\w-])`).test(sentence));
      if (!network) return sentence;
      const place = new RegExp(`(?<![\\w-])(${NETWORK_PLACE_WORDS[network].join('|')})(?![\\w-])`, 'gi');
      return quoted(sentence, NETWORK_QUOTED_LABELS[network] ?? []).replace(place, '');
    })
    .join(' ');
  for (const b of banned) {
    if (b.allowed.some((p) => key.startsWith(p))) continue;
    const m = ours.match(b.re);
    if (m) fail(at, `"${m[0]}" is not a word users see${b.instead ? `; say "${b.instead}"` : ''}`);
  }
  if (text.includes('!')) fail(at, 'no exclamation marks');
  if (text.includes(';')) fail(at, 'no semicolons: make two sentences');
  if (/\s[—–-]\s/.test(text) || /\w—\w/.test(text)) fail(at, 'no dashes used as pauses');
  if (/\(s\)/.test(text)) fail(at, 'write plurals with the plural rule, never "(s)"');
  if (!key.endsWith('.example')) {
    const found = new Set(hardCoded.filter(([re]) => re.test(text)).map(([, what]) => what));
    for (const what of found) fail(at, `${what} is written into the text; use a placeholder`);
  }
  const limit = key.startsWith('email.') ? 25 : 20;
  for (const sentence of text.split(/(?<=[.?!])\s+/)) {
    const n = words(sentence).length;
    if (n > limit) fail(at, `sentence of ${n} words (limit ${limit})`);
  }
  const last = key.split('.').pop();
  if (/^(button|action)$|Button$|Action$/.test(last)) {
    if (words(text).length > 4 || raw.length > 24) fail(at, 'buttons are 1 to 4 words and at most 24 characters');
  }
  for (const c of text.match(/\b\w+['’]\w+\b/g) ?? []) {
    const lc = c.toLowerCase().replace('’', "'");
    if (/'(d|ll|ve)$/.test(lc) || (lc.endsWith("n't") && !OK_CONTRACTIONS.has(lc))) warn(at, `contraction "${c}": write it out`);
  }
  return text;
}

// 2. The English catalogue: JSON files, nested objects flattened to file.key.path.
const catalogueFiles = walk(join(root, CATALOGUE), '.json');
const hasCatalogue = catalogueFiles.length > 0;
if (!hasCatalogue) notes.push(`no message catalogue at ${CATALOGUE} yet, so text in components and API errors is checked where it is written`);

const perFile = new Map();
for (const file of catalogueFiles) {
  const where = relative(root, file);
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    fail(where, `not valid JSON (${e.message})`);
    continue;
  }
  const prefix = relative(join(root, CATALOGUE), file).replace(/\.json$/, '').split(/[\\/]/).join('.');
  for (const [key, raw] of flatten(data, prefix, [])) {
    const text = checkText(`${where} ${key}`, key, raw);
    const bucket = perFile.get(where) ?? [];
    bucket.push(text);
    perFile.set(where, bucket);
  }
}

// Reading level per screen (one catalogue file is one screen): Flesch-Kincaid grade, a warning only.
for (const [where, texts] of perFile) {
  const all = texts.join(' ');
  const w = words(all);
  const sentences = Math.max(1, texts.reduce((n, t) => n + (t.match(/[.?!](\s|$)/g)?.length || 1), 0));
  if (w.length < 20) continue; // too little text for a fair score
  const syl = w.reduce((n, x) => n + syllables(x), 0);
  const grade = 0.39 * (w.length / sentences) + 11.8 * (syl / w.length) - 15.59;
  if (grade > 8) warn(where, `reading grade ${grade.toFixed(1)} (target 8 or lower)`);
}

// 3 and 4 read source files with the TypeScript compiler the web app already installs.
const tsPath = ['apps/web/package.json', 'package.json'].map((p) => join(root, p)).find(existsSync);
let ts = null;
try {
  ts = createRequire(tsPath)('typescript');
} catch {
  fail('apps/web', 'TypeScript not found, so text in components and API errors was not checked. Run pnpm install first');
}

if (ts) {
  const parse = (file, kind) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind);
  const lineOf = (src, node) => src.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  // A string, or a template with ${...} turned into a {value} placeholder.
  // A placeholder's name, so step 1 can read the word it stands for: a network's place (`place`, `RULES[…].place`)
  // reads as "channel"; a network's name reads as naming it, but only `RULES[…].name`, `possessive(…)` of one, or a
  // variable this file binds to one (`const name = RULES[n].name`, `const { name } = RULES[n]`). Any other value
  // (`${name}` of a person) is just a value, so "Hi ${name}, your channel is ready." still fails.
  const networkNames = new WeakMap();
  const namesBoundIn = (src) => {
    if (networkNames.has(src)) return networkNames.get(src);
    const bound = new Set();
    const visit = (n) => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        const init = n.initializer.getText();
        if (ts.isIdentifier(n.name) && /^RULES\[[^\]]+\]!?\.name$/.test(init)) bound.add(n.name.text);
        if (ts.isObjectBindingPattern(n.name) && /^RULES\[[^\]]+\]!?$/.test(init)) {
          for (const element of n.name.elements) {
            const property = element.propertyName ? element.propertyName.getText() : element.name.getText();
            if (property === 'name' && ts.isIdentifier(element.name)) bound.add(element.name.text);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
    networkNames.set(src, bound);
    return bound;
  };
  const namesNetwork = (expression) => {
    const text = expression.getText();
    if (/^RULES\[[^\]]+\]!?\.name$/.test(text)) return true;
    if (ts.isIdentifier(expression)) return namesBoundIn(expression.getSourceFile()).has(text);
    if (ts.isCallExpression(expression) && expression.expression.getText() === 'possessive' && expression.arguments.length === 1) return namesNetwork(expression.arguments[0]);
    return false;
  };
  const placeholder = (expression) => {
    if (/(^|\.)place\b/.test(expression.getText())) return '{place}';
    if (namesNetwork(expression)) return '{network}';
    return '{value}';
  };
  const literalText = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => `${placeholder(s.expression)}${s.literal.text}`).join('');
    return null;
  };

  // The attributes whose value a person reads or hears; `q` is a question's words (`Question` on the public pages).
  // A prop a component shows as words: the HTML ones, and this repo's own (a question's `q`, a picture's `caption`, a
  // fieldset's `legend`, a hint, the thing a Copy button names, a waiting line).
  const TEXT_ATTRIBUTES = /^(aria-label|title|placeholder|alt|label|q|caption|legend|hint|what|waitingWords|showLabel)$/;
  // The strings an expression in braces shows: itself, either side of `? :`, `??` and `||`, the right side of `&&`, and
  // inside parentheses or an `as`. Not a string it compares (`id === 'claude'`), looks up or passes to a function.
  const shownLiterals = (expression) => {
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression) || ts.isTemplateExpression(expression)) return [expression];
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) return shownLiterals(expression.expression);
    if (ts.isConditionalExpression(expression)) return [...shownLiterals(expression.whenTrue), ...shownLiterals(expression.whenFalse)];
    if (ts.isBinaryExpression(expression)) {
      const op = expression.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return shownLiterals(expression.right);
      if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return [...shownLiterals(expression.left), ...shownLiterals(expression.right)];
    }
    return [];
  };

  // 3. Text in components: in the catalogue once it exists, and plain words until then.
  for (const file of JSX_DIRS.flatMap((d) => walk(join(root, d), '.tsx'))) {
    const src = parse(file, ts.ScriptKind.TSX);
    // The legal pages name the services Builtiz runs on, as a privacy policy must (docs/ui-copy.md, rule 10).
    const jsxPath = relative(root, file).split(sep).join('/');
    const jsxKey = LEGAL_FILES.test(jsxPath) ? 'site.legal.page' : NETWORK_PAGE_FILES.test(jsxPath) ? 'site.networks.page' : TOOL_PAGE_FILES.test(jsxPath) ? 'site.tools.page' : SELF_HOST_FILES.test(jsxPath) ? 'selfhost.page' : CHANGELOG_FILES.test(jsxPath) ? 'site.changelog.page' : ASSISTANT_PAGE_FILES.test(jsxPath) ? 'site.assistants.page' : TELEGRAM_FILES.has(jsxPath) ? 'telegram.connect' : 'web';
    const visit = (n) => {
      const where = () => `${relative(root, file)}:${lineOf(src, n)}`;
      if (ts.isJsxText(n)) {
        const t = n.getText().replace(/\s+/g, ' ').trim();
        if (/\p{L}{2,}/u.test(t) && !t.split(' ').every((w) => PROPER_NOUNS.has(w))) {
          if (hasCatalogue) fail(where(), `text "${t.slice(0, 40)}" is written in the component; move it to the catalogue`);
          else checkText(where(), jsxKey, t);
        }
      }
      if (ts.isJsxAttribute(n) && TEXT_ATTRIBUTES.test(n.name.getText())) {
        const init = n.initializer;
        if (init && ts.isStringLiteral(init) && /\p{L}{2,}/u.test(init.text)) {
          if (hasCatalogue) fail(where(), `${n.name.getText()}="${init.text.slice(0, 40)}" is written in the component; move it to the catalogue`);
          else checkText(where(), jsxKey, init.text);
        }
      }
      // Words in braces are words too: `{'Not yet.'}`, `{ready ? 'Saved.' : 'Saving…'}`, `{`${name} refused this post.`}`,
      // as a child or as a text attribute's value (the 13 Dec site audit found the home page's questions here, unread).
      // Only what the expression shows is read, never a value it compares, looks up or passes to a function.
      if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent) || (ts.isJsxAttribute(n.parent) && TEXT_ATTRIBUTES.test(n.parent.name.getText())))) {
        for (const literal of shownLiterals(n.expression)) {
          // A template made only of values writes no words of its own here (`${place[0].toUpperCase()}${place.slice(1)}`).
          const own = ts.isTemplateExpression(literal) ? literal.head.text + literal.templateSpans.map((span) => span.literal.text).join('') : literal.text;
          const text = literalText(literal)?.replace(/\s+/g, ' ').trim();
          if (!text || !/\p{L}{2,}/u.test(own)) continue;
          const at = `${relative(root, file)}:${lineOf(src, literal)}`;
          if (hasCatalogue) fail(at, `text "${text.slice(0, 40)}" is written in the component; move it to the catalogue`);
          else checkText(at, jsxKey, text);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }

  // 4. API and MCP answers: a person reads them through an AI assistant, so their text follows the same rules.
  for (const file of API_DIRS.flatMap((d) => walk(join(root, d), '.ts'))) {
    if (/\.(test|spec)\.ts$/.test(file)) continue;
    const src = parse(file, ts.ScriptKind.TS);
    const visit = (n) => {
      if (ts.isNewExpression(n) && /Exception$/.test(n.expression.getText()) && n.arguments?.length) {
        // The sentence is the first argument, or its `message` when the answer is an object ({ message, problem }).
        const first = n.arguments[0];
        const message = ts.isObjectLiteralExpression(first)
          ? first.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'message')
          : undefined;
        const text = message && ts.isPropertyAssignment(message) ? literalText(message.initializer) : literalText(first);
        if (text !== null) {
          const where = `${relative(root, file)}:${lineOf(src, n)}`;
          if (hasCatalogue) fail(where, 'error text written in code; look it up by its error code in the catalogue');
          else checkText(where, 'api.errors', text);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }

  // 5. Sentences in plain code (see SENTENCE_DIRS). Comments are not read; strings in tests are not either.
  // A sentence ends with ".", "?" or "…", or with ":" where it leads to what follows (an email's link). It may open with
  // a command between backticks ("`claude mcp list` says…", an assistant page's fix), read as code like any other.
  const isSentence = (t) => /^(\{value\}|[A-Z0-9"“`])/.test(t) && /[.?…:]["”]?$/.test(t) && words(t).length >= 3 && !/^[A-Z_]+$/.test(t);
  for (const file of SENTENCE_DIRS.flatMap((d) => walk(join(root, d), '.ts'))) {
    if (/\.(test|spec)\.ts$/.test(file) || file.endsWith('.d.ts') || !PEOPLE_FILES.test(relative(root, file))) continue;
    const src = parse(file, ts.ScriptKind.TS);
    const libPath = relative(root, file).split(sep).join('/');
    const fileKey = EMAIL_FILES.test(libPath) ? 'email.text' : NETWORK_PAGE_FILES.test(libPath) ? 'site.networks.page' : TOOL_PAGE_FILES.test(libPath) ? 'site.tools.page' : SELF_HOST_FILES.test(libPath) ? 'selfhost.page' : CHANGELOG_FILES.test(libPath) ? 'site.changelog.page' : SEO_FILES.test(libPath) ? 'site.seo.page' : ASSISTANT_PAGE_FILES.test(libPath) ? 'site.assistants.page' : TELEGRAM_FILES.has(libPath) ? 'telegram.connect' : 'web';
    // The assistants' steps are shown in Settings too, so they are read a second time with Settings' key.
    const alsoKey = SETTINGS_STEP_FILES.test(libPath) ? 'settings.assistants.steps' : null;
    const visit = (n, inRefusals = false, whole = false, inEmail = false) => {
      if (ts.isFunctionDeclaration(n) && n.name && EMAIL_FUNCTION.test(n.name.getText())) inEmail = true;
      // The home page's words (WORD_LISTS) and the list of pages' labels (WORD_FIELDS) were text in a page, read whatever
      // their shape; moved into lib/, they are read the same way, short labels too, so no word escapes by moving.
      if (WORD_LISTS[libPath] && ts.isVariableDeclaration(n) && n.name.getText() === WORD_LISTS[libPath]) {
        ts.forEachChild(n, (child) => visit(child, inRefusals, true, inEmail));
        return;
      }
      // A sample post's state is a code, and its times are the sample's own, drawn as data.
      if (whole && ts.isPropertyAssignment(n) && /^(state|when|failedAt)$/.test(n.name.getText())) return;
      const field =
        WORD_FIELDS[libPath] &&
        ((ts.isPropertyAssignment(n) && WORD_FIELDS[libPath].test(n.name.getText()) && n.initializer) ||
          (ts.isCallExpression(n) && n.expression.getText() === 'own' && n.arguments[1]));
      if (field) {
        const label = literalText(field);
        if (label !== null && !isSentence(label.trim())) checkText(`${relative(root, file)}:${lineOf(src, n)}`, fileKey, label.trim());
      }
      // Telegram's refusals, and only they, say Telegram's words in the API.
      if (libPath === TELEGRAM_REFUSALS_FILE && ts.isVariableDeclaration(n) && n.name.getText() === TELEGRAM_REFUSALS) {
        ts.forEachChild(n, (child) => visit(child, true));
        return;
      }
      const key = inRefusals ? 'telegram.connect' : inEmail ? 'email.text' : fileKey;
      // An exception's text is checked by step 4 already; an Error's, super's and the console's are for developers.
      if (ts.isNewExpression(n) && /(Exception|Error|Failure|Problem|Refused|Ended)$/.test(n.expression.getText())) return;
      if (ts.isCallExpression(n) && /^(super|console\.\w+)$/.test(n.expression.getText())) return;
      const literal = literalText(n);
      // A line an assistant prints is its words, drawn quoted on its page: only the quoted labels above may hold a barred word.
      const printed = literal !== null && fileKey === 'site.assistants.page' && ts.isPropertyAssignment(n.parent) && n.parent.name.getText() === 'prints';
      const text = printed ? `"${literal.trim()}"` : literal;
      if (text !== null && (isSentence(text.trim()) || (whole && text.trim() !== ''))) {
        checkText(`${relative(root, file)}:${lineOf(src, n)}`, key, text.trim());
        if (alsoKey) checkText(`${relative(root, file)}:${lineOf(src, n)}`, alsoKey, text.trim());
      }
      // An email's subject is read too, whatever its shape: it is the first thing a person sees.
      if (key === 'email.text' && ts.isPropertyAssignment(n) && n.name.getText() === 'subject') {
        const subject = literalText(n.initializer);
        if (subject !== null) checkText(`${relative(root, file)}:${lineOf(src, n)}`, 'email.subject', subject);
      }
      // So is the label of its button or link (email-template.ts), which ends with no full stop.
      if (key === 'email.text' && ts.isCallExpression(n) && /^(button|link)$/.test(n.expression.getText()) && n.arguments[0]) {
        const label = literalText(n.arguments[0]);
        if (label !== null) checkText(`${relative(root, file)}:${lineOf(src, n)}`, 'email.button', label);
      }
      ts.forEachChild(n, (child) => visit(child, inRefusals, whole, inEmail));
    };
    visit(src);
  }
}

// 6. A network page promises its labels are read on the network's own pages each month (lib/site-networks.ts,
// `checkedOn`). Past 31 days, in UTC, it warns: CI shows it on the run, and it fails nothing.
// `CHECK_COPY_TODAY=YYYY-MM-DD` sets the day for steps 6 and 7, to see their warnings before the day comes.
const today = (() => {
  const set = process.env.CHECK_COPY_TODAY;
  if (set && !/^\d{4}-\d{2}-\d{2}$/.test(set)) throw new Error(`CHECK_COPY_TODAY must be YYYY-MM-DD, not ${set}`);
  const now = set ? new Date(`${set}T00:00:00Z`) : new Date();
  if (set && (Number.isNaN(now.getTime()) || now.toISOString().slice(0, 10) !== set)) throw new Error(`CHECK_COPY_TODAY is not a day: ${set}`);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
})();
{
  const file = 'apps/web/lib/site-networks.ts';
  const src = readFileSync(join(root, file), 'utf8');
  for (const m of src.matchAll(/checkedOn:\s*'(\d{4}-\d{2}-\d{2})'/g)) {
    const age = Math.round((today - Date.parse(`${m[1]}T00:00:00Z`)) / 86_400_000);
    if (age > 31) {
      const line = src.slice(0, m.index).split('\n').length;
      warnings.push(`${file}:${line}: a network's labels were last read ${age} days ago (${m[1]}); read them again on its own pages and update checkedOn`);
      if (process.env.GITHUB_ACTIONS) console.log(`::warning file=${file},line=${line}::Network labels last read ${m[1]}, ${age} days ago. Read them again and update checkedOn.`);
    }
  }
}

// 7. An assistant's page is hidden 90 days after its steps were last tested (lib/site-assistants.ts, `lastTested`;
// `testDue` is the same rule, tested). From day 75 it warns, which leaves 15 days to test it again. A file it cannot
// read fails the check, so the warning never goes quiet by finding nothing.
{
  const file = 'apps/web/lib/site-assistants.ts';
  const src = readFileSync(join(root, file), 'utf8');
  const due = Number(src.match(/export const TEST_DUE_DAYS = (\d+);/)?.[1]);
  const good = Number(src.match(/export const TEST_GOOD_DAYS = (\d+);/)?.[1]);
  const tests = [...src.matchAll(/lastTested:\s*'(\d{4}-\d{2}-\d{2})'/g)];
  if (!due || !good || tests.length === 0) errors.push(`${file}: step 7 found no TEST_DUE_DAYS, TEST_GOOD_DAYS or lastTested day to read; fix the step to read the file as it is now`);
  else for (const m of tests) {
    const line = src.slice(0, m.index).split('\n').length;
    // The assistant is the last name written before its test day (its entry's `name`).
    const name = [...src.slice(0, m.index).matchAll(/\bname:\s*'([^']+)'/g)].at(-1)?.[1] ?? 'An assistant';
    const tested = Date.parse(`${m[1]}T00:00:00Z`);
    // A day that does not exist hides the page at once (`testAge`), so it fails here rather than going quiet.
    if (Number.isNaN(tested) || new Date(tested).toISOString().slice(0, 10) !== m[1]) {
      errors.push(`${file}:${line}: ${name}'s lastTested '${m[1]}' is not a day, so its page is hidden; write the day it was tested`);
      continue;
    }
    const age = Math.round((today - tested) / 86_400_000);
    if (age < due) continue;
    const state = age < good ? `its page is hidden in ${good - age} days` : 'its page is hidden';
    warnings.push(`${file}:${line}: ${name}'s steps were last tested ${age} days ago (${m[1]}), and ${state}; test them again on the real assistant and update lastTested`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning file=${file},line=${line}::${name}'s steps last tested ${m[1]}, ${age} days ago; ${state}. Test them again and update lastTested.`);
  }
}

for (const n of notes) console.log(`note     ${n}`);
for (const w of warnings) console.log(`warning  ${w}`);
for (const e of errors) console.log(`error    ${e}`);
console.log(`\ncheck-copy: ${errors.length} errors, ${warnings.length} warnings. Rules: docs/ui-copy.md`);
process.exit(errors.length ? 1 : 0);
