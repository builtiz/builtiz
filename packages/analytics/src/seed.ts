import { createHash } from 'node:crypto';

/**
 * Builtiz's own namespace for event ids (a random v4 uuid chosen once, 5 Dec 2026). Never change it: every event
 * id already sent was made from it.
 */
const NAMESPACE = 'b2a8f0d4-6c1e-4f3a-9d57-1e8c3b6a40f2';

/**
 * An event's id: a UUID version 5 (RFC 9562) of the event's name and its seed. The same event from the same row
 * always gets the same id, so a send made twice (a worker that stopped between the outcome and the event) is one
 * event at PostHog, while a real repeat (a post failing on two attempts) has its own row and its own id.
 */
export function eventId(event: string, seed: string): string {
  return uuidV5(NAMESPACE, `${event}:${seed}`);
}

/** A UUID version 5 of `name` in `namespace` (RFC 9562, section 5.5), with Node's own SHA-1. */
export function uuidV5(namespace: string, name: string): string {
  const hash = createHash('sha1').update(Buffer.from(namespace.replaceAll('-', ''), 'hex')).update(name, 'utf8').digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
