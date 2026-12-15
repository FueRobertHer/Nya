// test/plan-on-page.ts
//
// The Plan view suites' simulations, run on the page rather than in a Worker
// (components/plan-runner.ts falls back to that where a browser has none).
// On the fake clock (fakeClock, test/mini-dom.ts) a worker's answer lands
// whenever its thread is done, in real time, so whether a test saw it would
// vary from run to run; on the page each job is a timer like the rest, and is
// answered in the same order every run. The engine's modules are loaded here
// first, so the first job doesn't wait on the disk either.
//
// The engine is pure (lib/fire/jobs.ts), and a file's tests render the same
// plans again and again, so on the page each job is worked out once for the
// file, by what it holds and the history it runs on, and a repeat gets a copy
// of that answer, as a worker's reply is one. Only the real time a test takes
// changes.
//
// lib/fire/plan.worker.ts is still run for real: a test that needs the
// thread puts Worker back with the function this returns, on real timers.

import { afterAll, afterEach, beforeEach, mock } from 'bun:test';
import { serialize } from 'bun:jsc';
import type { Market } from '@/lib/fire/market';

const [jobs] = await Promise.all([import('@/lib/fire/jobs'), import('@/lib/fire/us-market')]);

type RunPlanJob = typeof jobs.runPlanJob;

/** `run`, each job worked out once: a repeat of a job on the same market is
 *  answered with a copy of the first answer. */
function once(run: RunPlanJob): RunPlanJob {
  const answered = new Map<Market, Map<string, ReturnType<RunPlanJob>>>();
  return (job, market) => {
    let byJob = answered.get(market);
    if (!byJob) answered.set(market, (byJob = new Map()));
    const key = serialize(job, { binaryType: 'nodebuffer' }).toString('latin1');
    let answer = byJob.get(key);
    if (!answer) byJob.set(key, (answer = run(job, market)));
    return structuredClone(answer);
  };
}

/** Takes Worker away for each test of the calling file, and answers each job
 *  the page runs once for the file. `route`, given that, is what the page
 *  calls instead (test/plan-page.tsx runs a detailed plan on a shorter
 *  history). The function returned puts Worker back until the test ends, and
 *  returns how many answers its workers have posted, so a test can tell the
 *  thread answered, not the page. */
export function simulateOnPage(route: (run: RunPlanJob) => RunPlanJob = (run) => run): () => () => number {
  const real = globalThis.Worker;
  const g = globalThis as { Worker?: typeof Worker };
  beforeEach(() => void delete g.Worker);
  afterEach(() => void (g.Worker = real));
  // For this file alone, as mockForFile (test/scoped-mock.ts) mocks a module,
  // but at once: the engine is loaded above.
  const before = { ...jobs };
  mock.module('@/lib/fire/jobs', () => ({ ...before, runPlanJob: route(once(before.runPlanJob)) }));
  afterAll(() => void mock.module('@/lib/fire/jobs', () => before));
  return () => {
    let posted = 0;
    g.Worker = class extends real {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener('message', () => posted++);
      }
    };
    return () => posted;
  };
}
