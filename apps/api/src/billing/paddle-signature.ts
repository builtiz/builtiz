import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Paddle's webhook signature (`study.md` 1.3, 3.6, read 8 Dec 2026): the `Paddle-Signature` header holds `ts=<unix
 * seconds>` and one or more `h1=<hex>` (more than one while a secret is rotated), separated by `;`. Each `h1` is
 * HMAC-SHA256, keyed by the destination's secret, of `<ts>:<raw body>`. The body is the bytes as they came, never
 * JSON parsed and written again.
 *
 * No SDK: the check is these lines with `node:crypto`. Paddle's SDK allows 5 seconds between `ts` and now; Builtiz
 * allows `SIGNATURE_TOLERANCE_SECONDS` either way: room for this clock and Paddle's to differ, and for the delivery's
 * own time on the way. Paddle signs each retry anew (seen on the sandbox, 13 Dec 2026:
 * `docs/research/2026-12-08-billing/sandbox-checks.md`), so the window needs no room for a retry, and a delivery
 * that was slow on its way is sent again with a new signing time (seen on the sandbox only; live is unchecked). A
 * clock steadily more than the window from Paddle's refuses every delivery until it is set right, and is reported
 * (`BILLING_WEBHOOK_CLOCK`, `webhook.ts`; `docs/architecture.md`, Known gaps).
 * A replay inside the window changes nothing: each event is recorded once by its id.
 */
export const SIGNATURE_TOLERANCE_SECONDS = 60;

/**
 * `signedSecondsAgo`: how long before it came a refused delivery was signed (negative: signed ahead of this clock).
 * `old`: Paddle signed it, outside the window. `mismatch`: not signed with the destination's secret, whatever its time.
 * Only a time, so the log may say it: it showed on the sandbox that a retry is signed anew, and shows a clock that differs.
 */
export type SignatureCheck = { ok: true } | { ok: false; why: 'missing' | 'shape' } | { ok: false; why: 'old' | 'mismatch'; signedSecondsAgo: number };

const HEX64 = /^[0-9a-f]{64}$/;

export function verifyPaddleSignature(rawBody: Buffer, header: string | string[] | undefined, secrets: readonly string[], nowMs: number): SignatureCheck {
  // A header sent twice is not Paddle's: refused rather than guessed between.
  if (header === undefined || header === '') return { ok: false, why: 'missing' };
  if (Array.isArray(header) || header.length > 2000) return { ok: false, why: 'shape' };
  let ts: string | undefined;
  const signatures: string[] = [];
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at <= 0) return { ok: false, why: 'shape' };
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (key === 'ts') {
      if (ts !== undefined) return { ok: false, why: 'shape' };
      ts = value;
    } else if (key === 'h1') {
      if (!HEX64.test(value)) return { ok: false, why: 'shape' };
      signatures.push(value);
    }
    // Any other key is a later scheme of Paddle's: left alone, as its SDK does.
  }
  if (ts === undefined || !/^[0-9]{1,12}$/.test(ts) || signatures.length === 0 || signatures.length > 4) return { ok: false, why: 'shape' };
  // In whole seconds, as the log says it: the refusal and its line never disagree at the window's edge.
  const signedSecondsAgo = Math.floor(nowMs / 1000) - Number(ts);
  // The signature first, the time after: anyone can write a time into the header, so `old` is said only of a
  // delivery Paddle signed (the clock alarm counts on it, `webhook.ts`).
  let signed = false;
  for (const secret of secrets) {
    const expected = createHmac('sha256', secret).update(`${ts}:`, 'utf8').update(rawBody).digest();
    for (const given of signatures) {
      const bytes = Buffer.from(given, 'hex');
      // Both are 32 bytes here (`HEX64`), so the comparison is constant time.
      if (bytes.length === expected.length && timingSafeEqual(bytes, expected)) signed = true;
    }
  }
  if (!signed) return { ok: false, why: 'mismatch', signedSecondsAgo };
  if (Math.abs(signedSecondsAgo) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, why: 'old', signedSecondsAgo };
  return { ok: true };
}

/** A header as Paddle signs, for the stand-in and the tests. */
export function signPaddle(rawBody: Buffer | string, secret: string, tsSeconds: number): string {
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const h1 = createHmac('sha256', secret).update(`${tsSeconds}:`, 'utf8').update(body).digest('hex');
  return `ts=${tsSeconds};h1=${h1}`;
}
