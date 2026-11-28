/**
 * X's weighted count, written by hand from X's published rules (read 25 Nov 2026): docs.x.com "Counting
 * characters" and twitter-text's config v3 (`maxWeightedTweetLength` 280, `defaultWeight` 200, `scale` 100,
 * `transformedURLLength` 23, emoji parsing on). After NFC, a code point in X's ranges counts 1 and any other 2; an
 * emoji counts 2 however many code points it joins; any link counts 23. Runs in a browser too: no Node imports.
 *
 * Links are found as twitter-text finds them (checked against its conformance files, 28 Nov 2026). Where this differs
 * from X: a link written without `https://` whose ending is not in the list below is counted as its characters, so a
 * short one (`acme.consulting`) counts fewer than X does and X may refuse the post as too long; a text-style symbol X
 * does not draw as an emoji (©) is counted 2, more than X.
 */

import type { CountFunction } from '../rules-shape.js';

/** Code points X counts 1 (twitter-text config v3 `ranges`, weight 100). Everything else counts 2. */
const LIGHT: ReadonlyArray<readonly [number, number]> = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
];

/** What a link counts, however long: X wraps every one in t.co. */
export const X_LINK_WEIGHT = 23;

/**
 * Endings that make a word with a dot a link without `https://`: the common generic ones, and every country's two
 * letters. twitter-text's own list holds over 1,500; a link without `https://` and with a rarer ending is counted as
 * its characters. With `https://`, any ending of letters makes a link.
 */
const GENERIC = 'com net org info biz edu gov mil int io dev app ai co xyz me tech online site store blog page link news shop cloud email live life world today space website club design studio art agency media digital network software systems solutions tools team work ltd inc gg tv fm ly so sh cc ws to ink one pro land wiki guru ninja rocks fun social chat health plus zone bio cafe codes build top vip win icu buzz lol wtf new world email games game fyi run red blue pink green gold city law tax bank money fund capital finance market markets ventures company business center group global academy school education training courses press report review reviews photo photos pics video film music band events dating love family house home homes estate realty rent garden farm food pizza bar wine beer coffee restaurant travel tours hotel fit yoga golf bike cars auto uno cool best top ooo now xin moe lgbt eco earth';
const COUNTRIES =
  'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw';
const ENDINGS = new Set(`${GENERIC} ${COUNTRIES}`.split(' '));

const TLD = `(?:${[...ENDINGS].sort((x, y) => y.length - x.length).join('|')}|xn--[0-9a-z]{2,59})`;
/**
 * With `https://`, any ending of letters makes a link (X's own list holds over 1,500, in many scripts): counting a
 * rare one as 23 is safer than as its characters.
 */
const ANY_ENDING = '(?:xn--[0-9a-z]{2,59}|\\p{L}[\\p{L}\\p{M}]{1,23})';
/** Latin letters with accents, as twitter-text allows them in a host and a path. */
const ACCENTED = '\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0300-\\u036F\\u1E00-\\u1EFF';
const CYRILLIC = '\\u0400-\\u04FF';
// With a scheme, a host's labels may be in any script; without one, only in Latin letters.
const ANY_CHAR = '[^\\s\\p{P}\\p{C}\\p{Z}\\x00-\\x2F\\x3A-\\x40\\x5B-\\x60\\x7B-\\x7F]';
const LATIN_CHAR = `[a-z0-9${ACCENTED}]`;
const sub = (char: string) => `(?:${char}(?:(?:${char}|[_-])*${char})?\\.)`;
const name = (char: string) => `(?:${char}(?:(?:${char}|-)*${char})?\\.)`;
const PATH_CHAR = `[a-z0-9!*';:=+,.$/%#\\[\\]\\-\\u2013_~&|@${ACCENTED}${CYRILLIC}]`;
const PATH_END = `[a-z0-9=_#/\\-+${ACCENTED}${CYRILLIC}]`;
const PARENS = `\\(${PATH_CHAR}*\\)`;
const PATH = `(?:\\/(?:(?:${PATH_CHAR}|${PARENS})*(?:${PATH_END}|${PARENS}))?)`;
const QUERY = `(?:\\?[a-z0-9!?*'();:&=+$/%#\\[\\]\\-_.,~|@]*[a-z0-9\\-_&=#/])`;
const AFTER_HOST = `(?=[^0-9a-z@+_-]|$)(?::\\d{1,5})?${PATH}?${QUERY}?`;
/**
 * A link as twitter-text finds one (checked against its conformance file `extract.yml`, Apache-2.0): with
 * `http(s)://`, not after a letter or digit of the Latin alphabet, `@`, `$` or `#`; without, a host in Latin letters,
 * not after those nor `-`, `_`, `.` or `/`. A host ends in a known ending, its labels never start or end with `-`,
 * and the path stops at a mark that closes the sentence or at a script a path does not hold (Japanese, Korean).
 */
const LINK = new RegExp(
  `(?<![a-z0-9@＠$#＃\\u202A-\\u202E])https?:\\/\\/${sub(ANY_CHAR)}*${name(ANY_CHAR)}${ANY_ENDING}${AFTER_HOST}` +
    `|(?<![a-z0-9@＠$#＃\\u202A-\\u202E${ACCENTED}\\-_./])${sub(LATIN_CHAR)}*${name(LATIN_CHAR)}${TLD}${AFTER_HOST}`,
  'giu',
);

/** A host as DNS writes it, or null if it cannot be one. */
function asciiHost(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

/** The links in a text, as X sees them: what it counts 23 and what it bills as a post with a link. */
export function xLinks(text: string): string[] {
  const normal = text.normalize('NFC');
  return xLinkSpans(normal).map(({ start, end }) => normal.slice(start, end));
}

/** Where the links of a text are, start and end in UTF-16, in order: the editor never marks or cuts inside one. */
export function xLinkSpans(text: string): Array<{ start: number; end: number }> {
  const found: Array<{ start: number; end: number }> = [];
  for (const match of text.matchAll(LINK)) {
    let link = match[0];
    const host = link.replace(/^https?:\/\//i, '').split(/[/:?]/)[0]!;
    // A label longer than 63 once written in ASCII (punycode) is no host name: the words are counted as written.
    if (asciiHost(host)?.split('.').some((label) => label.length > 63) ?? true) continue;
    // A t.co link ends at its last letter or digit, and one longer than 40 is not X's.
    const tco = /^(?:https?:\/\/)?t\.co\/([a-z0-9]*)/i.exec(link);
    if (tco) {
      if (tco[1]!.length > 40) continue;
      link = tco[0];
    }
    found.push({ start: match.index, end: match.index + link.length });
  }
  return found;
}

let segmenter: Intl.Segmenter | undefined;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣|️/u;

/** One code point's weight: 1 in X's ranges, else 2. */
function weightOf(codePoint: number): number {
  return LIGHT.some(([from, to]) => codePoint >= from && codePoint <= to) ? 1 : 2;
}

/** How many characters X counts in a text, out of 280. It says where its links are, for the editor (`links`). */
export const xWeightedLength: CountFunction = Object.assign(weighted, { links: xLinkSpans });

function weighted(raw: string): number {
  const text = raw.normalize('NFC');
  let total = 0;
  let rest = text;
  // From the last link back, so each is taken out where it stands.
  for (const { start, end } of xLinkSpans(text).reverse()) {
    total += X_LINK_WEIGHT;
    rest = `${rest.slice(0, start)} ${rest.slice(end)}`;
    // The space put in the link's place is not counted.
    total -= 1;
  }
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const { segment } of segmenter.segment(rest)) {
    if (EMOJI.test(segment)) {
      total += 2;
      continue;
    }
    for (const char of segment) total += weightOf(char.codePointAt(0)!);
  }
  return total;
}
