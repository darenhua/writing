// The mission-critical playbook paths, on a throwaway database:
//   1. Activating with a stale expectedActiveId throws PlaybookConflictError
//      before writing, so the caller's transaction can still record the abandon.
//   2. Rollback flips status (exactly one active), only on the user's own
//      versions, never another user's or the base's; the base never changes.
// Usage: npx tsx --env-file-if-exists=.env scripts/test-playbooks.ts   (needs npm run db:up)
import assert from 'node:assert/strict';
import { createTestDatabase } from './test-db';

// createTestDatabase rather than withTestDatabase: this test imports only
// src/domain/playbooks, not the whole domain index.
const testDb = await createTestDatabase();
process.env.POSTGRES_URL = testDb.url;
try {
  const { eq } = await import('drizzle-orm');
  const domain = await import('../src/domain/playbooks');
  const { getOrCreateUser } = await import('../src/domain/users');
  const { inTransaction, ready } = await import('../src/domain/db/client');
  const { playbookVersions, users } = await import('../src/domain/db/schema');
  const { BASE_PLAYBOOK } = await import('../src/playbook/base');
  const { mergeContent } = await import('../src/playbook/merge');

  const daren = await getOrCreateUser('pb_daren');
  const alex = await getOrCreateUser('pb_alex');
  const v1 = await domain.ensureUserPlaybook(daren.id);
  const alexPb = await domain.ensureUserPlaybook(alex.id);
  const base = await domain.ensureBasePlaybook();

  const tuned = {
    sections: { writer: 'Short sentences.' },
    principles: [{ ...BASE_PLAYBOOK.principles[0], threshold: 0.7 }],
  };

  // ---- 1. CAS ----
  const v2 = await domain.createVersion(daren.id, tuned, 'reflector', { activate: true, expectedActiveId: v1.active_version_id });
  assert.equal(v2.version, 2);
  const eff = await domain.getEffectivePlaybook(daren.id);
  assert.equal(eff.version_id, v2.version_id);
  assert.equal(eff.content.principles.length, BASE_PLAYBOOK.principles.length, 'overlay is merged onto the base: hard rules kept');
  assert.equal(eff.content.principles[0].overrides, true);

  const db = await ready();
  await inTransaction(undefined, async (tx) => {
    await assert.rejects(
      domain.createVersion(daren.id, tuned, 'reflector', { activate: true, expectedActiveId: v1.active_version_id }, tx),
      domain.PlaybookConflictError,
    );
    // The transaction is still usable after the conflict (B3 writes "abandoned" here).
    await tx.update(users).set({ username: 'pb_daren' }).where(eq(users.id, daren.id));
  });
  assert.equal((await domain.getEffectivePlaybook(daren.id)).version_id, v2.version_id, 'conflict wrote nothing');

  // ---- 2. rollback ----
  await domain.rollbackTo(daren.id, v1.active_version_id);
  const versions = await domain.listVersions(daren.id);
  assert.deepEqual(
    versions.map((v) => [v.version, v.status]),
    [
      [2, 'retired'],
      [1, 'active'],
    ],
  );
  await assert.rejects(domain.rollbackTo(daren.id, alexPb.active_version_id), domain.PlaybookNotFoundError);
  await assert.rejects(domain.rollbackTo(daren.id, base.version_id), domain.PlaybookNotFoundError);

  const baseRows = await db.select().from(playbookVersions).where(eq(playbookVersions.playbook_id, base.playbook_id));
  assert.equal(baseRows.length, 1);
  assert.equal(baseRows[0].status, 'active');
  assert.deepEqual(baseRows[0].content, BASE_PLAYBOOK);

  // merge is idempotent
  const once = mergeContent(BASE_PLAYBOOK, tuned);
  assert.deepEqual(mergeContent(BASE_PLAYBOOK, once), once);

  console.log('playbooks: CAS conflict and rollback ok');
} finally {
  const { closeDatabase } = await import('../src/domain/db/client');
  await closeDatabase().catch(() => {});
  await testDb.drop();
}
