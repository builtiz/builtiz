import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emails, MailNotSent, reportingMailer, smtpMailer } from '../src/sign-in/mailer.js';

const sendMail = vi.hoisted(() => vi.fn());
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

beforeEach(() => { sendMail.mockReset(); });

it('sends replies to one verified mailbox and leaves other mail unchanged', async () => {
  const from = 'sender@builtiz.test';
  const mailer = smtpMailer('smtp://unused.invalid', from, 'https://app.builtiz.test');
  const message = { to: 'help@builtiz.test', subject: 'Help', text: 'Reply to somebody@builtiz.test' };
  await mailer.send({ ...message, verifiedReplyTo: 'owner+test@builtiz.test' });
  expect(sendMail).toHaveBeenNthCalledWith(1, { ...message, from, replyTo: { name: '', address: 'owner+test@builtiz.test' } });
  await mailer.send(message);
  expect(sendMail).toHaveBeenNthCalledWith(2, { ...message, from });
});

it("sends a person's email as plain text and HTML together", async () => {
  await smtpMailer('smtp://unused.invalid', 'sender@builtiz.test', 'https://app.builtiz.test').send(emails.resetPassword('ada@builtiz.test', 'https://app.builtiz.test/new-password?token=t'));
  const [sent] = sendMail.mock.calls[0]!;
  expect(Object.keys(sent).sort()).toEqual(['from', 'html', 'subject', 'text', 'to']);
  expect(sent.text).toContain('https://app.builtiz.test/new-password?token=t');
  expect(sent.html).toContain('href="https://app.builtiz.test/new-password?token=t"');
});

it.each([
  ['EENVELOPE', 'MAIL FROM', 450, true],
  ['EENVELOPE', 'RCPT TO', 550, false],
  ['EENVELOPE', 'DATA', 554, false],
  ['EMESSAGE', 'DATA', 451, true],
  ['EMESSAGE', 'DATA', 550, false],
] as const)('reports an explicit %s refusal at %s (%i) for support only', async (code, command, responseCode, temporary) => {
  const refused = Object.assign(new Error('private server response'), { code, command, responseCode });
  const mailer = smtpMailer('smtp://unused.invalid', 'sender@builtiz.test', 'https://app.builtiz.test');
  const message = { to: 'help@builtiz.test', subject: 'Help', text: 'Question' };
  sendMail.mockRejectedValueOnce(refused).mockRejectedValueOnce(refused);
  await expect(mailer.send({ ...message, verifiedReplyTo: 'owner@builtiz.test' })).rejects.toMatchObject({
    name: 'SupportMailRefused', temporary,
  });
  await expect(mailer.send(message)).rejects.toBe(refused);
});

it.each([
  { code: 'ECONNECTION', command: 'DATA' },
  { code: 'ETIMEDOUT', command: 'DATA', responseCode: 450 },
  { code: 'EMESSAGE', command: 'DATA', responseCode: 250 },
  { code: 'EMESSAGE', command: 'DATA', responseCode: '550' },
  { code: 'EENVELOPE', command: 'CONN', responseCode: 550 },
])('preserves the original error when refusal is uncertain for %j', async (details) => {
  const error = Object.assign(new Error('private server response'), details);
  const mailer = smtpMailer('smtp://unused.invalid', 'sender@builtiz.test', 'https://app.builtiz.test');
  sendMail.mockRejectedValueOnce(error);
  await expect(mailer.send({ to: 'help@builtiz.test', subject: 'Help', text: 'Question', verifiedReplyTo: 'owner@builtiz.test' }))
    .rejects.toBe(error);
});

describe('an email the mail service did not take is reported', () => {
  const message = { to: 'ada@builtiz.test', subject: 'Your post was not posted', text: 'private words' };
  const mailer = () => {
    const reported: MailNotSent[] = [];
    return { reported, send: reportingMailer(smtpMailer('smtp://unused.invalid', 'sender@builtiz.test', 'https://app.builtiz.test'), (error) => reported.push(error)).send };
  };

  it.each([
    ['one address refused', { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 }, 'MAIL_ADDRESS_REFUSED'],
    ['a refusal for now', { code: 'EENVELOPE', command: 'MAIL FROM', responseCode: 450 }, 'MAIL_REFUSED_FOR_NOW'],
    ['a service closing on everyone', { code: 'EPROTOCOL', command: 'CONN', responseCode: 421 }, 'MAIL_REFUSED_FOR_NOW'],
    ['a refusal for good', { code: 'EMESSAGE', command: 'DATA', responseCode: 550 }, 'MAIL_REFUSED'],
    ['a refused sign-in', { code: 'EAUTH', command: 'AUTH PLAIN', responseCode: 535 }, 'MAIL_SIGN_IN_REFUSED'],
    ['no answer', { code: 'ETIMEDOUT', command: 'CONN' }, 'MAIL_NO_ANSWER'],
    ['a closed connection', { code: 'ECONNREFUSED' }, 'MAIL_NO_ANSWER'],
    ['anything else', {}, 'MAIL_NOT_SENT'],
  ])('%s, by a code of ours, and the caller still gets the error itself', async (_, details, code) => {
    const error = Object.assign(new Error('550 ada@builtiz.test private server response'), details);
    sendMail.mockRejectedValueOnce(error);
    const { reported, send } = mailer();
    await expect(send(message)).rejects.toBe(error);
    expect(reported.map((one) => one.code)).toEqual([code]);
    expect(reported[0]).toBeInstanceOf(MailNotSent);
    // Nothing of the service's answer or of the email goes along, as a message or as a cause.
    expect(`${reported[0]!.message} ${reported[0]!.stack}`).not.toMatch(/ada@|private/);
    expect(reported[0]!.cause).toBeUndefined();
  });

  it.each([[450, 'MAIL_REFUSED_FOR_NOW'], [550, 'MAIL_REFUSED']])('a refused support message (%i) too, and support still hears it was refused', async (responseCode, code) => {
    sendMail.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'EMESSAGE', command: 'DATA', responseCode }));
    const { reported, send } = mailer();
    await expect(send({ ...message, verifiedReplyTo: 'owner@builtiz.test' })).rejects.toMatchObject({ name: 'SupportMailRefused' });
    expect(reported.map((one) => one.code)).toEqual([code]);
  });

  it('nothing is reported for an email it took, and a report that fails changes nothing', async () => {
    const { reported, send } = mailer();
    await send(message);
    expect(reported).toEqual([]);
    const error = new Error('x');
    const broken = reportingMailer({ send: async () => Promise.reject(error) }, () => { throw new Error('reports are down'); });
    await expect(broken.send(message)).rejects.toBe(error);
  });
});
