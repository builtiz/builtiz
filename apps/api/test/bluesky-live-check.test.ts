import { afterEach, describe, expect, it, vi } from 'vitest';

const { connector, request, resolveTxt } = vi.hoisted(() => ({
  connector: {
    connect: vi.fn(),
    prepare: vi.fn(),
    newPostKey: vi.fn(),
    publish: vi.fn(),
    findPost: vi.fn(),
    refresh: vi.fn(),
    signOut: vi.fn(),
  },
  request: vi.fn(),
  resolveTxt: vi.fn(),
}));

vi.mock('@builtiz/connectors', () => ({
  connectors: () => ({ bluesky: connector }),
  renewalOf: (secrets: unknown) => ({ secrets }),
}));
vi.mock('../src/networks/guarded-http.js', () => ({
  guardedHttp: () => ({ request }),
  resolveTxt,
}));

const account = { handle: 'test.bsky.test', networkAccountId: 'did:plc:test', serverUrl: 'http://127.0.0.1:4010' };
const recordUri = 'at://did:plc:test/app.bsky.feed.post/test-key';
const creationCid = 'bafycreation';
const secrets = { accessJwt: 'test-access', refreshJwt: 'test-refresh' };
const reply = (status: number, body: unknown) => ({ status, body: Buffer.from(JSON.stringify(body)), headers: {} });
const name = (url: string) => new URL(url).pathname.split('/').pop();
const callsOf = (rpc: string) => request.mock.calls.map(([call]) => call).filter((call) => name(call.url) === `com.atproto.repo.${rpc}`);

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

const originalArgv = process.argv;
const originalExitCode = process.exitCode;

interface Scenario {
  devUrl?: string;
  production?: boolean;
  sessionUrl?: string;
  first?: 'unknown' | 'rejected' | 'missing CID';
  read?: 'unknown read' | 'wrong URI' | 'wrong text' | 'wrong CID' | 'changed before cleanup';
  repeat?: 'lost reply' | 'unrecognized error' | 'unexpected success';
  interrupt?: 'first send' | 'duplicate probe';
}

async function run(args: string[], scenario: Scenario = {}) {
  vi.stubEnv('BLUESKY_HANDLE', args.length ? account.handle : undefined);
  vi.stubEnv('BLUESKY_APP_PASSWORD', args.length ? 'test-app-password' : undefined);
  vi.stubEnv('BLUESKY_DEV_URL', scenario.devUrl);
  vi.stubEnv('NODE_ENV', scenario.production ? 'production' : 'test');
  process.argv = ['node', 'live-check', ...args];
  vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Exit(Number(code ?? 0)); });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  connector.connect.mockImplementation(async (_input, { http }) => {
    if (scenario.sessionUrl) {
      await http.request({ url: scenario.sessionUrl, method: 'POST', json: { password: 'test-app-password' } });
    }
    return { account, secrets };
  });
  connector.prepare.mockImplementation(async (_ctx, { text }) => ({ prepared: { record: { text } } }));
  connector.newPostKey.mockReturnValueOnce('test-key').mockReturnValue('unused-key');
  connector.publish.mockImplementation(async ({ http }) => {
    try {
      const response = await http.request({ url: `${account.serverUrl}/xrpc/com.atproto.repo.createRecord`, method: 'POST' });
      if (response.status === 200) return { kind: 'posted', externalId: recordUri, url: 'https://stand-in.test/test-key' };
      return { kind: response.status >= 500 ? 'unknown' : 'rejected', detail: 'test response' };
    } catch {
      return { kind: 'unknown', detail: 'test transport failure' };
    }
  });
  connector.findPost.mockResolvedValue('absent');
  connector.refresh.mockResolvedValue(secrets);
  connector.signOut.mockResolvedValue(undefined);
  request.mockImplementation(async ({ url }) => {
    switch (name(url)) {
      case 'com.atproto.repo.createRecord':
        if (callsOf('createRecord').length === 1) {
          if (scenario.interrupt === 'first send') process.emit('SIGINT');
          if (scenario.first === 'unknown') throw new Error('lost create reply');
          if (scenario.first === 'rejected') return reply(400, { error: 'InvalidRequest' });
          return reply(200, { uri: recordUri, cid: scenario.first === 'missing CID' ? undefined : creationCid });
        }
        if (scenario.interrupt === 'duplicate probe') {
          process.emit('SIGINT');
          await Promise.resolve();
          expect(callsOf('deleteRecord')).toHaveLength(0);
        }
        if (scenario.repeat === 'lost reply') throw new Error('lost duplicate reply');
        if (scenario.repeat === 'unrecognized error') return reply(502, { error: 'UpstreamFailure' });
        if (scenario.repeat === 'unexpected success') return reply(200, { uri: recordUri, cid: 'bafyother' });
        return reply(500, { error: 'InternalServerError' });
      case 'com.atproto.repo.getRecord':
        if (scenario.read === 'unknown read') throw new Error('timeout');
        return reply(200, {
          uri: scenario.read === 'wrong URI' ? 'at://did:plc:other/app.bsky.feed.post/test-key' : recordUri,
          cid: scenario.read === 'wrong CID' || (scenario.read === 'changed before cleanup' && callsOf('getRecord').length === 2)
            ? 'bafyother' : creationCid,
          value: scenario.read === 'wrong text' ? { text: 'unrelated post' } : connector.prepare.mock.calls[0]?.[1],
        });
      case 'com.atproto.repo.deleteRecord':
        return reply(200, {});
      default:
        throw new Error('unexpected test request');
    }
  });
  const listeners = process.listeners('SIGINT');
  let code: number;
  try {
    await import('../src/live-check.js');
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
    code = error.code;
  } finally {
    for (const listener of process.listeners('SIGINT')) {
      if (!listeners.includes(listener)) process.off('SIGINT', listener);
    }
  }
  return { code, log: log.mock.calls.flat().join('\n') };
}

afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.resetModules();
});

describe('Bluesky live check with a stubbed connector', () => {
  it('prints instructions without credentials or requests unless --post is supplied', async () => {
    const result = await run([]);
    expect(result.code).toBe(0);
    expect(result.log).toContain('--post');
    expect(connector.connect).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['', 'https://remote.test', 'http://127.0.0.1:4010/path', 'http://127.0.0.1:4010?x=y', 'http://127.1:4010'])(
    'refuses test server %s before connecting', async (devUrl) => {
      expect((await run(['--post'], { devUrl })).code).toBe(2);
      expect(connector.connect).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('refuses a stand-in in production before connecting', async () => {
    expect((await run(['--post'], { devUrl: account.serverUrl, production: true })).code).toBe(2);
    expect(connector.connect).not.toHaveBeenCalled();
  });

  it.each(['https://remote.test', 'http://127.0.0.1:4020'])('keeps credentials away from a PDS at %s during stand-in mode', async (origin) => {
    const sessionUrl = `${origin}/xrpc/com.atproto.server.createSession`;
    expect((await run(['--post'], { devUrl: account.serverUrl, sessionUrl })).code).toBe(1);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(['unknown', 'rejected', 'missing CID'] as const)('leaves a first send reported as %s alone', async (first) => {
    expect((await run(['--post'], { first })).code).toBe(1);
    expect(connector.publish).toHaveBeenCalledTimes(1);
    expect(callsOf('deleteRecord')).toHaveLength(0);
  });

  it.each(['unknown read', 'wrong URI', 'wrong text', 'wrong CID'] as const)('leaves a first send with %s alone', async (read) => {
    expect((await run(['--post'], { read })).code).toBe(1);
    expect(connector.publish).toHaveBeenCalledTimes(1);
    expect(callsOf('deleteRecord')).toHaveLength(0);
  });

  it('probes the duplicate and conditionally deletes the confirmed revision', async () => {
    const result = await run(['--post'], { devUrl: account.serverUrl });
    expect(result.code).toBe(0);
    expect(connector.publish.mock.calls.map(([, , key]) => key)).toEqual(['test-key', 'test-key']);
    expect(callsOf('deleteRecord')).toMatchObject([{
      method: 'POST',
      headers: { authorization: 'Bearer test-access' },
      json: { repo: account.networkAccountId, collection: 'app.bsky.feed.post', rkey: 'test-key', swapRecord: creationCid },
    }]);
    expect(callsOf('getRecord').every((call) => !call.headers)).toBe(true);
  });

  it.each(['lost reply', 'unrecognized error', 'unexpected success'] as const)('leaves the post alone after %s during the duplicate probe', async (repeat) => {
    const result = await run(['--post'], { repeat });
    expect(result.code).toBe(1);
    expect(result.log).not.toContain('Every step passed.');
    expect(callsOf('deleteRecord')).toHaveLength(0);
    expect(connector.refresh).not.toHaveBeenCalled();
  });

  it('leaves a revised record alone even if its text is unchanged', async () => {
    expect((await run(['--post'], { read: 'changed before cleanup' })).code).toBe(1);
    expect(connector.publish).toHaveBeenCalledTimes(2);
    expect(callsOf('deleteRecord')).toHaveLength(0);
  });

  it('waits for an interrupted duplicate probe before removing the confirmed revision', async () => {
    expect((await run(['--post'], { interrupt: 'duplicate probe' })).code).toBe(130);
    expect(connector.publish).toHaveBeenCalledTimes(2);
    expect(callsOf('deleteRecord')).toHaveLength(1);
  });

  it('stops on SIGINT during an uncertain first send without retrying or deleting', async () => {
    expect((await run(['--post'], { first: 'unknown', interrupt: 'first send' })).code).toBe(130);
    expect(connector.publish).toHaveBeenCalledTimes(1);
    expect(callsOf('deleteRecord')).toHaveLength(0);
  });
});
