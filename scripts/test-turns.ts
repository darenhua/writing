// The mission-critical concurrency paths, on throwaway databases:
//   1. Two backends booting together on an empty database both come up, and
//      the migrations are applied once.
//   2. Two worker processes draining one queue run every turn exactly once.
//   3. A turn whose worker died (no heartbeat) is requeued, not lost; and
//      concurrent appends to one research log don't collide on seq.
// Usage: npm run test:turns   (needs the local Postgres: npm run db:up)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import postgres from 'postgres';
import { createTestDatabase } from './test-db';

const tsx = ['--import', 'tsx'];

if (process.argv[2] === '--worker') {
  // Child: drain the queue with a fake turn runner, print each turn it ran.
  const { startTurnWorker } = await import('../src/worker');
  const { closeDatabase } = await import('../src/domain');
  const worker = startTurnWorker({
    concurrency: 3,
    pollMs: 50,
    log: () => {},
    run: async ({ turn }) => {
      console.log(`ran ${turn.id}`);
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 40));
      return { status: 'failed', error: 'fake' };
    },
  });
  const sql = postgres(process.env.POSTGRES_URL!, { max: 1 });
  for (;;) {
    await new Promise((r) => setTimeout(r, 100));
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM research_turns WHERE status IN ('queued', 'running')`;
    if (n === 0) break;
  }
  await worker.idle();
  await worker.stop();
  await sql.end();
  await closeDatabase();
  process.exit(0);
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const port = (s.address() as any).port;
      s.close(() => resolve(port));
    });
  });

function run(args: string[], env: Record<string, string>) {
  const child = spawn(process.execPath, [...tsx, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exited = new Promise<number>((r) => child.on('exit', (code) => r(code ?? 1)));
  return { child, exited, output: () => out };
}

// ---- 1. two backends, one empty database ----
{
  const db = await createTestDatabase();
  const ports = [await freePort(), await freePort()];
  const servers = ports.map((port) => run(['src/server.ts'], { POSTGRES_URL: db.url, PORT: String(port), MAX_RESEARCH_ROUNDS: '6' }));
  try {
    for (const [i, port] of ports.entries()) {
      let ok = false;
      for (let t = 0; t < 120 && !ok; t++) {
        ok = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false);
        if (!ok) await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(ok, `backend ${i + 1} came up:\n${servers[i].output()}`);
    }
    const sql = postgres(db.url, { max: 1 });
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
    const tables = await sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
    await sql.end();
    assert.ok(n >= 1 && tables.length === 7, `migrated once: ${n} journal rows, ${tables.length} tables`);
    console.log(`1. two backends booted together on an empty database; ${n} migration(s) applied, ${tables.length} tables`);
  } finally {
    for (const s of servers) s.child.kill('SIGTERM');
    await Promise.all(servers.map((s) => s.exited));
    await db.drop();
  }
}

// ---- 2 and 3: the turn queue ----
{
  const db = await createTestDatabase();
  process.env.POSTGRES_URL = db.url;
  const domain = await import('../src/domain');
  try {
    const user = await domain.getOrCreateUser('queue-test');
    const N = 40;
    for (let i = 0; i < N; i++) await domain.startClarification(user.id, `Q${i}`, 'brief');

    const workers = [run(['scripts/test-turns.ts', '--worker'], { POSTGRES_URL: db.url }), run(['scripts/test-turns.ts', '--worker'], { POSTGRES_URL: db.url })];
    const codes = await Promise.all(workers.map((w) => w.exited));
    assert.deepEqual(codes, [0, 0], workers.map((w) => w.output()).join('\n'));
    const ran = workers.flatMap((w) => [...w.output().matchAll(/^ran (\d+)$/gm)].map((m) => Number(m[1])));
    const perWorker = workers.map((w) => [...w.output().matchAll(/^ran /gm)].length);
    assert.equal(ran.length, N, `ran ${ran.length} turns for ${N} queued`);
    assert.equal(new Set(ran).size, N, 'no turn ran twice');
    const sql = postgres(db.url, { max: 1 });
    const [{ open, attempts }] = await sql`
      SELECT count(*) FILTER (WHERE status <> 'failed')::int AS open, max(attempts)::int AS attempts FROM research_turns`;
    assert.equal(open, 0, 'every turn finished');
    assert.equal(attempts, 1, 'every turn claimed once');
    console.log(`2. two worker processes ran ${N} turns exactly once (split ${perWorker.join(' / ')})`);

    // 3. A worker that died mid-turn: its turn goes back to the queue.
    const r = await domain.startClarification(user.id, 'Orphan', 'brief');
    const claim = (await domain.claimNextTurn('dead-worker'))!;
    assert.equal(claim.research.id, r.id);
    await sql`UPDATE research_turns SET heartbeat_at = now() - interval '5 minutes' WHERE id = ${claim.turn.id}`;
    const live = await domain.startClarification(user.id, 'Live', 'brief');
    const liveClaim = (await domain.claimNextTurn('live-worker'))!; // fresh heartbeat: must be left alone
    assert.equal(liveClaim.research.id, live.id);
    const { requeued } = await domain.recoverStaleTurns(45_000, 3);
    assert.deepEqual(requeued.map((t) => t.id), [claim.turn.id]);
    const again = (await domain.claimNextTurn('new-worker'))!;
    assert.equal(again.turn.id, claim.turn.id);
    assert.equal(again.turn.attempts, 2);
    // Concurrent appends to one run's log get distinct seqs (no unique violation).
    const events = await Promise.all(Array.from({ length: 10 }, (_, i) => domain.appendEvent(r.id, { actor: 'system', kind: 'text', content: `e${i}` })));
    assert.equal(new Set(events.map((e) => e.seq)).size, 10);
    await sql.end();
    console.log('3. a stale turn was requeued and claimed again; a live one was left alone');
  } finally {
    await domain.closeDatabase();
    await db.drop();
  }
}

console.log('\nturn queue test passed');
process.exit(0);
