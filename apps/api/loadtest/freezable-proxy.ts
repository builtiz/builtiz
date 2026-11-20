/**
 * A TCP relay in front of Postgres that can stop passing bytes without closing
 * anything. That is what a hung database or a dead network path looks like from
 * the app: no error, no reply. Used by the tests and the `freeze` load test.
 */
import { connect, createServer, type Socket } from 'node:net';

export interface FreezableProxy {
  /** The database address to give the app: the target's, through this relay. */
  url: string;
  port: number;
  freeze(): void;
  unfreeze(): void;
  close(): Promise<void>;
}

export async function startFreezableProxy(targetUrl: string, listenPort = 0): Promise<FreezableProxy> {
  const target = new URL(targetUrl);
  const sockets = new Set<Socket>();
  let frozen = false;

  const server = createServer((client) => {
    const upstream = connect(Number(target.port || 5432), target.hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => undefined);
    }
    // Forwarded by hand, not with pipe(): a paused socket then really stops, in both directions.
    client.on('data', (chunk) => upstream.write(chunk));
    upstream.on('data', (chunk) => client.write(chunk));
    client.on('end', () => upstream.end());
    upstream.on('end', () => client.end());
    client.on('close', () => upstream.destroy());
    upstream.on('close', () => client.destroy());
    if (frozen) {
      client.pause();
      upstream.pause();
    }
  });
  await new Promise<void>((resolve) => server.listen(listenPort, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : listenPort;
  const url = new URL(targetUrl);
  url.hostname = '127.0.0.1';
  url.port = String(port);

  return {
    url: url.toString(),
    port,
    freeze() {
      frozen = true;
      for (const socket of sockets) socket.pause();
    },
    unfreeze() {
      frozen = false;
      for (const socket of sockets) socket.resume();
    },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
