import { eq, sql } from 'drizzle-orm';
import { ready } from './db/client';
import { users } from './db/schema';

// V1 identity: no passwords. A username is the whole account, created on first use.

export type User = typeof users.$inferSelect;

export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{2,32}$/;
export const USERNAME_RULE = 'Usernames are 2 to 32 characters: letters, digits, "_" or "-".';

export async function getUserById(id: number): Promise<User | null> {
  const db = await ready();
  return (await db.select().from(users).where(eq(users.id, id)))[0] ?? null;
}

/** Returns the user with this username (any case), creating it on first use. */
export async function getOrCreateUser(username: string): Promise<User> {
  const db = await ready();
  const find = async () => (await db.select().from(users).where(sql`lower(${users.username}) = lower(${username})`))[0];
  // Checking first keeps ids from skipping; ON CONFLICT covers two first requests racing.
  let user = await find();
  if (!user) {
    await db.insert(users).values({ username }).onConflictDoNothing();
    user = await find();
  }
  return user!;
}
