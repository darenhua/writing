import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from '../domain';

// Dashboard sessions: a cookie holding the user id plus an HMAC, so a browser
// can't change the id in the cookie to read someone else's dashboard. The
// secret comes from SESSION_SECRET, or a random one kept in data/.

function loadSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = join(dataDir, 'session-secret');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}
const secret = loadSecret();

export const SESSION_COOKIE = 'writing_session';

const sign = (value: string) => createHmac('sha256', secret).update(value).digest('base64url');

export function sessionValue(userId: number): string {
  return `${userId}.${sign(String(userId))}`;
}

/** Returns the user id in a valid cookie value, or null. */
export function readSession(value: string | undefined): number | null {
  const [id, mac] = value?.split('.') ?? [];
  if (!id || !mac || !/^\d+$/.test(id)) return null;
  const expected = Buffer.from(sign(id));
  const given = Buffer.from(mac);
  return given.length === expected.length && timingSafeEqual(given, expected) ? Number(id) : null;
}
