import type { Post } from '@builtiz/contracts';

export const SUPPORT_EMAIL = 'hello@builtiz.com';

export function supportReference(value: unknown): string | null {
  return typeof value === 'string' && value.trim() === value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value) ? value : null;
}

// Each destination has its own post. A second send or a different destination has a different reference.
export function deliverySupportHref(post: Pick<Post, 'state' | 'id'>): string | null {
  const reference = post.state === 'checking' ? supportReference(post.id) : null;
  return reference ? `/settings/support?topic=publishing&ref=${reference}` : null;
}

export function supportMessage(topic: string, message: string, reference: string) {
  const subject = `Builtiz ${topic}`;
  const body = [message.trim(), reference.trim() && `Reference: ${reference.trim()}`].filter(Boolean).join('\n\n');
  return { subject, body, href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` };
}
