import type { McpServer } from '@modelcontextprotocol/server';

export const DRAFT_REVIEW_RESOURCE_URI = 'ui://builtiz/draft-review.html';
const DRAFT_REVIEW_MIME_TYPE = 'text/html;profile=mcp-app';

/** One static template. The host supplies the signed-in review result after initialization. */
export function registerDraftReviewCard(server: McpServer, appUrl: string): void {
  server.server.registerCapabilities({ extensions: { 'io.modelcontextprotocol/ui': {} } });
  server.registerResource(
    'builtiz_draft_review',
    DRAFT_REVIEW_RESOURCE_URI,
    { title: 'Review a Builtiz draft', mimeType: DRAFT_REVIEW_MIME_TYPE },
    () => ({ contents: [{
      uri: DRAFT_REVIEW_RESOURCE_URI,
      mimeType: DRAFT_REVIEW_MIME_TYPE,
      text: draftReviewCardHtml(appUrl),
      _meta: { ui: { prefersBorder: false } },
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
  :root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
  :root[data-theme=light] { color-scheme: light; }
  :root[data-theme=dark] { color-scheme: dark; }
  body { margin: 0; color: CanvasText; }
  main { padding: 16px; max-width: 660px; margin: 0 auto; }
  h1 { font-size: 1.3rem; line-height: 1.2; }
  h2 { font-size: 1rem; }
  h1, h2, p { margin: 0; }
  section, details, .link-box { margin-top: 12px; }
  #status { margin-top: 8px; }
  .mark { color: light-dark(#952d00, #ff9870); font-weight: 750; font-size: .85rem; }
  details { border: 1px solid light-dark(#bbb9b5, #716d69); border-radius: 12px; padding: 10px 12px; }
  summary { cursor: pointer; font-weight: 650; }
  .version { white-space: pre-wrap; margin: 8px 0; }
  ul, ol { margin: 4px 0 0; padding-inline-start: 22px; }
  dl { margin: 6px 0 0; }
  dt { font-weight: 650; }
  dd { margin: 0 0 5px; overflow-wrap: anywhere; }
  p, li, summary, h1, input { overflow-wrap: anywhere; }
  button, input { font: inherit; border-radius: 8px; padding: 7px 10px; }
  button { cursor: pointer; color: CanvasText; background: Canvas; border: 1px solid currentColor; }
  input { display: block; width: 100%; box-sizing: border-box; }
  :focus-visible { outline: 2px solid Highlight; outline-offset: 4px; }
</style>
</head>
<body>
<main>
  <p class="mark">Builtiz</p>
  <h1 id="title">Review draft</h1>
  <p id="status" role="status">Waiting for the draft.</p>
  <div id="review"></div>
  <div id="link-box" class="link-box" hidden>
    <button type="button" id="open" hidden>Open draft in Builtiz</button>
    <div id="copy-link" hidden>
      <label for="draft-link">Draft link</label>
      <input id="draft-link" type="text" readonly>
    </div>
    <p id="link-status" role="status"></p>
  </div>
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
  let linkRequest;
  let nextId = 2;

  function send(message) {
    host.postMessage({ jsonrpc: '2.0', ...message }, hostOrigin && hostOrigin !== 'null' ? hostOrigin : '*');
  }

  const text = value => typeof value === 'string' ? value : '';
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
    if (!/^[a-z0-9-]+$/i.test(text(result.draftId))) return '';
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
      ['Video title', text(settings?.videoTitle).trim() || 'Add in Builtiz'],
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

  function render(result) {
    review.replaceChildren();
    title.textContent = text(result?.title) || 'Review draft';
    const destinations = items(result?.destinations).filter(value => value && typeof value === 'object');
    const count = destinations.length;
    status.textContent = !result || !Array.isArray(result.destinations)
      ? 'Draft review unavailable. Check the reply in this chat.'
      : (count === 1 ? '1 destination' : count + ' destinations') + (result.ready === true ? ' · Ready to review' : ' · Needs attention');
    const postNow = result?.mode === 'now';
    const time = postNow ? 'Post now' : proposedTime(result);
    if (time) {
      const timing = add(review, 'section');
      add(timing, 'h2', 'Proposed time');
      add(timing, 'p', time);
      if (postNow) add(timing, 'p', 'Posting starts after a 5-minute wait following confirmation. You can undo it during that time.');
    }
    const blockers = items(result?.blockers).filter(value => typeof value === 'string');
    if (blockers.length) {
      const issues = add(review, 'section');
      showList(issues, 'Check before posting', blockers);
    }
    for (const destination of destinations) {
      const details = add(review, 'details');
      const name = text(destination.name);
      const handle = text(destination.handle);
      const network = Object.hasOwn(names, destination.network) ? names[destination.network] : 'Account';
      add(details, 'summary', [network, name, handle === name ? '' : handle].filter(Boolean).join(' · '));
      const issues = items(destination.blockers).filter(value => typeof value === 'string');
      details.open = count === 1 || issues.length > 0;
      if (typeof destination.text === 'string') {
        add(details, 'p', destination.text).className = 'version';
      }
      if (destination.network === 'youtube') showYoutubeSettings(details, destination.youtube);
      const attachments = items(destination.media).filter(Boolean);
      showList(details, 'Attachments', attachments.map(attachment => {
        const kind = text(attachment.kind);
        const label = kind ? kind[0].toUpperCase() + kind.slice(1) : 'Attachment';
        return text(attachment.alt) ? label + ' · ' + attachment.alt : label;
      }), true);
      showList(details, 'Check before posting', issues);
    }
    link.value = result ? draftUrl(result) : '';
    document.getElementById('link-box').hidden = !link.value;
    open.hidden = !canOpenLinks;
    copyLink.hidden = canOpenLinks;
    linkStatus.textContent = '';
  }

  open.addEventListener('click', () => {
    if (!link.value || !canOpenLinks) return;
    linkRequest = nextId++;
    send({ id: linkRequest, method: 'ui/open-link', params: { url: link.value } });
  });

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
    if (linkRequest != null && message.id === linkRequest && message.error) {
      linkStatus.textContent = 'Could not open Builtiz. You can copy the draft link.';
      copyLink.hidden = false;
    }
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
