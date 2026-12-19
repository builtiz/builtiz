export const SUPPORT_EMAIL = 'hello@builtiz.com';

export function supportReference(value: unknown): string | null {
  return typeof value === 'string' && value.trim() === value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value) ? value : null;
}

export function supportMessage(topic: string, message: string, reference: string) {
  const subject = `Builtiz ${topic}`;
  const body = [message.trim(), reference.trim() && `Reference: ${reference.trim()}`].filter(Boolean).join('\n\n');
  return { subject, body, href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` };
}
