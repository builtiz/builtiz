import type { DbHandle } from '@builtiz/db';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { callLimits } from '../src/call-limit.js';
import { reportError } from '../src/error-reports.js';
import { EmailCapReached, type MailNotSent } from '../src/sign-in/mailer.js';
import { mailFailureReporter, serviceMailer } from '../src/sign-in/service-mailer.js';
import { freshDb } from './helpers.js';

vi.mock('../src/error-reports.js', async (original) => ({ ...(await original<typeof import('../src/error-reports.js')>()), reportError: vi.fn() }));

let handle: DbHandle;
beforeAll(async () => {
  handle = await freshDb();
});
afterAll(async () => {
  vi.restoreAllMocks();
  await handle.pool.end();
});

it.each(['api', 'worker'] as const)('from the %s: a failure is reported as the mail service, and an email held by a cap once, as the cap', async (where) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(reportError).mockClear();
  await handle.pool.query('truncate table call_limits');
  const down = new Error('down');
  const mailer = serviceMailer({ send: async () => Promise.reject(down) }, callLimits(handle.db), { perHour: 1, perDay: 5, signInPerHour: 5, signInPerDay: 5 }, where, mailFailureReporter(where));
  const email = { to: 'ada@builtiz.test', subject: 'Your post was not posted', text: 'x' };
  await expect(mailer.send(email)).rejects.toBe(down);
  await expect(mailer.send(email)).rejects.toBeInstanceOf(EmailCapReached);
  expect(vi.mocked(reportError).mock.calls.map(([error, place]) => [(error as MailNotSent | EmailCapReached).code, place])).toEqual([
    ['MAIL_NOT_SENT', { where, route: 'mail-service', each: true }],
    ['EMAIL_CAP_HOUR', { where, route: 'email-cap', each: true }],
  ]);
});

it('reports each kind of failure once in ten minutes, and again when a report was not sent', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(reportError).mockClear();
  await handle.pool.query('truncate table call_limits');
  let now = 1_000_000;
  let failure: Error = new Error('down');
  const caps = { perHour: 50, perDay: 50, signInPerHour: 50, signInPerDay: 50 };
  const mailer = serviceMailer({ send: async () => Promise.reject(failure) }, callLimits(handle.db), caps, 'api', mailFailureReporter('api', () => now));
  const fail = () => expect(mailer.send({ to: 'ada@builtiz.test', subject: 'Your post was not posted', text: 'x' })).rejects.toBe(failure);
  const codes = () => vi.mocked(reportError).mock.calls.map(([error]) => (error as MailNotSent).code);
  vi.mocked(reportError).mockReturnValueOnce('dropped');
  await fail();
  await fail();
  await fail();
  expect(codes()).toEqual(['MAIL_NOT_SENT', 'MAIL_NOT_SENT']);
  // One address refused never hides a refused password.
  failure = Object.assign(new Error('no such address'), { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 });
  await fail();
  failure = Object.assign(new Error('bad password'), { code: 'EAUTH' });
  await fail();
  expect(codes().slice(2)).toEqual(['MAIL_ADDRESS_REFUSED', 'MAIL_SIGN_IN_REFUSED']);
  now += 10 * 60_000 - 1;
  await fail();
  expect(codes()).toHaveLength(4);
  now += 1;
  await fail();
  expect(codes()).toHaveLength(5);
  expect(console.error).toHaveBeenCalledWith('[email] MAIL_SIGN_IN_REFUSED: 1 more since the last report');
});
