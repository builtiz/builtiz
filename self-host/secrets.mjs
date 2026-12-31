// Makes the keys a self-hosted copy runs on, once, and hands each service only its own (compose.self-host.yml).
// It runs before everything else, as root, with no network, each time the copy is started. The keys are made on the
// first start and kept in a Docker volume. They are never printed.
import { randomBytes } from 'node:crypto';
import { chownSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MASTER = 'all.json';
/** Who each service runs as: `postgres` in Postgres's image, `node` in the API's, and the web app's own (Dockerfile.web). */
const POSTGRES = 999;
const NODE = 1000;
const WEB = 1001;

const hex = () => randomBytes(32).toString('hex');

/** Written whole or not at all: a start that is cut short never leaves half a key. */
function put(dir, name, text, owner) {
  const temporary = join(dir, `.${name}.new`);
  const file = openSync(temporary, 'w', 0o400);
  try {
    writeFileSync(file, text);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  chownSync(temporary, owner, statSync(temporary).gid);
  renameSync(temporary, join(dir, name));
}

/**
 * `dir` holds the keys, `database` is Postgres's folder (only looked at), `newTokenKey` is the API's own key maker.
 * Answers whether the keys are new.
 */
export function prepare({ dir, database, newTokenKey, owners = { root: 0, postgres: POSTGRES, node: NODE, web: WEB } }) {
  const master = join(dir, MASTER);
  const isNew = !existsSync(master);
  if (isNew) {
    // New keys cannot open an old database, and would make every connected account unreadable.
    if (existsSync(join(database, 'PG_VERSION'))) {
      throw new Error('This copy has a database but its keys are gone, so nothing was started and nothing was changed. Do not remove its volumes. See "If only the keys are gone" in docs/self-host.md.');
    }
    const keys = { databasePassword: hex(), proxySecret: hex(), signInSecret: hex(), tokenKeys: newTokenKey() };
    put(dir, MASTER, JSON.stringify(keys), owners.root);
  }
  const keys = JSON.parse(readFileSync(master, 'utf8'));
  for (const name of ['databasePassword', 'proxySecret', 'signInSecret', 'tokenKeys']) {
    if (typeof keys[name] !== 'string' || keys[name].length < 32) throw new Error('The stored keys cannot be read, so nothing was started. See "Restore" in docs/self-host.md.');
  }
  put(dir, 'postgres-password', keys.databasePassword, owners.postgres);
  put(dir, 'api.json', JSON.stringify({
    DATABASE_URL: `postgresql://postgres:${keys.databasePassword}@postgres:5432/builtiz`,
    PROXY_SECRETS: keys.proxySecret,
  }), owners.node);
  // The two that must be backed up with the database, in the form .env takes them.
  put(dir, 'keys.env', `BETTER_AUTH_SECRET=${keys.signInSecret}\nTOKEN_KEYS=${keys.tokenKeys}\n`, owners.node);
  put(dir, 'web.env', `PROXY_SECRET=${keys.proxySecret}\n`, owners.web);
  return isNew;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { newTokenKey } = await import('/app/apps/api/dist/networks/secrets.js');
    const isNew = prepare({ dir: '/secrets', database: '/database', newTokenKey });
    console.log(isNew ? '[secrets] made this copy\'s keys' : '[secrets] using the keys already made');
  } catch (error) {
    console.error(`[secrets] ${error.message}`);
    process.exit(1);
  }
}
