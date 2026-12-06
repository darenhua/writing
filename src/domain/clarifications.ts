import { and, desc, eq, sql } from 'drizzle-orm';
import { ready, type Executor } from './db/client';
import { clarifications } from './db/schema';
import { FIELDS } from '../shared/vocabulary';

export { FIELDS };
export type Field = (typeof FIELDS)[number];
export type Clarification = typeof clarifications.$inferSelect;
export type ClarificationStatus = Clarification['status'];

export const isField = (v: unknown): v is Field => typeof v === 'string' && (FIELDS as readonly string[]).includes(v);

// Every read takes the user id and filters on it, so one user never sees
// another user's rows.

export async function listClarifications(userId: number): Promise<Clarification[]> {
  const db = await ready();
  return db.select().from(clarifications).where(eq(clarifications.user_id, userId)).orderBy(desc(clarifications.id));
}

export async function findClarification(userId: number, id: number): Promise<Clarification | null> {
  const db = await ready();
  return (await db.select().from(clarifications).where(and(eq(clarifications.id, id), eq(clarifications.user_id, userId))))[0] ?? null;
}

export async function createClarification(userId: number, title: string, tx?: Executor): Promise<Clarification> {
  const db = tx ?? (await ready());
  const [row] = await db.insert(clarifications).values({ user_id: userId, title }).returning();
  return row;
}

export type ClarificationPatch = Partial<Record<Field, string | null>> & {
  status?: ClarificationStatus;
  report?: string | null;
  title?: string;
};

export async function updateClarification(userId: number, id: number, patch: ClarificationPatch, tx?: Executor): Promise<void> {
  const allowed = [...FIELDS, 'status', 'report', 'title'] as const;
  const set = Object.fromEntries(Object.entries(patch).filter(([k]) => (allowed as readonly string[]).includes(k)));
  if (!Object.keys(set).length) return;
  const db = tx ?? (await ready());
  await db
    .update(clarifications)
    .set({ ...set, updated_at: sql`now()` })
    .where(and(eq(clarifications.id, id), eq(clarifications.user_id, userId)));
}
