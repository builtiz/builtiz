import { randomInt } from 'node:crypto';

const ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

/**
 * A Bluesky record key in the form its post schema asks for: 13 characters that
 * hold the time in microseconds and 10 random bits. Builtiz chooses it before
 * sending, so a post whose reply was lost is found again by exactly this key.
 */
export function newTid(now = Date.now()): string {
  let value = (BigInt(now) * 1000n + BigInt(randomInt(1000))) << 10n;
  value |= BigInt(randomInt(1024));
  let out = '';
  for (let i = 12; i >= 0; i -= 1) out += ALPHABET[Number((value >> (5n * BigInt(i))) & 31n)];
  return out;
}

export function isTid(value: string): boolean {
  return /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(value);
}
