import { beforeEach, expect, it, vi } from 'vitest';
import { emails, smtpMailer } from '../src/sign-in/mailer.js';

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
