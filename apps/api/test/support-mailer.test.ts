import { expect, it, vi } from 'vitest';
import { smtpMailer } from '../src/sign-in/mailer.js';

const sendMail = vi.hoisted(() => vi.fn());
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

it('sends replies to one verified mailbox and leaves other mail unchanged', async () => {
  const from = 'sender@builtiz.test';
  const mailer = smtpMailer('smtp://unused.invalid', from);
  const message = { to: 'help@builtiz.test', subject: 'Help', text: 'Reply to somebody@builtiz.test' };
  await mailer.send({ ...message, verifiedReplyTo: 'owner+test@builtiz.test' });
  expect(sendMail).toHaveBeenNthCalledWith(1, { ...message, from, replyTo: { name: '', address: 'owner+test@builtiz.test' } });
  await mailer.send(message);
  expect(sendMail).toHaveBeenNthCalledWith(2, { ...message, from });
});
