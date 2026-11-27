/**
 * X's weighted count, written by hand from X's published rules (read 25 Nov 2026): docs.x.com "Counting
 * characters" and twitter-text's config v3 (`maxWeightedTweetLength` 280, `defaultWeight` 200, `scale` 100,
 * `transformedURLLength` 23, emoji parsing on). After NFC, a code point in X's ranges counts 1 and any other 2; an
 * emoji counts 2 however many code points it joins; any link counts 23. Runs in a browser too: no Node imports.
 *
 * Where this cannot match X exactly it counts more, never fewer: a link X would not see as one is counted as its
 * characters; a text-style symbol X does not draw as an emoji (©) is counted 2.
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
 * letters. twitter-text's own list is longer; a link with a rarer ending is counted as its characters.
 */
const GENERIC = 'com net org info biz edu gov mil int io dev app ai co xyz me tech online site store blog page link news shop cloud email live life world today space website club design studio art agency media digital network software systems solutions tools team work ltd inc gg tv fm ly so sh cc ws to ink one pro land wiki guru ninja rocks fun social chat health plus zone bio cafe codes build top vip win icu buzz lol wtf new world email games game fyi run red blue pink green gold city law tax bank money fund capital finance market markets ventures company business center group global academy school education training courses press report review reviews photo photos pics video film music band events dating love family house home homes estate realty rent garden farm food pizza bar wine beer coffee restaurant travel tours hotel fit yoga golf bike cars auto uno cool best top ooo now xin moe lgbt eco earth';
const COUNTRIES =
  'ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ca cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw';
const ENDINGS = new Set(`${GENERIC} ${COUNTRIES}`.split(' '));

// A link with a scheme, or a host whose last label is a known ending, with an optional port and path. Not after a
// letter, a digit, `@` (an email or a mention), `.` or `/`.
const LINK = /(?<![\p{L}\p{N}@./_-])(?:https?:\/\/[^\s<>"]+|(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24})(?::\d{1,5})?(?:\/[^\s<>"]*)?)(?![\p{L}\p{N}@])/giu;
/** Marks at a link's end that close the sentence around it, not the link. */
const TRAILING = /[.,:;!?'")\]}>]+$/u;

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
    // A closing bracket that opens inside the link stays: https://en.wikipedia.org/wiki/X_(company).
    while (TRAILING.test(link)) {
      const last = link.at(-1)!;
      if (last === ')' && link.split('(').length > link.split(')').length - 1) break;
      link = link.slice(0, -1);
    }
    if (!/^https?:\/\//i.test(link)) {
      const host = link.split(/[/:]/)[0]!;
      const ending = host.split('.').at(-1)!.toLowerCase();
      if (!ENDINGS.has(ending)) continue;
    } else if (!/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(link)) continue;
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
  for (const link of xLinks(text)) {
    total += X_LINK_WEIGHT;
    rest = rest.replace(link, ' ');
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
