export const SUPPORT_EMAIL = 'hello@builtiz.com';

export function supportMessage(topic: string, message: string, reference: string) {
  const subject = `Builtiz ${topic}`;
  const body = [message.trim(), reference.trim() && `Reference: ${reference.trim()}`].filter(Boolean).join('\n\n');
  return { subject, body, href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` };
}
