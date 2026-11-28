import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const editorialUsername = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,39}$/);
export const editorialPassword = z.string().min(16).max(128);

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashEditorialPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${(await derive(password, salt)).toString("hex")}`;
}

export async function verifyEditorialPassword(password: string, hash: string | undefined) {
  const parts = /^scrypt:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(hash ?? "");
  const salt = parts ? Buffer.from(parts[1], "hex") : Buffer.alloc(16);
  const expected = parts ? Buffer.from(parts[2], "hex") : Buffer.alloc(32);
  const matched = timingSafeEqual(await derive(password, salt), expected);
  return Boolean(parts) && matched;
}
