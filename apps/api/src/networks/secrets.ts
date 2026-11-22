import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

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
    decrypt(stored, boundTo) {
      const [id, iv, text, tag, ...rest] = stored.split('.');
      const key = keys.get(id ?? '');
      if (!key || !iv || !text || !tag || rest.length > 0) throw new Error('A stored sign-in could not be read: its key is not in TOKEN_KEYS.');
      const check = Buffer.from(tag, 'base64url');
      // A shortened check value is easier to forge: only the full 16 bytes are taken.
      if (check.length !== 16) throw new Error('A stored sign-in could not be read: it was changed.');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(boundTo));
      decipher.setAuthTag(check);
      return Buffer.concat([decipher.update(Buffer.from(text, 'base64url')), decipher.final()]).toString('utf8');
    },
  };
}

/** A new key in the form `TOKEN_KEYS` takes. */
export function newTokenKey(now = new Date()): string {
  return `k${now.toISOString().slice(0, 10).replaceAll('-', '')}:${randomBytes(32).toString('base64')}`;
}
