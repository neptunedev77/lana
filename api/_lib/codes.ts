/** PIN hashing with scrypt (spec §11.2). Plain PINs are never logged or stored; validation is in shared/names.ts. */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEYLEN = 32;
const MAXMEM = 64 * 1024 * 1024; // N·r·128 = 32 MiB, so the default limit is too tight

function derive(code: string, salt: Buffer): Promise<Buffer> {
  return new Promise((res, rej) =>
    scrypt(code, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM }, (err, key) => (err ? rej(err) : res(key))),
  );
}

export async function hashCode(code: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16);
  const key = await derive(code, salt);
  return { hash: key.toString('base64'), salt: salt.toString('base64') };
}

export async function verifyCode(code: string, hash: string, salt: string): Promise<boolean> {
  const key = await derive(code, Buffer.from(salt, 'base64'));
  const want = Buffer.from(hash, 'base64');
  return want.length === key.length && timingSafeEqual(key, want);
}
