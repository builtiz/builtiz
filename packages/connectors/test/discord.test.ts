import { describe, expect, it } from 'vitest';
import { HttpFailure, RenewalDeferred, SignInEnded, type Http, type HttpAnswer } from '../src/contract.js';
import { discordConnector } from '../src/discord/connector.js';
import { countDiscord, DISCORD_RULES } from '../src/discord/rules.js';
import { classifyDiscordAnswer, executeWebhook, imagesBody, messageBody, readWebhookSecrets, scrub, webhookAddress } from '../src/discord/webhook.js';

const now = new Date('2026-12-08T10:00:00.000Z');
const hook = { webhookId: '347114750880120863', webhookToken: 'stand-in-webhook-token-for-tests-only', guildId: '290926792226357250', channelId: '345626669224982402' };
const answer = (status: number, value: unknown = {}, headers: Record<string, string> = {}): HttpAnswer => ({ status, headers, body: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)) });
const classify = (status: number, value: unknown = {}, headers: Record<string, string> = {}) => classifyDiscordAnswer(answer(status, value, headers), hook, now);

describe("how Builtiz counts a Discord message", () => {
  it('takes 2,000, counted in UTF-16 units so an emoji is never under-counted', () => {
    expect(DISCORD_RULES.text.max).toBe(2000);
    expect(countDiscord('hello')).toBe(5);
    expect(countDiscord('🚀')).toBe(2);
    expect(countDiscord('café')).toBe(4);
  });
});

describe('what each answer to a webhook send means', () => {
  it('200 with the message: posted, with its address in the channel', () => {
    expect(classify(200, { id: '1185558470219980800', webhook_id: hook.webhookId, channel_id: hook.channelId, content: 'hi' })).toEqual({
      kind: 'posted',
      externalId: '1185558470219980800',
      url: `https://discord.com/channels/${hook.guildId}/${hook.channelId}/1185558470219980800`,
    });
  });

  const message = { id: '1185558470219980800', channel_id: hook.channelId, webhook_id: hook.webhookId };
  it.each([
    { channel_id: undefined }, { channel_id: 'invalid' }, { webhook_id: '347114750880120864' },
    { webhook_id: undefined }, { id: '000000000000000000' },
  ])('never guesses where an incomplete or unrelated message went (%j)', (change) => {
    const result = classify(200, { ...message, ...change });
    expect(result.kind).toBe('unknown');
    expect(result).not.toHaveProperty('thenReconnect');
  });

  it('checks distinct returned files against the number sent, even after a webhook move', async () => {
    const file = { bytes: new Uint8Array([1]), contentType: 'image/png', description: '' };
    const form = await imagesBody('News', [file, file]);
    const first = { id: '1185558470219980801' };
    const second = { id: '1185558470219980802' };
    const send = (attachments: unknown, channel = hook.channelId) => executeWebhook(
      { request: async () => answer(200, { ...message, attachments, channel_id: channel }) },
      'https://discord.com', hook, 'News', () => now, undefined, form,
    );
    for (const files of [undefined, [], [first], [first, first], [first, null], [first, { id: '0' }], [first, second, first]]) {
      expect.soft((await send(files)).kind).toBe('unknown');
    }
    expect(await send([first], '345626669224982499')).toMatchObject({ kind: 'unknown', thenReconnect: true });
    expect(await send([first, second])).toMatchObject({ kind: 'posted', externalId: message.id });
  });

  it('200 without an id, or 204, may have been saved: unclear, never sent again', () => {
    expect(classify(200, { content: 'hi' }).kind).toBe('unknown');
    expect(classify(200, '<html>').kind).toBe('unknown');
    expect(classify(204, '').kind).toBe('unknown');
  });

  it('429 waits as long as Discord says, never under a minute, a minute when it says nothing', () => {
    expect(classify(429, { message: 'You are being rate limited.', retry_after: 1.5, global: false })).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 60_000) });
    expect(classify(429, { retry_after: 90.5 })).toMatchObject({ retryAt: new Date(now.getTime() + 90_500) });
    expect(classify(429, {}, { 'retry-after': '120' })).toMatchObject({ retryAt: new Date(now.getTime() + 120_000) });
    expect(classify(429, 'cloudflare')).toMatchObject({ retryAt: new Date(now.getTime() + 60_000) });
  });

  it('a webhook that is gone (404, 10015) needs connecting again, with no check first', () => {
    for (const [status, code] of [[404, 10015], [400, 10015]] as const) {
      expect(classify(status, { message: 'Unknown Webhook', code })).toMatchObject({ kind: 'auth', expired: false, problem: 'needs_reconnecting' });
    }
  });

  it("a 403 or 404 with none of Discord's codes marks no channel: it waits an hour", () => {
    for (const status of [403, 404]) expect(classify(status, '<html>Access denied</html>')).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 3_600_000) });
  });

  it('names the channel Discord says the message went to', () => {
    expect(classify(200, { id: '1185558470219980800', webhook_id: hook.webhookId, channel_id: '999999999999999999' })).toMatchObject({ url: `https://discord.com/channels/${hook.guildId}/999999999999999999/1185558470219980800` });
  });

  it('a refused token (401, 50027) is checked once before the account is marked', () => {
    expect(classify(401, { message: 'Invalid Webhook Token', code: 50027 })).toMatchObject({ kind: 'auth', expired: true, problem: 'needs_reconnecting' });
  });

  it('403 (missing access or permissions): the channel cannot take posts, on hold', () => {
    expect(classify(403, { message: 'Missing Permissions', code: 50013 })).toMatchObject({ kind: 'auth', problem: 'account_cannot_post' });
    expect(classify(403, { message: 'Missing Access', code: 50001 })).toMatchObject({ kind: 'auth', problem: 'account_cannot_post' });
  });

  it('slowmode and write limits wait, because Discord wrote nothing', () => {
    expect(classify(400, { message: 'Slowmode', code: 20016, retry_after: 300 })).toMatchObject({ kind: 'limited', retryAt: new Date(now.getTime() + 300_000) });
    expect(classify(400, { message: 'write limit', code: 20028 }).kind).toBe('limited');
  });

  it('too long is too long, by its form error or 413', () => {
    const tooLong = { code: 50035, message: 'Invalid Form Body', errors: { content: { _errors: [{ code: 'BASE_TYPE_MAX_LENGTH', message: 'Must be 2000 or fewer in length.' }] } } };
    expect(classify(400, tooLong)).toMatchObject({ kind: 'rejected', problem: 'too_long' });
    expect(classify(413, { code: 40005 })).toMatchObject({ kind: 'rejected', problem: 'too_long' });
  });

  it('the server filters, an empty message: refused', () => {
    for (const code of [200000, 240000, 50006, 50035]) expect(classify(400, { code })).toMatchObject({ kind: 'rejected', problem: 'refused' });
  });

  it('a forum or media channel cannot take posts from Builtiz: on hold, as for missing permissions', () => {
    for (const code of [220001, 220003]) expect(classify(400, { code })).toMatchObject({ kind: 'auth', problem: 'account_cannot_post' });
  });

  it('a server error or overload may have been saved: unclear', () => {
    for (const status of [500, 502, 503, 504]) expect(classify(status, { code: 130000 }).kind).toBe('unknown');
  });
});

describe('sending', () => {
  const recording = (reply: () => Promise<HttpAnswer>) => {
    const calls: Array<{ url: string; json: unknown }> = [];
    const http: Http = {
      async request(request) {
        calls.push({ url: request.url, json: request.json });
        return reply();
      },
    };
    return { http, calls };
  };

  it('asks wait=true, pings no one, and answers the message', async () => {
    const { http, calls } = recording(async () => answer(200, { id: '1185558470219980800', channel_id: hook.channelId, webhook_id: hook.webhookId }));
    const outcome = await executeWebhook(http, 'https://discord.com', hook, 'Shipped @everyone', () => now);
    expect(outcome.kind).toBe('posted');
    expect(calls[0]!.url).toBe(`https://discord.com/api/v10/webhooks/${hook.webhookId}/${hook.webhookToken}?wait=true`);
    expect(calls[0]!.json).toEqual(messageBody('Shipped @everyone'));
    expect(calls[0]!.json).toMatchObject({ allowed_mentions: { parse: [] } });
  });

  it('a connection that never opened is not sent; one cut after is unclear; neither logs the token', async () => {
    const never = recording(async () => {
      throw new HttpFailure(false, `connect ECONNREFUSED https://discord.com/api/v10/webhooks/1/${hook.webhookToken}`);
    });
    const notSent = await executeWebhook(never.http, 'https://discord.com', hook, 'x', () => now);
    expect(notSent.kind).toBe('not_sent');
    expect(JSON.stringify(notSent)).not.toContain(hook.webhookToken);
    const cut = recording(async () => {
      throw new HttpFailure(true, 'socket hang up');
    });
    expect((await executeWebhook(cut.http, 'https://discord.com', hook, 'x', () => now)).kind).toBe('unknown');
  });

  it('reads only secrets shaped as Discord makes them', () => {
    expect(readWebhookSecrets(hook)).toEqual(hook);
    expect(readWebhookSecrets({ ...hook, webhookToken: 'a/b?c' })).toBeNull();
    expect(readWebhookSecrets({ ...hook, guildId: '12' })).toBeNull();
    expect(scrub(`x ${hook.webhookToken} y`, hook.webhookToken)).toBe('x [token] y');
  });
});

describe('against the stand-in Discord', () => {
  const fetchHttp: Http = {
    async request(request) {
      let reply: Response;
      try {
        reply = await fetch(request.url, {
          method: request.method,
          headers: { ...(request.json !== undefined ? { 'content-type': 'application/json' } : {}), ...request.headers },
          ...(request.json !== undefined ? { body: JSON.stringify(request.json) } : {}),
          signal: AbortSignal.timeout(request.timeoutMs),
        });
      } catch (error) {
        throw new HttpFailure(!/ECONNREFUSED/.test(String((error as { cause?: unknown }).cause ?? error)), String(error));
      }
      const headers: Record<string, string> = {};
      reply.headers.forEach((value, name) => (headers[name] = value));
      return { status: reply.status, headers, body: Buffer.from(await reply.arrayBuffer()) };
    },
  };

  async function authorizeWebhook(stand: Awaited<ReturnType<typeof import('../src/testing/index.js').startDiscordStandIn>>) {
    const redirectUri = 'https://app.builtiz.test/api/social-accounts/discord/return';
    const page = await fetch(`${stand.url}/oauth2/authorize?response_type=code&client_id=${stand.clientId}&scope=webhook.incoming&state=s&redirect_uri=${encodeURIComponent(redirectUri)}`, { redirect: 'manual' });
    const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
    const token = await fetch(`${stand.url}/api/v10/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${stand.clientId}:${stand.clientSecret}`).toString('base64')}` },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }).toString(),
    });
    const webhook = ((await token.json()) as { webhook: { id: string; token: string; guild_id: string; channel_id: string } }).webhook;
    return readWebhookSecrets({ webhookId: webhook.id, webhookToken: webhook.token, guildId: webhook.guild_id, channelId: webhook.channel_id })!;
  }

  it('a picked channel hands over a webhook that posts once, and a lost reply is unclear with one message', async () => {
    const { startDiscordStandIn } = await import('../src/testing/index.js');
    const stand = await startDiscordStandIn();
    try {
      const channel = stand.addChannel('releases');
      const secrets = await authorizeWebhook(stand);
      expect(secrets.channelId).toBe(channel.channelId);

      expect((await executeWebhook(fetchHttp, stand.url, secrets, 'First', () => now)).kind).toBe('posted');
      stand.next('lost_reply');
      expect((await executeWebhook(fetchHttp, stand.url, secrets, 'Second', () => now)).kind).toBe('unknown');
      expect(stand.messagesIn(channel.channelId, 'Second')).toBe(1);
      stand.next('limited');
      expect((await executeWebhook(fetchHttp, stand.url, secrets, 'Third', () => now)).kind).toBe('limited');
      stand.deleteWebhooks();
      expect(await executeWebhook(fetchHttp, stand.url, secrets, 'Fourth', () => now)).toMatchObject({ kind: 'auth', problem: 'needs_reconnecting' });
      expect(stand.messages.map((m) => m.content)).toEqual(['First', 'Second']);
    } finally {
      await stand.close();
    }
  });

  it('reads the original channel, attachments and suppressed mentions after moving a webhook', async () => {
    const { startDiscordStandIn } = await import('../src/testing/index.js');
    const stand = await startDiscordStandIn();
    try {
      const channel = stand.addChannel('releases');
      const other = stand.addChannel('announcements');
      const secrets = await authorizeWebhook(stand);
      const text = '@everyone <@123456789012345678>';
      const form = await imagesBody(text, [
        { bytes: Buffer.from('ab'), contentType: 'image/png', description: 'First image' },
        { bytes: Buffer.from('c'), contentType: 'image/gif', description: 'Second image' },
      ]);
      const webhook = webhookAddress(stand.url, secrets);
      const sent = await fetch(webhook + '?wait=true', {
        method: 'POST',
        headers: { 'content-type': form.contentType },
        body: Buffer.from(form.bytes),
      });
      expect(sent.status).toBe(200);
      const message = await sent.json() as { id: string; attachments: Array<{ id: string }> };
      expect(message.attachments).toMatchObject([
        { filename: 'image-1.png', size: 2, content_type: 'image/png', description: 'First image' },
        { filename: 'image-2.gif', size: 1, content_type: 'image/gif', description: 'Second image' },
      ]);
      expect(new Set(message.attachments.map(({ id }) => id)).size).toBe(2);

      stand.moveWebhooks(other.channelId);
      const url = webhook + '/messages/' + message.id;
      const read = await fetch(url);
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({
        channel_id: channel.channelId,
        content: text,
        attachments: message.attachments,
        mention_everyone: false,
        mentions: [],
      });

      expect((await fetch(url, { method: 'DELETE' })).status).toBe(204);
      const missing = await fetch(url);
      expect(missing.status).toBe(404);
      expect(await missing.json()).toMatchObject({ code: 10008 });
    } finally {
      await stand.close();
    }
  });
});

describe('the review cases at the connector', () => {
  const scripted = (answers: HttpAnswer[]) => {
    const calls: string[] = [];
    const http: Http = {
      async request(request) {
        calls.push(request.method);
        const next = answers.shift();
        if (!next) throw new HttpFailure(false, 'no answer');
        return next;
      },
    };
    return { http, calls };
  };
  const connector = discordConnector({ clientId: '1', clientSecret: 's', authUrl: 'http://discord.test', apiUrl: 'http://discord.test' });
  const base = (http: Http) => ({ http, resolveTxt: async () => [], now: () => new Date() });
  const account = { networkAccountId: hook.channelId, handle: '', name: '', serverUrl: '' };

  it('ends the sign-in only when Discord says the webhook is unknown (10015) or its token invalid (50027)', async () => {
    await expect(connector.refresh(account, hook, base(scripted([answer(404, { message: 'Unknown Webhook', code: 10015 })]).http))).rejects.toBeInstanceOf(SignInEnded);
    await expect(connector.refresh(account, hook, base(scripted([answer(401, { message: 'Invalid Webhook Token', code: 50027 })]).http))).rejects.toBeInstanceOf(SignInEnded);
    // A 404 or 401 with no Discord code came from in front of Discord: checked again later.
    await expect(connector.refresh(account, hook, base(scripted([answer(404, '<html>Not Found</html>')]).http))).rejects.toBeInstanceOf(RenewalDeferred);
    await expect(connector.refresh(account, hook, base(scripted([answer(401, {})]).http))).rejects.toBeInstanceOf(RenewalDeferred);
  });

  it('asks Discord to delete the webhook, once more after a limit or a server error, and throws when it was not deleted', async () => {
    const done = scripted([answer(204)]);
    await connector.signOut(account, hook, base(done.http));
    expect(done.calls).toEqual(['DELETE']);
    const limited = scripted([answer(429, { retry_after: 0.01 }), answer(204)]);
    await connector.signOut(account, hook, base(limited.http));
    expect(limited.calls).toEqual(['DELETE', 'DELETE']);
    const broken = scripted([answer(502), answer(502)]);
    await expect(connector.signOut(account, hook, base(broken.http))).rejects.toThrow(/not deleted/);
    expect(broken.calls).toEqual(['DELETE', 'DELETE']);
    const refused = scripted([answer(403, { code: 50013, message: 'Missing Permissions' })]);
    await expect(connector.signOut(account, hook, base(refused.http))).rejects.toThrow(/not deleted/);
    // A 404 from in front of Discord is not "gone already".
    const edge = scripted([answer(404, '<html>Not Found</html>')]);
    await expect(connector.signOut(account, hook, base(edge.http))).rejects.toThrow(/not deleted/);
    const gone = scripted([answer(404, { code: 10015 })]);
    await connector.signOut(account, hook, base(gone.http));
    expect(gone.calls).toEqual(['DELETE']);
  });

  it('a send that went to another channel is posted, and says the account needs reconnecting', () => {
    const moved = classifyDiscordAnswer(answer(200, { id: '1185558470219980801', webhook_id: hook.webhookId, channel_id: '345626669224982499' }), hook, new Date());
    expect(moved).toMatchObject({ kind: 'posted', thenReconnect: true });
    expect(moved.kind === 'posted' && moved.url).toContain('345626669224982499');
    expect(classifyDiscordAnswer(answer(200, { id: '1185558470219980801', webhook_id: hook.webhookId, channel_id: hook.channelId }), hook, new Date())).not.toHaveProperty('thenReconnect');
  });
});

describe('the second review at the connector', () => {
  it('a 401, 403 or 404 with none of Discord\'s codes came from in front of Discord: an hour, marked as such', () => {
    for (const status of [401, 403, 404]) {
      const outcome = classifyDiscordAnswer(answer(status, '<html>blocked</html>'), hook, new Date('2026-12-08T10:00:00Z'));
      expect(outcome).toMatchObject({ kind: 'limited', fromEdge: true, retryAt: new Date('2026-12-08T11:00:00Z') });
    }
    expect(classifyDiscordAnswer(answer(401, { code: 50027, message: 'Invalid Webhook Token' }), hook, new Date())).toMatchObject({ kind: 'auth', expired: true });
  });
});
