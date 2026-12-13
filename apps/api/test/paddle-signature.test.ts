import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SIGNATURE_TOLERANCE_SECONDS, signPaddle, verifyPaddleSignature } from '../src/billing/paddle-signature.js';

/** Paddle's webhook signature, checked by hand (stress case 2). The check through the real app is in billing-webhook.test.ts. */
describe("Paddle's webhook signature", () => {
  const secret = 'pdl_ntfset_01test_secret_value';
  const body = Buffer.from('{"event_id":"evt_01","event_type":"subscription.updated","data":{"id":"sub_01"}}');
  const now = 1_765_000_000_000;
  const ts = Math.floor(now / 1000);

  it('takes a good signature, and one of two during a secret rotation', () => {
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts), [secret], now)).toEqual({ ok: true });
    const other = createHmac('sha256', 'the-old-secret').update(`${ts}:`).update(body).digest('hex');
    const both = `${signPaddle(body, secret, ts)};h1=${other}`;
    expect(verifyPaddleSignature(body, both, [secret], now)).toEqual({ ok: true });
    expect(verifyPaddleSignature(body, `ts=${ts};h1=${other};${signPaddle(body, secret, ts).split(';')[1]}`, [secret], now)).toEqual({ ok: true });
    // Builtiz's own two secrets while it rotates: either one.
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts), ['the-new-one', secret], now)).toEqual({ ok: true });
  });

  it('refuses a wrong secret, a changed body, and a body written again from its JSON', () => {
    expect(verifyPaddleSignature(body, signPaddle(body, 'not-the-secret', ts), [secret], now)).toEqual({ ok: false, why: 'mismatch', signedSecondsAgo: 0 });
    const changed = Buffer.from(body.toString().replace('sub_01', 'sub_02'));
    expect(verifyPaddleSignature(changed, signPaddle(body, secret, ts), [secret], now)).toEqual({ ok: false, why: 'mismatch', signedSecondsAgo: 0 });
    const rewritten = Buffer.from(JSON.stringify(JSON.parse(body.toString()), null, 1));
    expect(verifyPaddleSignature(rewritten, signPaddle(body, secret, ts), [secret], now)).toEqual({ ok: false, why: 'mismatch', signedSecondsAgo: 0 });
  });

  it('refuses a timestamp outside the window, either way, and takes one just inside it', () => {
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - SIGNATURE_TOLERANCE_SECONDS - 1), [secret], now)).toEqual({ ok: false, why: 'old', signedSecondsAgo: SIGNATURE_TOLERANCE_SECONDS + 1 });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts + SIGNATURE_TOLERANCE_SECONDS + 1), [secret], now)).toEqual({ ok: false, why: 'old', signedSecondsAgo: -SIGNATURE_TOLERANCE_SECONDS - 1 });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - SIGNATURE_TOLERANCE_SECONDS), [secret], now)).toEqual({ ok: true });
  });

  it('the window is 60 seconds: signed 61 seconds before it came is refused, 59 and 60 are taken; the same for a clock running ahead', () => {
    // The numbers themselves, not the constant: Paddle signs each retry anew (the sandbox check of 13 Dec 2026), so
    // the window only has room for two clocks to differ and for the delivery's time on its way.
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - 61), [secret], now)).toEqual({ ok: false, why: 'old', signedSecondsAgo: 61 });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - 60), [secret], now)).toEqual({ ok: true });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - 59), [secret], now)).toEqual({ ok: true });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts + 59), [secret], now)).toEqual({ ok: true });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts + 60), [secret], now)).toEqual({ ok: true });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts + 61), [secret], now)).toEqual({ ok: false, why: 'old', signedSecondsAgo: -61 });
    // Whole seconds, as the log says them: 60 is taken whatever the part of a second the clock is at.
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - 60), [secret], now + 999)).toEqual({ ok: true });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - 61), [secret], now + 1)).toEqual({ ok: false, why: 'old', signedSecondsAgo: 61 });
  });

  it("calls a signature old only when it is Paddle's: an old time under a wrong signature is a mismatch, since anyone can write a time", () => {
    expect(verifyPaddleSignature(body, signPaddle(body, 'not-the-secret', ts - 3600), [secret], now)).toEqual({ ok: false, why: 'mismatch', signedSecondsAgo: 3600 });
    expect(verifyPaddleSignature(body, signPaddle(body, secret, ts - 3600), [secret], now)).toEqual({ ok: false, why: 'old', signedSecondsAgo: 3600 });
  });

  it('refuses a missing header, a header sent twice, and every shape that is not ts and h1', () => {
    const good = signPaddle(body, secret, ts);
    expect(verifyPaddleSignature(body, undefined, [secret], now)).toEqual({ ok: false, why: 'missing' });
    expect(verifyPaddleSignature(body, '', [secret], now)).toEqual({ ok: false, why: 'missing' });
    expect(verifyPaddleSignature(body, [good, good], [secret], now)).toEqual({ ok: false, why: 'shape' });
    for (const bad of [`h1=${good.split('h1=')[1]}`, `ts=${ts}`, `ts=${ts};h1=xyz`, `ts=abc;h1=${good.split('h1=')[1]}`, `ts=${ts};ts=${ts};h1=${good.split('h1=')[1]}`, 'garbage', `${good};=x`]) {
      expect(verifyPaddleSignature(body, bad, [secret], now), bad).toMatchObject({ ok: false });
    }
    // A signature that does not match says how long before it came it was signed: a retry that keeps its first
    // signing time shows here, on the sandbox, well inside the window.
    expect(verifyPaddleSignature(body, signPaddle(body, 'not-the-secret', ts - 45), [secret], now)).toEqual({ ok: false, why: 'mismatch', signedSecondsAgo: 45 });
    // With no secret set, nothing passes.
    expect(verifyPaddleSignature(body, good, [], now)).toEqual({ ok: false, why: 'mismatch', signedSecondsAgo: 0 });
  });
});
