import { countText } from '@builtiz/connectors/rules';
import { checkText } from './post-checker';

export const LINK_CHECK_NETWORKS = ['x', 'mastodon', 'bluesky', 'linkedin'] as const;
export const LINK_MAX = 4096;
export const MESSAGE_MAX = 5000;

type CheckedLink = { kind: 'valid'; text: string; host: string } | { kind: 'empty' } | { kind: 'invalid'; message: string };

const PRIVATE_PARAMETER = /^(?:access[-_]?token|refresh[-_]?token|id[-_]?token|token|password|passwd|secret|client[-_]?secret|api[-_]?key|auth|authorization|auth[-_]?code|code|session[-_]?token|reset[-_]?token|signature|sig|x-amz-signature|x-amz-credential|x-goog-signature|x-goog-credential)$/i;

/** Validate the exact text being counted. Parsing is local and never visits the address. */
export function checkLink(raw: string): CheckedLink {
  const text = raw.trim();
  if (!text) return { kind: 'empty' };
  if (text.length > LINK_MAX || /[\s\p{C}<>\\]/u.test(text) || !/^https?:\/\/[^/?#]+/i.test(text)) {
    return { kind: 'invalid', message: 'Enter one complete web link starting with https:// or http://.' };
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { kind: 'invalid', message: 'Check the address and try again.' };
  }

  const authority = text.match(/^https?:\/\/([^/?#]+)/i)?.[1] ?? '';
  // Check both fragment parameters and router queries, even if a value contains a question mark.
  const fragment = new URLSearchParams(url.hash.slice(1).replaceAll('?', '&'));
  if (authority.includes('@') || [...url.searchParams.keys(), ...fragment.keys()].some((key) => PRIVATE_PARAMETER.test(key))) {
    return { kind: 'invalid', message: 'This link may give someone access to a private account. Use a public share link.' };
  }

  // A bare host often means someone pasted an internal address or a typo. Public hosts have an ending.
  if (!url.hostname.includes('.') || url.hostname.endsWith('.localhost') || url.hostname === 'localhost') {
    return { kind: 'invalid', message: 'Enter a public web address with its full domain name.' };
  }

  return { kind: 'valid', text, host: url.host };
}

export function checkMessageLinks(message: string): string | null {
  for (const [link] of message.matchAll(/https?:\/\/[^\s<>]+/giu)) {
    if (checkLink(link).kind !== 'valid') return 'Check the link in your message. Use a public share link without private details.';
  }
  return null;
}

/** Keep the original words, avoid duplicating an exact standalone link, and separate appended links from the last word. */
export function linkedPost(message: string, link: string): string {
  if (message.split(/\s+/u).includes(link)) return message;
  if (!message.trim()) return link;
  return `${message.trimEnd()}\n${link}`;
}

export function compareLinkedPost(message: string, link: string) {
  const post = linkedPost(message, link);
  return {
    post,
    results: LINK_CHECK_NETWORKS.map((network) => ({
      network,
      linkCharacters: countText(network, link),
      ...checkText(network, post),
    })),
  };
}
