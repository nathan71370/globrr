// The members' AI keys are kept encrypted (AES-256-GCM): the database alone does not give them away.
//
// The encryption key comes from SECRET_KEY (any string, stretched with scrypt) or, without it, from a random
// file made once in the data directory (`ai-secret.key`, 32 bytes, readable by its owner only). Whoever holds
// both the database and that secret can read the keys: this protects a copied or leaked database, a backup
// kept elsewhere, not a compromised server.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';

/** What a sealed key is for: a key sealed for one use does not open as the other. */
export type KeyUse = 'ai' | 'immich';

/** Seals a member's key for one account (the account id is bound to the ciphertext: a row moved to another account does not open). */
export type KeyBox = {
  seal(plain: string, userId: number, use?: KeyUse): Uint8Array;
  /** The key, or null when it cannot be read (another secret, a damaged or tampered value). Never throws. */
  open(sealed: Uint8Array, userId: number, use?: KeyUse): string | null;
};

export const SECRET_FILE = 'ai-secret.key';
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Fixed salt: the secret is the only input; it only has to turn any string into 32 well-spread bytes. */
const SALT = 'globrr-ai-keys-v1';

const aad = (userId: number, use: KeyUse) => Buffer.from(`globrr-${use}-key:${userId}`);

/** A box on a 32-byte key. */
export function keyBoxOf(key: Uint8Array): KeyBox {
  if (key.length !== 32) throw new Error('the AI key encryption key must be 32 bytes');
  const k = Buffer.from(key);
  return {
    seal(plain, userId, use = 'ai') {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', k, iv);
      cipher.setAAD(aad(userId, use));
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
    },
    open(sealed, userId, use = 'ai') {
      try {
        const b = Buffer.from(sealed);
        if (b.length < 1 + IV_BYTES + TAG_BYTES + 1 || b[0] !== VERSION) return null;
        const iv = b.subarray(1, 1 + IV_BYTES);
        const tag = b.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
        const decipher = createDecipheriv('aes-256-gcm', k, iv);
        decipher.setAAD(aad(userId, use));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(b.subarray(1 + IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}

/** A box whose key is derived from a secret string (SECRET_KEY). */
export const keyBoxFromSecret = (secret: string): KeyBox => keyBoxOf(scryptSync(secret, SALT, 32));

/**
 * The server's box: from SECRET_KEY when set, else from `ai-secret.key` in the data directory, created the first
 * time (mode 0600). A file of the wrong size is refused rather than replaced: replacing it would make every stored
 * key unreadable without a word.
 */
export function serverKeyBox(o: { secret?: string; dataDir: string }): KeyBox {
  if (o.secret) return keyBoxFromSecret(o.secret);
  const path = join(o.dataDir, SECRET_FILE);
  if (!existsSync(path)) {
    mkdirSync(o.dataDir, { recursive: true });
    try {
      // `wx`: never overwrite a file another process made in between.
      const fd = openSync(path, 'wx', 0o600);
      try { writeSync(fd, randomBytes(32)); } finally { closeSync(fd); }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error(`${path} must hold exactly 32 bytes`);
  return keyBoxOf(key);
}
