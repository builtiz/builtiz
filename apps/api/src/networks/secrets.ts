import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Encrypts what Builtiz holds to post as a person (the pass a network gave),
 * with AES-256-GCM from Node's own crypto. Each value is stored as
 * `keyId.iv.ciphertext.tag` and is bound to the row it belongs to, so a value
 * copied onto another row does not decrypt.
 *
 * `TOKEN_KEYS` holds the keys, newest first: `id:base64,id:base64`. The first
 * encrypts; any of them decrypts, so a key can be replaced without a gap.
 * Make one with `pnpm --filter @builtiz/api run keygen`.
 */
export interface TokenKeys {
  encrypt(plain: string, boundTo: string): string;
  decrypt(stored: string, boundTo: string): string;
  /** Whether the key a stored value names is among these keys. Says nothing of whether the value then reads. */
  holds(stored: string): boolean;
  /** The ids of these keys, newest first. Never a key. */
  ids(): string[];
  /**
   * For each key, a mark only that key can make, from a key of its own (HKDF) so it never reveals the key. Kept beside
   * the stored sign-ins (key-records.ts) to tell, later, whether the key loaded under an id is still the same one.
   */
  checks(): Array<{ id: string; mark: string }>;
  /** For each key, the mark it would make under another name: tells a key on record under `name` that is held under a name of its own. */
  checksAs(name: string): Array<{ id: string; mark: string }>;
  /**
   * A mark that only these keys can make, the same each time for one value: an address that must stay the same across
   * a post's tries and that nobody can guess (the address Threads fetches a post's image from). Made with the newest
   * key, from a key of its own for each purpose (HKDF), so it never reveals or reuses the key that encrypts sign-ins.
   */
  sign(purpose: string, value: string): string;
  /** Whether a mark was made for this purpose and value by any key still held, compared in constant time. */
  verify(purpose: string, value: string, mark: string): boolean;
}

function markWith(key: Buffer, purpose: string, value: string): Buffer {
  const own = Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `builtiz mark: ${purpose}`, 32));
  return createHmac('sha256', own).update(value).digest();
}

/**
 * A stored value the keys in `TOKEN_KEYS` cannot read: its key is not among them, a key of the same id holds other
 * bytes, or the value was changed. It says nothing about the network: a sign-in that cannot be read has not ended.
 * Whoever catches it changes no row and reports it, since a wrong `TOKEN_KEYS` reads this way for every row at once.
 */
export class KeysCannotRead extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'KeysCannotRead';
  }
}

/**
 * Nothing may be stored with the newest key held here: no service started with it, another key is on record under
 * its name, or it is not the newest key of the API or of the worker (key-records.ts, keys-held.ts). A setting of
 * whoever is storing, never a stored sign-in that cannot be read: nothing was read wrongly, and nobody is marked.
 */
export class KeyNotInUse extends KeysCannotRead {
  constructor(id: string) {
    super(`Nothing is stored with the key "${id}": this database has no record of it as that key, or, for a command or script, it is not the newest key the API or the worker last started with. Nothing was stored and no social account was changed. Set the same TOKEN_KEYS on the API and the worker, and here, and restart them.`);
    this.name = 'KeyNotInUse';
  }
}

const KEY_ID = /^[a-z0-9_-]{1,32}$/i;

/** Reads `TOKEN_KEYS`. Undefined when it is not set (social accounts are then turned off); throws when it is set but wrong. */
export function readTokenKeys(value: string | undefined): TokenKeys | undefined {
  if (!value?.trim()) return undefined;
  const keys = new Map<string, Buffer>();
  for (const part of value.split(',')) {
    const [id, encoded, ...rest] = part.trim().split(':');
    const key = Buffer.from(encoded ?? '', 'base64');
    if (rest.length > 0 || !id || !KEY_ID.test(id) || key.length !== 32 || keys.has(id)) {
      // Never echo the value: it is a secret.
      throw new Error('TOKEN_KEYS is not in the form id:key,id:key with 32-byte base64 keys. Make a key with: pnpm --filter @builtiz/api run keygen');
    }
    keys.set(id, key);
  }
  const [firstId, firstKey] = [...keys.entries()][0]!;
  return {
    encrypt(plain, boundTo) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', firstKey, iv, { authTagLength: 16 });
      cipher.setAAD(Buffer.from(boundTo));
      const text = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return [firstId, iv.toString('base64url'), text.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
    },
    sign(purpose, value) {
      return markWith(firstKey, purpose, value).toString('base64url');
    },
    verify(purpose, value, mark) {
      const given = Buffer.from(mark, 'base64url');
      // Only a whole mark: base64url of 32 bytes is 43 characters, and nothing else reads as one.
      if (given.length !== 32 || given.toString('base64url') !== mark) return false;
      return [...keys.values()].some((key) => timingSafeEqual(markWith(key, purpose, value), given));
    },
    checks() {
      return [...keys.entries()].map(([id, key]) => ({ id, mark: markWith(key, 'key check', id).toString('base64url') }));
    },
    checksAs(name) {
      return [...keys.entries()].map(([id, key]) => ({ id, mark: markWith(key, 'key check', name).toString('base64url') }));
    },
    ids() {
      return [...keys.keys()];
    },
    holds(stored) {
      return keys.has(stored.split('.')[0] ?? '');
    },
    decrypt(stored, boundTo) {
      const [id, iv, text, tag, ...rest] = stored.split('.');
      const key = keys.get(id ?? '');
      if (!key || !iv || !text || !tag || rest.length > 0) throw new KeysCannotRead('A stored value could not be read: its key is not in TOKEN_KEYS.');
      const check = Buffer.from(tag, 'base64url');
      // A shortened check value is easier to forge: only the full 16 bytes are taken.
      if (check.length !== 16) throw new KeysCannotRead('A stored value could not be read: it was changed.');
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(boundTo));
        decipher.setAuthTag(check);
        return Buffer.concat([decipher.update(Buffer.from(text, 'base64url')), decipher.final()]).toString('utf8');
      } catch {
        // Node's own error names nothing useful and must not carry the value: one sentence for both causes.
        throw new KeysCannotRead('A stored value could not be read: the key of that id in TOKEN_KEYS is another key, or the value was changed.');
      }
    },
  };
}

/**
 * A new key in the form `TOKEN_KEYS` takes. Its name is the day and four characters of its own: a name stands for one
 * key (key-records.ts), so two keys made on one day must not share one.
 */
export function newTokenKey(now = new Date()): string {
  return `k${now.toISOString().slice(0, 10).replaceAll('-', '')}${randomBytes(2).toString('hex')}:${randomBytes(32).toString('base64')}`;
}
