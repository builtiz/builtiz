import { readMarks, RULES, type PostNetwork } from '@builtiz/connectors/rules';
import { ASSISTANT_POST_NOW_MINUTES, REVIEW_ACCESS_LABELS } from '@builtiz/contracts';
import { reviewMarks, reviewWordmark } from './assistant-review-marks.js';
import type { McpServer } from '@modelcontextprotocol/server';

export const DRAFT_REVIEW_RESOURCE_URI = 'ui://builtiz/draft-review.html';
export const POST_NOW_REVIEW_NOTE = `Posting starts after a ${ASSISTANT_POST_NOW_MINUTES}-minute wait following confirmation. You can undo it during that time.`;
const DRAFT_REVIEW_MIME_TYPE = 'text/html;profile=mcp-app';

/** Keep the saved text intact in the tool response and supply its display only for networks that read marks. */
export function draftReviewParts(network: PostNetwork | null, value: string | null, formatted: boolean) {
  if (!network || value === null || (RULES[network].marks !== 'kept' && !(network === 'telegram' && formatted))) return undefined;
  const { text, entities } = readMarks(value);
  if (text === value) return undefined;
  const edges = new Map<number, { bold: number; italic: number }>();
  const edgeAt = (offset: number) => {
    const edge = edges.get(offset) ?? { bold: 0, italic: 0 };
    edges.set(offset, edge);
    return edge;
  };
  edgeAt(0);
  edgeAt(text.length);
  for (const { type, offset, length } of entities) {
    edgeAt(offset)[type] += 1;
    edgeAt(offset + length)[type] -= 1;
  }
  const boundaries = [...edges.keys()].sort((a, b) => a - b);
  let bold = 0;
  let italic = 0;
  return boundaries.slice(0, -1).map((start, index) => {
    const edge = edges.get(start)!;
    bold += edge.bold;
    italic += edge.italic;
    return { text: text.slice(start, boundaries[index + 1]), bold: bold > 0, italic: italic > 0 };
  });
}

/** One static template. The host supplies the signed-in review result after initialization. */
export function registerDraftReviewCard(server: McpServer, appUrl: string): void {
  const appOrigin = new URL(appUrl).origin;
  server.server.registerCapabilities({ extensions: { 'io.modelcontextprotocol/ui': {} } });
  server.registerResource(
    'builtiz_draft_review',
    DRAFT_REVIEW_RESOURCE_URI,
    { title: 'Review a Builtiz draft', mimeType: DRAFT_REVIEW_MIME_TYPE },
    () => ({ contents: [{
      uri: DRAFT_REVIEW_RESOURCE_URI,
      mimeType: DRAFT_REVIEW_MIME_TYPE,
      text: draftReviewCardHtml(appUrl),
      _meta: {
        ui: {
          prefersBorder: false,
          csp: { connectDomains: [], resourceDomains: [] },
        },
        'openai/widgetDomain': appOrigin,
      },
    }] }),
  );
}

export function draftReviewCardHtml(appUrl: string): string {
  // Only the configured app's origin is needed. Escape the script delimiter even for a misconfigured URL.
  const appOrigin = JSON.stringify(new URL(appUrl).origin).replaceAll('<', '\\u003c');
  return String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Review a Builtiz draft</title>
<style>
  :root { color-scheme:light dark; font:15px/1.5 system-ui,sans-serif;
    --ink:light-dark(#1b1d22,#f5f6fa); --soft:light-dark(#555d70,#b8c0ce);
    --line:light-dark(#dfe2ea,#414550); --paper:light-dark(white,#202228);
    --canvas:light-dark(#f2f3f7,#17191e); --warn:light-dark(#665200,#f9dc87); --warm:light-dark(#fbf3c8,#41361a);
    --ok:light-dark(#1e6b45,#81dfaf); --good:light-dark(#e5f5ec,#19382c);
  }
  :root[data-theme=light]{color-scheme:light}
  :root[data-theme=dark]{color-scheme:dark}
  *{box-sizing:border-box}
  body,h1,h2,p,ul,ol,dl,dd{margin:0}
  body{color:var(--ink);overflow-wrap:anywhere}
  main{max-width:720px;margin:auto;padding:18px;border-radius:18px;background:var(--canvas);border:1px solid var(--line)}
  header,footer,.identity,.tabs,.account,.timing{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
  header,footer{justify-content:space-between}
  header svg{display:block;width:81px}
  h1{font-size:1.29rem;letter-spacing:-.035em;line-height:1.25;margin:17px 0 6px;text-wrap:balance}
  h2{font-size:1rem}
  #status,.flag{background:var(--warm);color:var(--warn);border-radius:999px;padding:4px 10px;font-weight:650;font-size:.81rem}
  #status.ready{background:var(--good);color:var(--ok)}
  .timing,.note,.handle,footer,.attachments{font-size:.87rem;color:var(--soft)}
  .timing{gap:6px}
  .timing span:first-child::after{content:' ·';font-weight:700}
  .timing span:last-child{font-weight:550}
  .account.solo-x{min-width:39px;justify-content:center}
  .mastodon .author,.threads .author{display:block}
  .mastodon .version{margin-top:12px}
  .threads .author{letter-spacing:-.02em}
  .note{margin-top:5px}
  button,input{font:inherit;color:inherit;border-radius:10px;border:1px solid var(--line);background:var(--paper);padding:8px 12px}
  button{cursor:pointer;font-weight:650;font-size:.87rem}
  button:hover{border-color:var(--soft)}
  button:focus-visible,input:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
  .tabs{margin:16px 0 10px;gap:6px}
  .account{flex-wrap:nowrap;gap:6px;position:relative;min-height:38px;padding:7px 10px;max-width:100%;background:transparent}
  .account[aria-pressed=true]{background:var(--paper);border-color:var(--ink);box-shadow:0 1px 3px #0001}
  .account svg,.badge svg{width:17px;height:17px;flex-shrink:0}
  .account[data-alert=true]::after{content:'!';position:absolute;right:-4px;top:-6px;background:#fbdb75;color:#403500;border:2px solid var(--canvas);font:bold 11px/15px system-ui;width:15px;border-radius:50%}
  article{border:1px solid var(--line);border-radius:14px;padding:16px;margin-top:10px;background:var(--paper);box-shadow:0 1px 2px #14192a08}
  .identity{flex-wrap:nowrap;gap:10px}
  .avatar{display:grid;place-items:center;background:light-dark(#dce5fe,#384765);color:light-dark(#364a85,#e2ebff);border-radius:50%;width:41px;height:41px;font-size:.9rem;font-weight:750;flex-shrink:0}
  .author{font-weight:700;font-size:.98rem;line-height:1.35}
  .badge{display:flex;gap:6px;align-items:center;color:var(--soft);font-size:.83rem;margin-left:auto}
  .version{white-space:pre-wrap;margin-top:12px;line-height:1.5;unicode-bidi:plaintext}
  .highlight{color:light-dark(#1263ac,#83c5ff)}
  .feed .version{margin:3px 0 0 51px}
  .feed .handle{display:inline;margin-left:6px;font-weight:400}
  .linkedin .avatar{border-radius:8px}
  .linkedin .version{font-size:.95rem}
  .telegram{background:light-dark(#e2eff7,#192e3e);padding:12px}
  .telegram .bubble{padding:13px 15px;border-radius:14px 14px 14px 3px;background:var(--paper);max-width:94%}
  .telegram .author{color:light-dark(#146798,#87cdf8)}
  .discord .author{color:light-dark(#4752c4,#a7afff)}
  .discord .version{margin-left:51px;margin-top:2px}
  .media-first .version{font-size:.94rem}
  .attachments{margin:12px 0 4px;padding:10px 12px;border:1px dashed var(--line);border-radius:10px;background:var(--canvas)}
  ol,ul{padding-left:19px}
  .warning{border-radius:10px;background:var(--warm);color:var(--warn);padding:10px 12px;margin-top:12px;font-size:.89rem}
  .warning>p,.attachments>p,dt{font-weight:650}
  .access-actions{display:flex;flex-wrap:wrap;gap:4px 16px}
  .access-actions label{width:100%}
  section,dl{margin-top:9px}
  dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;font-size:.88rem}
  .inline{padding:3px 0;background:none;border:none;color:var(--soft);text-decoration:underline;text-underline-offset:3px}
  footer{margin-top:14px}
  #open{color:#111;background:#ff4f00;border:1px solid #ff4f00;box-shadow:0 1px 2px #ff4f0059;font-weight:750;padding:10px 16px;font-size:.94rem}
  #open:hover{background:#ff641e}
  #copy-link,input{width:100%}
  #link-status:empty{display:none}
  [hidden]{display:none!important}
  @media(max-width:470px){main{padding:12px}article{padding:12px}.account{padding:6px 9px}.feed .version,.discord .version{margin:10px 0 0}.feed .handle{display:block;margin-left:0}.badge span{display:none}.telegram .bubble{max-width:none}#open{width:100%}footer{justify-content:center}}
</style>
</head>
<body>
<main>
  <header>${reviewWordmark}<span id="status" role="status">Waiting for the draft.</span></header>
  <h1 id="title">Review draft</h1>
  ${Object.entries(reviewMarks).map(([key, svg]) => '<template id="logo-' + key + '">' + svg + '</template>').join('')}
  <div id="review"></div>
  <footer id="link-box" hidden>
    <span>Preview only · Nothing sent</span>
    <button type="button" id="open" hidden>Open draft in Builtiz</button>
    <div id="copy-link" hidden>
      <label for="draft-link">Draft link</label>
      <input id="draft-link" type="text" readonly>
    </div>

  </footer>
  <p id="link-status" role="status"></p>
</main>
<script>
(() => {
  const appOrigin = ${appOrigin};
  const host = window.parent;
  if (host === window) return;
  const title = document.getElementById('title');
  const status = document.getElementById('status');
  const review = document.getElementById('review');
  const open = document.getElementById('open');
  const copyLink = document.getElementById('copy-link');
  const link = document.getElementById('draft-link');
  const linkStatus = document.getElementById('link-status');
  let hostOrigin;
  let canOpenLinks = false;
  const linkRequests = new Map();
  const latestReviews = new Map();
  let nextId = 2;

  function send(message) {
    host.postMessage({ jsonrpc: '2.0', ...message }, hostOrigin && hostOrigin !== 'null' ? hostOrigin : '*');
  }

  const text = value => typeof value === 'string' ? value : '';
  const audience = value => ['public', 'members-only', 'unlisted', 'private', 'Account default', "We don't know yet"].includes(value)
    ? value : "We don't know yet";
  const items = value => Array.isArray(value) ? value : [];
  const add = (parent, tag, value = '') => {
    const child = document.createElement(tag);
    child.textContent = value;
    parent.append(child);
    return child;
  };
  const names = {
    bluesky: 'Bluesky', discord: 'Discord', instagram: 'Instagram', linkedin: 'LinkedIn',
    mastodon: 'Mastodon', telegram: 'Telegram', threads: 'Threads', tiktok: 'TikTok',
    x: 'X', youtube: 'YouTube',
  };

  function draftUrl(result) {
    if (!result || typeof result !== 'object' || !/^[a-z0-9-]+$/i.test(text(result.draftId))) return '';
    try {
      const url = new URL(text(result.link));
      const allowed = new Set(['assistant', 'mode', 'snapshot', 'destination', 'at', 'revision', 'scope']);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin === appOrigin &&
          url.pathname === '/drafts/' + result.draftId + '/review' && !url.hash && !url.username && !url.password &&
          [...url.searchParams.keys()].every(key => allowed.has(key)) &&
          url.searchParams.has('assistant') && url.searchParams.has('snapshot') && url.searchParams.has('destination')) {
        return url.href;
      }
    } catch {
      // The response can still be rendered when a link is absent.
    }
    return '';
  }

  const validRevision = value => Number.isSafeInteger(value) && value > 0;

  function reviewVersion(result) {
    const href = draftUrl(result);
    if (!href) return null;
    // The response names the saved revision. The link may name an older request or none at all.
    if (result.revision !== undefined) {
      return validRevision(result.revision)
        ? { draftId: text(result.draftId), revision: result.revision }
        : null;
    }
    // Older responses supplied a revision only in the link.
    const url = new URL(href);
    const values = url.searchParams.getAll('revision');
    if (values.length !== 1 || !/^[0-9]+$/.test(values[0])) return null;
    const revision = Number(values[0]);
    return validRevision(revision) ? { draftId: text(result.draftId), revision } : null;
  }

  function showList(parent, label, values, ordered = false) {
    if (!values.length) return;
    add(parent, 'p', label);
    const list = add(parent, ordered ? 'ol' : 'ul');
    for (const value of values) add(list, 'li', value);
  }

  function showYoutubeSettings(parent, settings) {
    const section = add(parent, 'section');
    add(section, 'h2', 'Video settings');
    const visibility = { public: 'Public', unlisted: 'Unlisted', private: 'Private' };
    const whoCanWatch = Object.hasOwn(visibility, settings?.visibility) ? visibility[settings.visibility] : 'Choose in Builtiz';
    const audience = typeof settings?.madeForKids === 'boolean'
      ? (settings.madeForKids ? 'Yes' : 'No')
      : 'Answer in Builtiz';
    const list = add(section, 'dl');
    for (const [label, value] of [
      ['Who can watch', whoCanWatch],
      ['Made for kids', audience],
      ['Made with AI', settings?.madeWithAi === true ? 'Yes' : 'No'],
    ]) {
      add(list, 'dt', label);
      add(list, 'dd', value);
    }
  }

  function proposedTime(result) {
    const date = [result?.publishAtLocal, result?.publishAt].map(value => text(value))
      .filter(value => /(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(value))
      .map(value => new Date(value)).find(value => Number.isFinite(value.getTime()));
    if (!date) return '';
    const options = {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
    };
    try {
      return new Intl.DateTimeFormat('en-US', { ...options, timeZone: text(result.timeZone) || 'UTC' }).format(date);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(date);
    }
  }

  const folds = ${JSON.stringify({ linkedin: RULES.linkedin.preview?.fold, instagram: RULES.instagram.preview?.fold })};
  function mark(parent, key, index) {
    const template = document.getElementById('logo-' + key);
    if (!template) return;
    const svg = template.content.firstElementChild.cloneNode(true);
    const gradient = svg.querySelector('linearGradient');
    if (gradient) {
      const old = gradient.id;
      gradient.id += '-' + index;
      for (const node of [svg, ...svg.querySelectorAll('[fill]')]) {
        if (node.getAttribute('fill') === 'url(#' + old + ')') node.setAttribute('fill', 'url(#' + gradient.id + ')');
      }
    }
    parent.append(svg);
  }

  function words(parent, network, value, previewParts) {
    const version = add(parent, 'p');
    version.className = 'version';
    const fold = Object.hasOwn(folds, network) && folds[network];
    const letters = Array.from(value);
    const paint = (target, copy) => {
      for (const bit of copy.split(/(#[\p{L}\p{N}_]+|https?:\/\/[^\s<>]+)/gu)) {
        if (bit.startsWith('#') || /^https?:\/\//.test(bit)) add(target, 'span', bit).className = 'highlight';
        else target.append(bit);
      }
    };
    if (Array.isArray(previewParts) && previewParts.length) {
      for (const part of previewParts) {
        if (typeof part?.text !== 'string') continue;
        let target = version;
        if (part.bold === true) target = add(target, 'strong');
        if (part.italic === true) target = add(target, 'em');
        paint(target, part.text);
      }
      return;
    }
    if (!fold || letters.length <= fold) return paint(version, value);
    let stop = fold;
    for (let i = fold; i > fold - 30; --i) {
      if (/\s/.test(letters[i])) { stop = i; break; }
    }
    const more = add(parent, 'button');
    more.className = 'inline';
    function expand(full) {
      version.replaceChildren();
      paint(version, full ? value : letters.slice(0, stop).join('').trimEnd() + '…');
      more.textContent = full ? 'Show less' : 'See more';
      more.setAttribute('aria-expanded', String(full));
    }
    more.onclick = () => expand(more.getAttribute('aria-expanded') !== 'true');
    expand(false);
  }

  const accessLabels = ${JSON.stringify(REVIEW_ACCESS_LABELS)};
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

  function showAccessActions(parent, destination, assistant) {
    const account = text(destination.socialAccountId);
    if (!uuid.test(account)) return;
    const actions = add(parent, 'div');
    actions.className = 'access-actions';
    for (const action of items(destination.accessActions)) {
      const kind = action?.kind;
      if (kind !== 'assistant' && kind !== 'social') continue;
      if (kind === 'assistant' && !uuid.test(assistant)) continue;
      const path = kind === 'assistant'
        ? '/settings?assistant=' + assistant + '&account=' + account + '#ai-assistants'
        : '/social-accounts?access=' + account;
      if (action.link !== appOrigin + path) continue;
      const label = accessLabels[kind];
      const copy = add(actions, 'label', label + ' link');
      const field = add(copy, 'input');
      field.type = 'text';
      field.readOnly = true;
      field.value = action.link;
      copy.hidden = canOpenLinks;
      if (canOpenLinks) {
        const button = add(actions, 'button', label);
        button.type = 'button';
        button.className = 'inline';
        button.onclick = () => openInBuiltiz(button, action.link, () => {
          copy.hidden = false;
          if (document.activeElement === button) {
            field.focus();
            field.select();
          }
        });
      }
    }
  }

  function showAccounts(destinations, assistant) {
    if (!destinations.length) return;
    const tabs = add(review, 'nav');
    tabs.className = 'tabs';
    tabs.setAttribute('aria-label', 'Preview by account');
    const panels = add(review, 'div');
    const choices = destinations.map((destination, index) => {
      const key = Object.hasOwn(names, destination.network) ? destination.network : 'unknown';
      const network = names[key] || 'Account';
      const name = text(destination.name).trim();
      const rawHandle = text(destination.handle).trim();
      const handle = rawHandle && ['bluesky', 'x', 'threads', 'instagram', 'tiktok', 'mastodon', 'telegram', 'youtube'].includes(key)
        && !rawHandle.startsWith('@') ? '@' + rawHandle : rawHandle;
      const accountType = !handle && key === 'telegram' ? 'Saved as private' : !handle && key === 'linkedin' ? 'Personal profile' : '';
      const destinationName = (name !== rawHandle && name) || handle || network;
      const author = (key === 'telegram' && text(destination.telegramChatTitle).trim()) || destinationName;
      const identity = [network, destinationName === network ? '' : destinationName, handle === destinationName ? '' : handle, accountType].filter(Boolean).join(' · ');
      const issues = items(destination.blockers).filter(value => typeof value === 'string');
      const button = add(tabs, 'button');
      button.className = 'account';
      button.dataset.alert = String(issues.length > 0);
      button.title = identity;
      button.setAttribute('aria-label', identity + (issues.length ? ' · Needs attention' : ''));
      mark(button, key, 'button-' + index);
      const repeated = destinations.some((other, i) => i !== index && other.network === destination.network);
      if (key === 'x' && !repeated) button.classList.add('solo-x');
      else add(button, 'span', repeated ? network + ' · ' + (handle || name || index + 1) : network);

      const article = add(panels, 'article');
      article.className = key;
      article.id = 'preview-' + index;
      article.setAttribute('aria-label', identity + ' preview');
      button.setAttribute('aria-controls', article.id);
      if (author !== destinationName) add(article, 'p', 'Destination · ' + destinationName).className = 'note';
      const bubble = add(article, 'div');
      bubble.className = 'bubble';
      const feed = ['bluesky', 'threads', 'x'].includes(key);
      if (feed) article.classList.add('feed');
      const top = add(bubble, 'div');
      top.className = 'identity';
      const initials = author.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
      const avatar = add(top, 'span', initials);
      avatar.className = 'avatar';
      avatar.setAttribute('aria-hidden','true');
      const label = add(top, 'div');
      add(label, 'span', author).className = 'author';
      if (handle && handle !== author) {
        add(label, feed ? 'span' : 'p', handle).className = 'handle';
      }
      if (accountType) add(label, 'p', accountType).className = 'handle';
      add(label, 'p', 'Audience · ' + (['telegram', 'discord'].includes(key) ? "We don't know yet" : audience(destination.audience))).className = 'handle';
      if (key === 'telegram') add(label, 'p', 'Check current visibility in Telegram.').className = 'handle';
      if (key === 'discord') add(label, 'p', 'Check who can view this channel in Discord.').className = 'handle';
      const badge = add(top, 'div');
      badge.className = 'badge';
      mark(badge, key, 'post-' + index);
      if (key !== 'x') add(badge, 'span', network);
      const media = items(destination.media).filter(Boolean);
      function attachments() {
        if (!media.length) return;
        const box = add(bubble, 'div');
        box.className = 'attachments';
        const images = media.filter(file => file.kind === 'image').length;
        const videos = media.filter(file => file.kind === 'video').length;
        const summary = [
          images && (images === 1 ? '1 image' : images + ' images'),
          videos && (videos === 1 ? '1 video' : videos + ' videos'),
        ].filter(Boolean).join(' · ');
        showList(box, summary || 'Attachments', media.map(file => {
          const kind = text(file.kind);
          const label = kind ? kind[0].toUpperCase() + kind.slice(1) : 'Attachment';
          return text(file.alt) ? label + ' · ' + file.alt : label + ' · No description';
        }), true);
        add(box, 'small', 'Only descriptions appear in chat. Open Builtiz to see the files.');
      }
      const mediaFirst = ['instagram','youtube','tiktok'].includes(key);
      if (mediaFirst) { article.classList.add('media-first'); attachments(); }
      if (key === 'youtube') add(bubble, 'h2', text(destination.youtube?.videoTitle).trim() || 'Video title missing');
      if (typeof destination.text === 'string') words(bubble, key, destination.text, destination.previewParts);
      if (!mediaFirst) attachments();
      if (key === 'youtube') showYoutubeSettings(bubble, destination.youtube);
      if (issues.length) {
        const warning = add(article, 'div');
        warning.className = 'warning';
        showList(warning, 'Check before posting', issues);
        showAccessActions(warning, destination, assistant);
      }
      return { button, article, hasMedia: media.length > 0, blocked: issues.length > 0 };
    });
    const all = choices.length > 1 ? add(tabs,'button','Show all') : null;
    if (all) all.className = 'inline';
    const first = choices.find(choice => choice.blocked) || choices[0];
    let selected = first;
    let showingAll = false;
    function select(choice) {
      showingAll = !choice;
      if (choice) selected = choice;
      choices.forEach(entry => {
        entry.article.hidden = !!choice && entry !== choice;
        entry.button.setAttribute('aria-pressed', String(choice === entry));
      });
      if (all) all.textContent = choice ? 'Show all' : 'Show one';
      const hasVisibleMedia = choice ? choice.hasMedia : choices.some(entry => entry.hasMedia);
      open.textContent = hasVisibleMedia ? 'View media in Builtiz' : 'Open draft in Builtiz';
    }
    choices.forEach(choice => choice.button.onclick = () => select(choice));
    if (all) all.onclick = () => select(showingAll ? selected : null);
    select(first);
  }

  function render(result) {
    if (!result || typeof result !== 'object' || Array.isArray(result) || !Array.isArray(result.destinations) ||
        (result.revision !== undefined && !validRevision(result.revision))) result = null;
    const version = reviewVersion(result);
    if (version) {
      const latestRevision = latestReviews.get(version.draftId);
      if (typeof latestRevision === 'number' && version.revision < latestRevision) return;
      latestReviews.delete(version.draftId);
      latestReviews.set(version.draftId, version.revision);
      if (latestReviews.size > 50) latestReviews.delete(latestReviews.keys().next().value);
    }
    linkRequests.clear();
    review.replaceChildren();
    title.textContent = text(result?.title) || 'Review draft';
    const destinations = items(result?.destinations).filter(value => value && typeof value === 'object');
    const count = destinations.length;
    status.textContent = !result
      ? 'Draft review unavailable. Check the reply in this chat.'
      : (count === 1 ? '1 destination' : count + ' destinations') + (result.ready === true ? ' · Ready to review' : ' · Needs attention');
    status.classList.toggle('ready', result?.ready === true);
    const postNow = result?.mode === 'now';
    const time = postNow ? 'Post now' : proposedTime(result);
    if (time) {
      const timing = add(review, 'section');
      timing.className = 'timing';
      add(timing, 'span', 'Proposed time');
      add(timing, 'span', time);
      if (postNow) add(review, 'p', ${JSON.stringify(POST_NOW_REVIEW_NOTE)}).className = 'note';
    }
    const blockers = items(result?.blockers).filter(value => typeof value === 'string');
    if (blockers.length) {
      const issues = add(review, 'section');
      issues.className = 'warning';
      showList(issues, 'Check before posting', blockers);
    }
    open.textContent = 'Open draft in Builtiz';
    link.value = result ? draftUrl(result) : '';
    const assistant = link.value ? new URL(link.value).searchParams.get('assistant') || '' : '';
    showAccounts(destinations, assistant);
    document.getElementById('link-box').hidden = !link.value;
    open.hidden = !canOpenLinks;
    copyLink.hidden = canOpenLinks;
    linkStatus.textContent = '';
  }

  function openInBuiltiz(button, url, onError) {
    if (!url || !canOpenLinks) return;
    const id = nextId++;
    // Keep each destination separate. A retry replaces the pending request for that button.
    linkRequests.set(button, { id, onError });
    send({ id, method: 'ui/open-link', params: { url } });
  }

  function finishLinkRequest(message) {
    if (message.method !== undefined || typeof message.id !== 'number') return;
    const error = message.error && typeof message.error === 'object';
    const result = message.result;
    if (!error && (!result || typeof result !== 'object' || Array.isArray(result))) return;
    for (const [button, request] of linkRequests) {
      if (request.id !== message.id) continue;
      linkRequests.delete(button);
      if (error || result?.isError === true) request.onError();
      break;
    }
  }

  open.addEventListener('click', () => openInBuiltiz(open, link.value, () => {
    linkStatus.textContent = 'Could not open Builtiz. You can copy the draft link.';
    copyLink.hidden = false;
  }));

  const theme = context => {
    if (context?.theme === 'light' || context?.theme === 'dark') {
      document.documentElement.dataset.theme = context.theme;
    }
  };

  window.addEventListener('message', event => {
    if (event.source !== host || (hostOrigin && event.origin !== hostOrigin)) return;
    const message = event.data;
    if (message?.jsonrpc !== '2.0') return;
    if (message.id === 1 && !hostOrigin && message.result?.protocolVersion === '2026-01-26') {
      hostOrigin = event.origin;
      canOpenLinks = Boolean(message.result.hostCapabilities?.openLinks);
      theme(message.result.hostContext);
      send({ method: 'ui/notifications/initialized' });
      let lastHeight;
      new ResizeObserver(entries => {
        const height = Math.ceil(entries[0].target.getBoundingClientRect().height);
        if (height !== lastHeight) {
          lastHeight = height;
          send({ method: 'ui/notifications/size-changed', params: { height } });
        }
      }).observe(document.querySelector('main'));
      return;
    }
    if (!hostOrigin) return;
    if (message.method === 'ui/notifications/tool-result') render(message.params?.structuredContent);
    if (message.method === 'ui/notifications/tool-cancelled') render(null);
    if (message.method === 'ui/notifications/host-context-changed') theme(message.params);
    if ((message.method === 'ping' || message.method === 'ui/resource-teardown') && message.id != null) {
      send({ id: message.id, result: {} });
    }
    finishLinkRequest(message);
  });

  send({
    id: 1,
    method: 'ui/initialize',
    params: {
      appInfo: { name: 'Builtiz draft review', version: '1.0.0' },
      appCapabilities: { availableDisplayModes: ['inline'] },
      protocolVersion: '2026-01-26',
    },
  });
})();
</script>
</body>
</html>`;
}
