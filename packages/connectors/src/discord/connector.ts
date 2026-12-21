import { randomUUID } from 'node:crypto';
import {
  ConnectRefused,
  HttpFailure,
  RenewalDeferred,
  SignInEnded,
  type CallContext,
  type Connection,
  type Connector,
  type HttpAnswer,
} from '../contract.js';
import { overLimit, RULES } from '../rules.js';
import { executeWebhook, imagesBody, json, readWebhookSecrets, said, scrub, SNOWFLAKE, WEBHOOK_TOKEN, webhookAddress, type WebhookImage, type WebhookSecrets } from './webhook.js';

/**
 * Discord, posting to one text or announcement channel of a server through a webhook that Discord's own page makes
 * for Builtiz (OAuth2 `webhook.incoming`; decided 8 Dec 2026, Register). Read 8 Dec 2026 from Discord's developer
 * documentation (discord/discord-api-docs at 73332395): `topics/oauth2.mdx` "Webhooks", `resources/webhook.mdx`.
 *
 * - The person picks the server and the channel on Discord's page; the code's exchange hands back a new webhook
 *   ("A new webhook is created each time"). Builtiz keeps its id and token and nothing else: the access token that
 *   comes with it is not needed and is not kept.
 * - The answer names no server or channel, only their ids, so the person names the channel once in Builtiz.
 * - A webhook never ends with time. "Renewing" checks that it still exists (Get Webhook with Token).
 * - Disconnect deletes the webhook in the server, so nothing of Builtiz's stays there.
 * - A webhook token cannot read the channel, so a lost reply is the person's to settle (`check: 'none'`).
 */
export interface DiscordConfig {
  /** Builtiz's Discord application: its id and secret. Without them Discord is not offered. */
  clientId: string;
  clientSecret: string;
  /** Where Discord's authorization page lives. */
  authUrl: string;
  /** Where Discord's API lives (the token exchange and the webhooks). */
  apiUrl: string;
}

export const DISCORD_DEFAULTS: Omit<DiscordConfig, 'clientId' | 'clientSecret'> = {
  authUrl: 'https://discord.com',
  apiUrl: 'https://discord.com',
};

/** The one scope Builtiz asks for: a webhook in the channel the person picks. Nothing about the person or their servers. */
export const DISCORD_SCOPES = ['webhook.incoming'] as const;

const CALL_TIMEOUT_MS = 10_000;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

function secretsOf(ctx: Pick<CallContext, 'secrets'>): WebhookSecrets {
  const hook = readWebhookSecrets(ctx.secrets);
  if (!hook) throw new Error('The stored Discord webhook is not complete.');
  return hook;
}

export function discordConnector(config: DiscordConfig): Connector {
  const api = config.apiUrl.replace(/\/$/, '');

  return {
    network: 'discord',
    rules: RULES.discord,
    // Discord takes no key of ours: this one only ties a post's tries together on our side.
    newPostKey: () => randomUUID(),

    // PKCE: Discord takes an S256 `code_verifier` at the token exchange ("as long as the request includes an S256 PKCE
    // code_verifier", topics/oauth2, read 8 Dec 2026); the page's `code_challenge` is not documented there, so the live
    // check confirms Discord takes it. The client secret is still sent: PKCE is added, not swapped for it.
    signInAddress({ state, returnTo, codeChallenge }) {
      const url = new URL('/oauth2/authorize', config.authUrl);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('scope', DISCORD_SCOPES.join(' '));
      url.searchParams.set('state', state);
      url.searchParams.set('redirect_uri', returnTo);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },

    async finishConnect({ code, returnTo, codeVerifier }, ctx): Promise<Connection> {
      let token: HttpAnswer;
      try {
        token = await ctx.http.request({
          method: 'POST',
          url: `${api}/api/v10/oauth2/token`,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            accept: 'application/json',
            authorization: `Basic ${Buffer.from(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`).toString('base64')}`,
          },
          bytes: Buffer.from(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: returnTo, code_verifier: codeVerifier }).toString()),
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        throw new ConnectRefused('network_unreachable', reason(error));
      }
      const values = json(token);
      // A code is good once and for a few minutes: `invalid_grant` means the person starts again. A refused app
      // (its secret, or a return address not on its list) is Builtiz's fault, never the person's slowness.
      if (token.status === 400 && values.error === 'invalid_grant') throw new ConnectRefused('took_too_long', `token ${said(token)} ${String(values.error)}`);
      if (token.status !== 200) throw new ConnectRefused('network_unreachable', `token ${said(token)} ${String(values.error ?? '')}`.trim());
      const webhook = values.webhook as Record<string, unknown> | undefined;
      const id = webhook?.id;
      const hookToken = webhook?.token;
      const guildId = webhook?.guild_id;
      const channelId = webhook?.channel_id;
      if (typeof id !== 'string' || !SNOWFLAKE.test(id) || typeof hookToken !== 'string' || !WEBHOOK_TOKEN.test(hookToken)) {
        throw new ConnectRefused('posting_not_allowed', 'the token answer held no webhook');
      }
      if (typeof guildId !== 'string' || !SNOWFLAKE.test(guildId) || typeof channelId !== 'string' || !SNOWFLAKE.test(channelId)) {
        // Discord made a webhook Builtiz will not use: it is deleted, so none is left behind.
        await ctx.http.request({ method: 'DELETE', url: webhookAddress(api, { webhookId: id, webhookToken: hookToken }), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 }).catch(() => undefined);
        throw new ConnectRefused('posting_not_allowed', 'the webhook named no server channel');
      }
      const secrets: WebhookSecrets = { webhookId: id, webhookToken: hookToken, guildId, channelId };
      return {
        // The channel is the account: connecting the same channel again is a reconnect of the same row, whatever new
        // webhook Discord made. Discord names neither the server nor the channel here: the person names it in Builtiz.
        account: { networkAccountId: channelId, handle: '', name: '', serverUrl: '', avatarUrl: null },
        secrets: { ...secrets },
        discordGuildId: guildId,
        signInEndsAt: null,
        verifiedCapabilities: ['publish'],
      };
    },

    needsRefresh: () => false,

    // A webhook does not end with time. Checked now and then, and once after a refused send: gone means reconnect.
    async refresh(_account, secrets, ctx) {
      const hook = readWebhookSecrets(secrets);
      if (!hook) throw new SignInEnded('needs_reconnecting', 'the stored webhook is not complete');
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({ method: 'GET', url: webhookAddress(api, hook), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      } catch (error) {
        throw new RenewalDeferred(scrub(reason(error), hook.webhookToken));
      }
      if (answer.status === 200) {
        const channel = json(answer).channel_id;
        // The webhook was moved to another channel in the server's settings: Builtiz would post where the person did not choose.
        if (typeof channel === 'string' && channel !== hook.channelId) throw new SignInEnded('needs_reconnecting', 'the webhook now posts to another channel', true);
        return secrets;
      }
      // Gone for good only when Discord itself says so: 10015 Unknown Webhook, or 50027 Invalid Webhook Token. A 404 or
      // 401 without its code came from in front of Discord (an edge page), and the webhook is checked again later.
      const code = json(answer).code;
      if ((answer.status === 404 || answer.status === 401) && (code === 10015 || code === 50027)) throw new SignInEnded('needs_reconnecting', `webhook ${said(answer)}`);
      throw new RenewalDeferred(`webhook ${said(answer)}`);
    },

    /**
     * Asks Discord to delete Builtiz's webhook in the server, so nothing of Builtiz's can post there any more. 204 is
     * done; 404 with Discord's 10015 (Unknown Webhook) was gone already. A limit (429), a server error or no answer is
     * tried once more, after the wait Discord names (at most 5 seconds). Anything else, or a second failure, throws:
     * the callers count it as not ended (the delete-account report) and carry on, since Disconnect deletes Builtiz's
     * copy whatever Discord answers, and the person can delete the webhook in the server's settings too.
     */
    async signOut(_account, secrets, ctx) {
      const hook = readWebhookSecrets(secrets);
      if (!hook) return;
      const ask = () => ctx.http.request({ method: 'DELETE', url: webhookAddress(api, hook), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      for (let tries = 1; ; tries += 1) {
        let answer: HttpAnswer;
        try {
          answer = await ask();
        } catch (error) {
          if (tries < 2) continue;
          throw new Error(`the webhook was not deleted: ${scrub(reason(error), hook.webhookToken)}`);
        }
        if (answer.status === 204 || answer.status === 200 || (answer.status === 404 && json(answer).code === 10015)) return;
        if (tries < 2 && (answer.status === 429 || answer.status >= 500)) {
          const after = Number(json(answer).retry_after ?? answer.headers['retry-after']);
          await new Promise((resolve) => setTimeout(resolve, Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 5_000) : 1_000));
          continue;
        }
        throw new Error(`the webhook was not deleted: ${said(answer)}`);
      }
    },

    async prepare(ctx, content) {
      // A stored webhook that cannot be read is never sent: the channel is connected again, and nothing was posted.
      if (!readWebhookSecrets(ctx.secrets)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: 'the stored webhook is not complete' };
      if (overLimit('discord', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length Discord takes' };
      // The files go inside the send, after the arm: nothing is uploaded here. Each comes as its bytes, made to fit.
      const images: WebhookImage[] = [];
      for (const [at, image] of (content.media ?? []).entries()) {
        if (!image.bytes) return { kind: 'not_sent', detail: `image ${at + 1} came without its bytes` };
        images.push({ bytes: image.bytes, contentType: image.contentType, description: image.description });
      }
      // The one body the send carries, built now, before the arm: the images themselves are not kept beside it.
      return { prepared: { text: content.text, ...(images.length > 0 ? { form: await imagesBody(content.text, images) } : {}) } };
    },

    async publish(ctx, prepared, _postKey, signal) {
      return executeWebhook(ctx.http, api, secretsOf(ctx), String(prepared.text), ctx.now, signal, prepared.form as Awaited<ReturnType<typeof imagesBody>> | undefined);
    },

    async deletePost(ctx, messageId) {
      const hook = secretsOf(ctx);
      if (!SNOWFLAKE.test(messageId)) throw new Error('not a Discord message id');
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({ method: 'DELETE', url: `${webhookAddress(api, hook)}/messages/${messageId}`, timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      } catch (error) {
        throw new Error(scrub(reason(error), hook.webhookToken));
      }
      // Gone already only when Discord says the message is unknown (10008), never on a 404 from in front of it.
      if (answer.status !== 204 && answer.status !== 200 && !(answer.status === 404 && json(answer).code === 10008)) throw new Error(`delete ${said(answer)}`);
    },

    // A webhook token can read only a message whose id it was given, never the channel: a lost reply cannot be checked.
    async findPost() {
      return 'cannot_check';
    },
  };
}

