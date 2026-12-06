// Playbooks: the one shared base and one per user that inherits from it, each a
// chain of immutable versions with exactly one active. Owns creating them,
// reading a user's effective content, adding versions (compare-and-swap on
// activate) and rollback. Only status ever changes on a version row, and no
// function here writes the base except to create it when it is missing.

import { and, desc, eq, inArray, isNull, max } from 'drizzle-orm';
import { inTransaction, ready, type Executor, type Tx } from './db/client';
import { evalRuns, playbooks, playbookVersions } from './db/schema';
import { BASE_PLAYBOOK } from '../playbook/base';
import { mergeContent } from '../playbook/merge';
import type { EffectivePlaybook, PlaybookContent, VersionStatus } from '../shared/learning';
import type { PlaybookView } from '../shared/learning-api';

/** The user's active version moved since the caller read it (compare-and-swap failed). */
export class PlaybookConflictError extends Error {
  constructor(
    readonly expectedActiveId: number,
    readonly actualActiveId: number | null,
  ) {
    super(`Playbook conflict: expected active version ${expectedActiveId}, found ${actualActiveId ?? 'none'}.`);
    this.name = 'PlaybookConflictError';
  }
}

/** A version id that doesn't exist or isn't this user's. */
export class PlaybookNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookNotFoundError';
  }
}

export type PlaybookVersionRow = {
  id: number;
  playbook_id: number;
  version: number;
  status: VersionStatus;
  content: PlaybookContent;
  created_by: string;
  created_at: string;
  parent_version_id: number | null;
  merged_in_batch_id: number | null;
};

async function activeVersion(t: Executor, playbookId: number) {
  return (
    await t
      .select()
      .from(playbookVersions)
      .where(and(eq(playbookVersions.playbook_id, playbookId), eq(playbookVersions.status, 'active')))
  )[0];
}

/** The base playbook and its active version, created from BASE_PLAYBOOK when missing. */
export async function ensureBasePlaybook(tx?: Executor): Promise<{ playbook_id: number; version_id: number }> {
  return inTransaction(tx, async (t) => {
    const find = async () => (await t.select().from(playbooks).where(isNull(playbooks.user_id)))[0];
    let base = await find();
    if (!base) {
      // ON CONFLICT covers two first calls racing on the one-base index.
      await t.insert(playbooks).values({ user_id: null, name: 'base' }).onConflictDoNothing();
      base = await find();
    }
    let active = await activeVersion(t, base!.id);
    if (!active) {
      await t
        .insert(playbookVersions)
        .values({ playbook_id: base!.id, version: 1, status: 'active', created_by: 'seed', content: BASE_PLAYBOOK })
        .onConflictDoNothing();
      active = await activeVersion(t, base!.id);
    }
    if (!active) throw new Error('The base playbook has versions but none is active.');
    return { playbook_id: base!.id, version_id: active.id };
  });
}

async function baseContent(t: Executor): Promise<{ version_id: number; version: number; content: PlaybookContent }> {
  const { version_id } = await ensureBasePlaybook(t);
  const [row] = await t.select().from(playbookVersions).where(eq(playbookVersions.id, version_id));
  return { version_id, version: row.version, content: row.content };
}

/**
 * The user's playbook and its active version. The first call creates the
 * playbook (parent = base) and v1, created_by 'seed', whose content is the
 * base's active content and whose parent is the base version.
 */
export async function ensureUserPlaybook(userId: number, tx?: Executor): Promise<{ playbook_id: number; active_version_id: number }> {
  return inTransaction(tx, async (t) => {
    const find = async () => (await t.select().from(playbooks).where(eq(playbooks.user_id, userId)))[0];
    let pb = await find();
    if (!pb) {
      const base = await ensureBasePlaybook(t);
      await t.insert(playbooks).values({ user_id: userId, parent_playbook_id: base.playbook_id, name: `user-${userId}` }).onConflictDoNothing();
      pb = await find();
    }
    let active = await activeVersion(t, pb!.id);
    if (!active) {
      const any = (await t.select({ id: playbookVersions.id }).from(playbookVersions).where(eq(playbookVersions.playbook_id, pb!.id)).limit(1))[0];
      if (any) throw new Error(`User ${userId}'s playbook has versions but none is active.`);
      const base = await baseContent(t);
      await t
        .insert(playbookVersions)
        .values({ playbook_id: pb!.id, version: 1, status: 'active', created_by: 'seed', content: base.content, parent_version_id: base.version_id })
        .onConflictDoNothing();
      active = await activeVersion(t, pb!.id);
    }
    return { playbook_id: pb!.id, active_version_id: active!.id };
  });
}

/** The user's active version. User versions store the full effective content, so no merge at read time. */
export async function getEffectivePlaybook(userId: number, tx?: Executor): Promise<EffectivePlaybook> {
  const t = tx ?? (await ready());
  const { active_version_id } = await ensureUserPlaybook(userId, t);
  const v = await getVersion(active_version_id, t);
  return { user_id: userId, version_id: v.id, version: v.version, content: v.content };
}

/** Any version by id, base or user. Not scoped to a user: callers that show it to a user must check ownership. */
export async function getVersion(versionId: number, tx?: Executor): Promise<PlaybookVersionRow> {
  const t = tx ?? (await ready());
  const [row] = await t.select().from(playbookVersions).where(eq(playbookVersions.id, versionId));
  if (!row) throw new PlaybookNotFoundError(`Playbook version ${versionId} not found.`);
  return row;
}

/** Locks the user's playbook row so version numbers and status flips are serialized. */
async function lockUserPlaybook(t: Tx, userId: number): Promise<number> {
  const { playbook_id } = await ensureUserPlaybook(userId, t);
  await t.select({ id: playbooks.id }).from(playbooks).where(eq(playbooks.id, playbook_id)).for('update');
  return playbook_id;
}

/**
 * Adds a version to the user's playbook. `content` may be an overlay or the full
 * content: it is merged onto the base's active content before saving, so every
 * user version holds the full effective content and keeps the base hard rules.
 *
 * With activate, the current active version is retired and the new one becomes
 * active. With expectedActiveId too, that is a compare-and-swap: when the active
 * version is no longer expectedActiveId it throws PlaybookConflictError before
 * writing anything, so a caller's surrounding transaction stays usable.
 * Without activate the version is saved as a 'candidate'.
 */
export async function createVersion(
  userId: number,
  content: PlaybookContent,
  createdBy: 'reflector' | 'user',
  opts: { activate: boolean; expectedActiveId?: number; mergedInBatchId?: number },
  tx?: Executor,
): Promise<{ version_id: number; version: number }> {
  return inTransaction(tx, async (t) => {
    const playbookId = await lockUserPlaybook(t, userId);
    const current = await activeVersion(t, playbookId);
    if (opts.activate && opts.expectedActiveId !== undefined && current?.id !== opts.expectedActiveId) {
      throw new PlaybookConflictError(opts.expectedActiveId, current?.id ?? null);
    }

    const base = await baseContent(t);
    const full = mergeContent(base.content, content);
    const [{ top }] = await t.select({ top: max(playbookVersions.version) }).from(playbookVersions).where(eq(playbookVersions.playbook_id, playbookId));
    const version = (top ?? 0) + 1;

    // Retire before inserting the new active row: the one-active index is checked per statement.
    if (opts.activate && current) {
      await t.update(playbookVersions).set({ status: 'retired' }).where(eq(playbookVersions.id, current.id));
    }
    const [row] = await t
      .insert(playbookVersions)
      .values({
        playbook_id: playbookId,
        version,
        status: opts.activate ? 'active' : 'candidate',
        parent_version_id: current?.id ?? null,
        created_by: createdBy,
        content: full,
        merged_in_batch_id: opts.mergedInBatchId ?? null,
      })
      .returning({ id: playbookVersions.id });
    return { version_id: row.id, version };
  });
}

/**
 * Makes one of the user's own versions active again and retires the current
 * one: two status flips, no content written. Refuses a version of another
 * user's playbook or of the base (PlaybookNotFoundError). No-op when it is
 * already active.
 */
export async function rollbackTo(userId: number, versionId: number): Promise<void> {
  await inTransaction(undefined, async (t) => {
    const playbookId = await lockUserPlaybook(t, userId);
    const [target] = await t
      .select({ id: playbookVersions.id, status: playbookVersions.status })
      .from(playbookVersions)
      .innerJoin(playbooks, eq(playbooks.id, playbookVersions.playbook_id))
      .where(and(eq(playbookVersions.id, versionId), eq(playbooks.user_id, userId), eq(playbooks.id, playbookId)));
    if (!target) throw new PlaybookNotFoundError(`Version ${versionId} is not one of your playbook versions.`);
    if (target.status === 'active') return;
    await t
      .update(playbookVersions)
      .set({ status: 'retired' })
      .where(and(eq(playbookVersions.playbook_id, playbookId), eq(playbookVersions.status, 'active')));
    await t.update(playbookVersions).set({ status: 'active' }).where(eq(playbookVersions.id, target.id));
  });
}

/**
 * The user's versions, newest first. pass_rate is the latest eval run against
 * that version, falling back to the last round of the batch that merged it.
 */
export async function listVersions(userId: number, tx?: Executor): Promise<PlaybookView['versions']> {
  const t = tx ?? (await ready());
  const { playbook_id } = await ensureUserPlaybook(userId, t);
  const rows = await t.select().from(playbookVersions).where(eq(playbookVersions.playbook_id, playbook_id)).orderBy(desc(playbookVersions.version));

  const ids = rows.map((r) => r.id);
  const batchIds = rows.map((r) => r.merged_in_batch_id).filter((b): b is number => b !== null);
  const byVersion = new Map<number, number>();
  const byBatch = new Map<number, number>();
  if (ids.length) {
    const runs = await t
      .select({ v: evalRuns.playbook_version_id, pass_rate: evalRuns.pass_rate })
      .from(evalRuns)
      .where(inArray(evalRuns.playbook_version_id, ids))
      .orderBy(desc(evalRuns.id));
    for (const r of runs) if (r.v !== null && !byVersion.has(r.v)) byVersion.set(r.v, r.pass_rate);
  }
  if (batchIds.length) {
    const runs = await t
      .select({ b: evalRuns.batch_id, pass_rate: evalRuns.pass_rate })
      .from(evalRuns)
      .where(inArray(evalRuns.batch_id, batchIds))
      .orderBy(desc(evalRuns.round), desc(evalRuns.id));
    for (const r of runs) if (r.b !== null && !byBatch.has(r.b)) byBatch.set(r.b, r.pass_rate);
  }

  return rows.map((r) => ({
    version_id: r.id,
    version: r.version,
    status: r.status,
    created_by: r.created_by,
    created_at: r.created_at,
    merged_in_batch_id: r.merged_in_batch_id,
    pass_rate: byVersion.get(r.id) ?? (r.merged_in_batch_id !== null ? byBatch.get(r.merged_in_batch_id) : undefined) ?? null,
  }));
}

/** GET /api/v1/learning/playbook: the user's active version, history and the base version number. */
export async function getPlaybookView(userId: number, tx?: Executor): Promise<PlaybookView> {
  const t = tx ?? (await ready());
  const { active_version_id } = await ensureUserPlaybook(userId, t);
  const active = await getVersion(active_version_id, t);
  const base = await baseContent(t);
  return {
    active: { version_id: active.id, version: active.version, content: active.content, created_by: active.created_by, created_at: active.created_at },
    versions: await listVersions(userId, t),
    base_version: base.version,
  };
}
