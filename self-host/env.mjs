// Loaded before every Node program in the API and worker containers (NODE_OPTIONS in compose.self-host.yml), the
// maintenance commands included. It fills in the keys secrets.mjs made, so none of them sits in the containers'
// settings, where `docker inspect` would show it.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const from = process.env.BUILTIZ_SECRETS ?? '/secrets';
const read = (name) => readFileSync(`${from}/${name}`, 'utf8');

/** The database and the web app's secret belong to this copy: a value left in .env never wins. */
Object.assign(process.env, JSON.parse(read('api.json')));
delete process.env.DIRECT_DATABASE_URL;
delete process.env.DATABASE_CA_FILE;

/** These two come from .env when it has them (a restore, or a new key): the ones made here fill a missing or empty value. */
for (const [name, value] of Object.entries(parseEnv(read('keys.env')))) {
  if (!process.env[name]?.trim()) process.env[name] = value;
}
