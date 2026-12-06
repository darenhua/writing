import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import {
  claimNextTurn,
  failResearch,
  finishTurn,
  heartbeatTurn,
  recoverStaleTurns,
  releaseTurns,
  turnSignals,
  type ClaimedTurn,
  type TurnResult,
} from './domain';

// Runs queued research-agent turns in the backend. Each process claims turns
// from research_turns with FOR UPDATE SKIP LOCKED, so with two backends (or a
// restart in the middle) a turn runs exactly once. A running turn heartbeats;
// one whose worker died stops heartbeating, and any backend requeues it.

export type TurnRunner = (claim: ClaimedTurn) => Promise<TurnResult>;

export type WorkerOptions = {
  run: TurnRunner;
  /** Turns this process runs at once. */
  concurrency?: number;
  pollMs?: number;
  heartbeatMs?: number;
  /** A running turn with no heartbeat for this long is taken back. */
  staleMs?: number;
  maxAttempts?: number;
  id?: string;
  log?: (msg: string) => void;
};

export type TurnWorker = { id: string; kick: () => void; stop: () => Promise<void>; idle: () => Promise<void> };

export function startTurnWorker(opts: WorkerOptions): TurnWorker {
  const id = opts.id ?? `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`;
  const concurrency = opts.concurrency ?? 4;
  const heartbeatMs = opts.heartbeatMs ?? 10_000;
  const staleMs = opts.staleMs ?? 45_000;
  const maxAttempts = opts.maxAttempts ?? 3;
  const log = opts.log ?? ((m: string) => console.log(`[turns] ${m}`));
  const active = new Set<Promise<void>>();
  let stopped = false;
  let filling = false;

  async function runOne(claim: ClaimedTurn) {
    const { turn, research } = claim;
    log(`turn ${turn.id} (research ${research.id}, attempt ${turn.attempts}) started`);
    const beat = setInterval(() => void heartbeatTurn(turn.id, id).catch(() => {}), heartbeatMs);
    let result: TurnResult;
    try {
      result = await opts.run(claim);
    } catch (err) {
      // runTurn records its own failures; this covers anything that escaped it.
      const error = err instanceof Error ? err.message : String(err);
      result = { status: 'failed', error };
      await failResearch(research.id, `The research turn crashed: ${error}`).catch(() => {});
    } finally {
      clearInterval(beat);
    }
    const kept = await finishTurn(turn.id, id, result).catch(() => false);
    log(`turn ${turn.id} ${kept ? result.status : 'finished after it was taken back; result dropped'}`);
  }

  async function fill() {
    if (filling || stopped) return;
    filling = true;
    try {
      while (!stopped && active.size < concurrency) {
        const claim = await claimNextTurn(id);
        if (!claim) break;
        const p: Promise<void> = runOne(claim).finally(() => {
          active.delete(p);
          void fill();
        });
        active.add(p);
      }
    } catch (err) {
      log(`claim failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      filling = false;
    }
  }

  async function sweep() {
    try {
      const { requeued, failed } = await recoverStaleTurns(staleMs, maxAttempts);
      for (const t of requeued) log(`turn ${t.id} (research ${t.research_id}) had no heartbeat; requeued`);
      for (const t of failed) {
        log(`turn ${t.id} (research ${t.research_id}) was interrupted ${maxAttempts} times; failed`);
        await failResearch(t.research_id, `The research turn was interrupted ${maxAttempts} times.`);
      }
    } catch (err) {
      log(`recovery failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  const onQueued = () => void fill();
  turnSignals.on('queued', onQueued);
  const poll = setInterval(() => void fill(), opts.pollMs ?? 1000);
  const sweeper = setInterval(() => void sweep(), Math.max(1000, Math.floor(staleMs / 3)));
  void sweep().then(fill);

  return {
    id,
    kick: () => void fill(),
    idle: async () => {
      while (active.size) await Promise.allSettled([...active]);
    },
    stop: async () => {
      stopped = true;
      turnSignals.off('queued', onQueued);
      clearInterval(poll);
      clearInterval(sweeper);
      // Hand running turns to another process now instead of after staleMs.
      const n = await releaseTurns(id).catch(() => 0);
      if (n) log(`released ${n} running turn(s) back to the queue`);
    },
  };
}
