import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small stand-in for Discord, for tests and local demos: the page where a person picks a channel for Builtiz's
 * webhook (OAuth `webhook.incoming`, with Authorize and Cancel to press by hand), the token exchange that hands the
 * webhook over, Execute Webhook with `wait=true`, Get Webhook with Token, and Delete Webhook Message, in the shapes
 * read from Discord's documentation on 8 Dec 2026. It keeps a ledger of every message, so a test counts what
 * "Discord" really has; `GET /ledger` answers it to another process. It is never used in production.
 */

/** What the next send does. */
export type DiscordSendStep =
  | 'ok'
  /** Saved, but the connection is cut before the reply. */
  | 'lost_reply'
  /** A server error, and nothing saved. */
  | 'error_unsent'
  /** 429 with `retry_after`. */
  | 'limited'
  /** 400, the server's filter blocked it. */
  | 'refused'
  /** 403, the webhook lost its permission in the channel. */
  | 'forbidden'
  /** 401 Invalid Webhook Token, once; the webhook itself still answers. */
  | 'expired'
  /** 400 220001: the channel is a forum, where a webhook needs a thread. */
  | 'forum'
  /** 403 with no Discord code: something in front of Discord refused it (an edge page). Nothing saved. */
  | 'edge'
  /** 413 40005: a file in the send is too large. Nothing saved. */
  | 'file_too_big'
  /** 400 50046: a file in the send is not one Discord takes. Nothing saved. */
  | 'file_invalid';

/** One file a message carries, as the stand-in received it. */
export interface DiscordFile {
  id: string;
  filename: string;
  contentType: string;
  bytes: number;
  /** The attachment's description (alt text), when it was given one. */
  description?: string;
}

export interface DiscordChannel {
  guildId: string;
  channelId: string;
  name: string;
}

export interface DiscordMessage {
  id: string;
  webhookId: string;
  channelId: string;
  content: string;
  body: Record<string, unknown>;
  /** The files of the message (`files[n]`, named in `attachments`), in order. */
  files: DiscordFile[];
}

export interface DiscordStandIn {
  url: string;
  clientId: string;
  clientSecret: string;
  messages: DiscordMessage[];
  /** How many sends arrived, whatever their answer. */
  sends: number;
  /** How many Get Webhook with Token calls arrived (Builtiz's check that a webhook still exists). */
  checks: number;
  addChannel(name: string): DiscordChannel;
  /** The channel the next authorization picks, when the page answers at once. */
  pick(channelId: string): void;
  next(...steps: DiscordSendStep[]): void;
  /** Deletes every webhook, as a server owner does in Server Settings, Integrations. */
  deleteWebhooks(): void;
  /** The ids of the webhooks that still exist. */
  webhookIds(): string[];
  /** Moves every webhook to another channel, as a server owner can in Integrations: sends then post there. */
  moveWebhooks(channelId: string): void;
  /** Deleting a webhook answers 403 Missing Permissions while true, and nothing is deleted. */
  refuseDeletes: boolean;
  /** Answers the page at once, as if Authorize was pressed (tests); off for a person pressing it by hand. */
  autoAllow: boolean;
  messagesIn(channelId: string, text?: string): number;
  close(): Promise<void>;
}

const html = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const snowflake = (() => {
  let next = 1_185_558_470_219_980_800n;
  return () => String((next += 1n));
})();

/** Both webhook message endpoints return the stored message and its attachments. */
function messageBody(message: DiscordMessage) {
  return {
    id: message.id,
    type: 0,
    content: message.content,
    channel_id: message.channelId,
    webhook_id: message.webhookId,
    author: { id: message.webhookId, username: 'Builtiz', bot: true },
    // The stand-in does not notify users. Builtiz always suppresses mentions.
    mention_everyone: false,
    mentions: [],
    attachments: message.files.map((file, at) => ({
      id: file.id,
      filename: file.filename,
      size: file.bytes,
      content_type: file.contentType,
      url: `https://cdn.discordapp.test/${at}/${file.filename}`,
      ...(file.description !== undefined ? { description: file.description } : {}),
    })),
  };
}

export async function startDiscordStandIn(options: { port?: number; clientId?: string; clientSecret?: string } = {}): Promise<DiscordStandIn> {
  const channels = new Map<string, DiscordChannel>();
  const webhooks = new Map<string, { token: string; channel: DiscordChannel }>();
  const codes = new Map<string, { channelId: string; redirectUri: string; at: number; challenge: string | null }>();
  const script: DiscordSendStep[] = [];
  let picked: string | undefined;

  const stand: DiscordStandIn = {
    url: '',
    clientId: options.clientId ?? '1300000000000000001',
    clientSecret: options.clientSecret ?? 'stand-in-secret',
    messages: [],
    sends: 0,
    checks: 0,
    autoAllow: true,
    addChannel(name) {
      const channel = { guildId: '1290000000000000001', channelId: snowflake(), name };
      channels.set(channel.channelId, channel);
      picked ??= channel.channelId;
      return channel;
    },
    pick: (channelId) => void (picked = channelId),
    next: (...steps) => void script.push(...steps),
    deleteWebhooks: () => webhooks.clear(),
    webhookIds: () => [...webhooks.keys()],
    refuseDeletes: false,
    moveWebhooks(channelId) {
      const channel = channels.get(channelId);
      if (!channel) throw new Error('no such channel');
      for (const hook of webhooks.values()) hook.channel = channel;
    },
    messagesIn: (channelId, text) => stand.messages.filter((m) => m.channelId === channelId && (text === undefined || m.content === text)).length,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };

  const send = (res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) => {
    const body = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    res.writeHead(status, { 'content-type': typeof value === 'string' ? 'text/html; charset=utf-8' : 'application/json', 'content-length': body.length, ...headers });
    res.end(body);
  };
  const redirect = (res: ServerResponse, to: string) => {
    res.writeHead(302, { location: to, 'content-length': 0 });
    res.end();
  };
  const read = (req: IncomingMessage) =>
    new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  const back = (redirectUri: string, params: Record<string, string>) => {
    const to = new URL(redirectUri);
    for (const [name, value] of Object.entries(params)) to.searchParams.set(name, value);
    return to.toString();
  };
  // PKCE: a challenge sent to the page must be met by its verifier at the token exchange (S256 only).
  const grant = (channelId: string, redirectUri: string, challenge: string | null) => {
    const code = randomBytes(15).toString('base64url');
    codes.set(code, { channelId, redirectUri, at: Date.now(), challenge });
    return code;
  };
  const unknownWebhook = (res: ServerResponse) => send(res, 404, { message: 'Unknown Webhook', code: 10015 });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://stand.in');
      const raw = req.method === 'POST' || req.method === 'PATCH' ? await read(req) : Buffer.alloc(0);

      if (url.pathname === '/ledger') return send(res, 200, { messages: stand.messages, sends: stand.sends });
      if (url.pathname === '/control/next' && req.method === 'POST') {
        const step = url.searchParams.get('step') as DiscordSendStep | null;
        if (!step || !['ok', 'lost_reply', 'error_unsent', 'limited', 'refused', 'forbidden', 'expired', 'forum', 'edge'].includes(step)) return send(res, 400, { message: 'unknown step' });
        stand.next(step);
        return send(res, 200, { next: step });
      }
      if (url.pathname === '/control/delete-webhooks' && req.method === 'POST') {
        stand.deleteWebhooks();
        return send(res, 200, { deleted: true });
      }

      // The page where the person picks a channel (`webhook.incoming`).
      if (url.pathname === '/oauth2/authorize' && req.method === 'GET') {
        const redirectUri = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state') ?? '';
        if (url.searchParams.get('client_id') !== stand.clientId || !redirectUri || url.searchParams.get('scope') !== 'webhook.incoming') {
          return send(res, 400, '<p>Invalid OAuth2 request.</p>');
        }
        const challenge = url.searchParams.get('code_challenge');
        if (challenge && url.searchParams.get('code_challenge_method') !== 'S256') return send(res, 400, '<p>Invalid OAuth2 request.</p>');
        if (stand.autoAllow && picked) return redirect(res, back(redirectUri, { code: grant(picked, redirectUri, challenge), state }));
        const choices = [...channels.values()].map((c) => `<option value="${html(c.channelId)}"${c.channelId === picked ? ' selected' : ''}>#${html(c.name)}</option>`).join('');
        return send(
          res,
          200,
          `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stand-in Discord: authorize</title></head><body style="font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem">
<h1>Stand-in Discord</h1><p>Builtiz wants to create a webhook in a channel.</p>
<form method="post" action="/oauth2/authorize/answer">
<input type="hidden" name="redirect_uri" value="${html(redirectUri)}"><input type="hidden" name="state" value="${html(state)}"><input type="hidden" name="code_challenge" value="${html(challenge ?? '')}">
<label>Channel <select name="channel">${choices}</select></label>
<p><button name="answer" value="allow">Authorize</button> <button name="answer" value="cancel">Cancel</button></p>
</form></body></html>`,
        );
      }
      if (url.pathname === '/oauth2/authorize/answer' && req.method === 'POST') {
        const form = new URLSearchParams(raw.toString('utf8'));
        const redirectUri = form.get('redirect_uri') ?? '';
        const state = form.get('state') ?? '';
        if (form.get('answer') !== 'allow') return redirect(res, back(redirectUri, { error: 'access_denied', error_description: 'The resource owner or authorization server denied the request', state }));
        return redirect(res, back(redirectUri, { code: grant(form.get('channel') ?? picked ?? '', redirectUri, form.get('code_challenge') || null), state }));
      }
      if (url.pathname === '/api/v10/oauth2/token' && req.method === 'POST') {
        const form = new URLSearchParams(raw.toString('utf8'));
        const basic = (req.headers.authorization ?? '').replace(/^Basic /, '');
        const [id, secret] = Buffer.from(basic, 'base64').toString('utf8').split(':');
        if (id !== stand.clientId || secret !== stand.clientSecret) return send(res, 401, { error: 'invalid_client' });
        const code = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const verifier = form.get('code_verifier') ?? '';
        const met = !code?.challenge || createHash('sha256').update(verifier).digest('base64url') === code.challenge;
        if (form.get('grant_type') !== 'authorization_code' || !code || !met || code.redirectUri !== form.get('redirect_uri') || Date.now() - code.at > 10 * 60_000) {
          return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid "code" in request.' });
        }
        const channel = channels.get(code.channelId);
        if (!channel) return send(res, 400, { error: 'invalid_grant' });
        // "A new webhook is created each time."
        const webhookId = snowflake();
        const token = randomBytes(51).toString('base64url');
        webhooks.set(webhookId, { token, channel });
        return send(res, 200, {
          token_type: 'Bearer',
          access_token: randomBytes(24).toString('base64url'),
          scope: 'webhook.incoming',
          expires_in: 604800,
          refresh_token: randomBytes(24).toString('base64url'),
          webhook: {
            application_id: stand.clientId,
            name: 'Builtiz',
            url: `https://discord.com/api/webhooks/${webhookId}/${token}`,
            channel_id: channel.channelId,
            token,
            type: 1,
            avatar: null,
            guild_id: channel.guildId,
            id: webhookId,
          },
        });
      }

      const hookPath = /^\/api\/v10\/webhooks\/([0-9]+)\/([A-Za-z0-9_-]+)(\/messages\/([0-9]+))?$/.exec(url.pathname);
      if (hookPath) {
        const [, webhookId, token, , messageId] = hookPath;
        if (!messageId && req.method === 'POST') stand.sends += 1;
        const hook = webhooks.get(webhookId!);
        if (!hook || hook.token !== token) return unknownWebhook(res);
        if (!messageId && req.method === 'DELETE') {
          if (stand.refuseDeletes) return send(res, 403, { message: 'Missing Permissions', code: 50013 });
          webhooks.delete(webhookId!);
          return send(res, 204, '');
        }
        if (!messageId && req.method === 'GET') {
          stand.checks += 1;
          return send(res, 200, { id: webhookId, type: 1, guild_id: hook.channel.guildId, channel_id: hook.channel.channelId, name: 'Builtiz', avatar: null, application_id: stand.clientId });
        }
        if (messageId) {
          const at = stand.messages.findIndex((m) => m.id === messageId && m.webhookId === webhookId);
          if (at < 0) return send(res, 404, { message: 'Unknown Message', code: 10008 });
          if (req.method === 'GET') return send(res, 200, messageBody(stand.messages[at]!));
          if (req.method === 'DELETE') {
            stand.messages.splice(at, 1);
            return send(res, 204, '');
          }
        }
        if (!messageId && req.method === 'POST') {
          const step = script.shift() ?? 'ok';
          if (step === 'limited') return send(res, 429, { message: 'You are being rate limited.', retry_after: 600, global: false }, { 'retry-after': '600' });
          if (step === 'forbidden') return send(res, 403, { message: 'Missing Permissions', code: 50013 });
          if (step === 'expired') return send(res, 401, { message: 'Invalid Webhook Token', code: 50027 });
          if (step === 'edge') return send(res, 403, '<html><body>Access denied</body></html>');
          if (step === 'forum') return send(res, 400, { message: 'Webhooks posted to forum channels must have a thread_name or thread_id', code: 220001 });
          if (step === 'refused') return send(res, 400, { message: 'Message was blocked by AutoMod', code: 200000 });
          if (step === 'error_unsent') return send(res, 500, { message: '500: Internal Server Error', code: 0 });
          if (step === 'file_too_big') return send(res, 413, { message: 'Request entity too large', code: 40005 });
          if (step === 'file_invalid') return send(res, 400, { message: 'Invalid file uploaded', code: 50046 });
          let body: Record<string, unknown>;
          const files: DiscordFile[] = [];
          try {
            const type = req.headers['content-type'] ?? '';
            if (type.startsWith('multipart/form-data')) {
              // Files go as `files[n]` parts; every other value in `payload_json`, each file named in its `attachments` by `n`.
              const form = await new Response(new Uint8Array(raw), { headers: { 'content-type': type } }).formData();
              body = JSON.parse(String(form.get('payload_json') ?? '{}')) as Record<string, unknown>;
              const named = Array.isArray(body.attachments) ? (body.attachments as Array<Record<string, unknown>>) : [];
              for (const attachment of named) {
                const part = form.get(`files[${String(attachment.id)}]`);
                if (!part || typeof part === 'string') return send(res, 400, { message: 'Invalid Form Body', code: 50035 });
                if (typeof attachment.description === 'string' && attachment.description.length > 1024) return send(res, 400, { message: 'Invalid Form Body', code: 50035 });
                files.push({ id: snowflake(), filename: part.name, contentType: part.type, bytes: part.size, ...(typeof attachment.description === 'string' ? { description: attachment.description } : {}) });
              }
              if (files.length > 10) return send(res, 400, { message: 'Maximum number of attachments in a message reached (10)', code: 30015 });
              if (files.some((file) => file.bytes > 20 * 1024 * 1024)) return send(res, 413, { message: 'Request entity too large', code: 40005 });
            } else body = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
          } catch {
            return send(res, 400, { message: 'Cannot send an empty message', code: 50006 });
          }
          const content = typeof body.content === 'string' ? body.content : '';
          // Words, or a file: "at least one of content, embeds, components, file, or poll".
          if (content === '' && files.length === 0) return send(res, 400, { message: 'Cannot send an empty message', code: 50006 });
          if (content.length > 2000) {
            return send(res, 400, { message: 'Invalid Form Body', code: 50035, errors: { content: { _errors: [{ code: 'BASE_TYPE_MAX_LENGTH', message: 'Must be 2000 or fewer in length.' }] } } });
          }
          const message = { id: snowflake(), webhookId: webhookId!, channelId: hook.channel.channelId, content, body, files };
          stand.messages.push(message);
          if (step === 'lost_reply') return void req.socket.destroy();
          if (url.searchParams.get('wait') !== 'true') return send(res, 204, '');
          return send(res, 200, messageBody(message));
        }
      }
      return send(res, 404, { message: '404: Not Found', code: 0 });
    })().catch(() => res.destroy());
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  stand.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return stand;
}
