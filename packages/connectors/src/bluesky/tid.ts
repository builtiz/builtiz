import { randomInt } from 'node:crypto';

const ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

/**
 * A Bluesky record key in the form its post schema asks for: 13 characters that
 * hold the time in microseconds and 10 random bits. Builtiz chooses it before
 * sending, so a post whose reply was lost is found again by exactly this key.
 */
let last = 0n;

export function newTid(now = Date.now()): string {
  // The time in microseconds, and never the same or an earlier one twice in this process: two keys made in
  // the same millisecond still differ, with the 10 random bits there for other processes.
  let micros = BigInt(now) * 1000n + BigInt(randomInt(1000));
  if (micros <= last) micros = last + 1n;
  last = micros;
  let value = (micros << 10n) | BigInt(randomInt(1024));
  let out = '';
  for (let i = 12; i >= 0; i -= 1) out += ALPHABET[Number((value >> (5n * BigInt(i))) & 31n)];
  return out;
}

export function isTid(value: string): boolean {
  return /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(value);
}

/**
 * The smallest key `newTid` could have made at `time`: every key made at or after it sorts at or after this one, as
 * text. A read of an account's records, newest key first, has passed every post made since `time` once it reaches a
 * key below it.
 */
export function tidFloor(time: number): string {
  const value = (BigInt(time) * 1000n) << 10n;
  let out = '';
  for (let i = 12; i >= 0; i -= 1) out += ALPHABET[Number((value >> (5n * BigInt(i))) & 31n)];
  return out;
}
