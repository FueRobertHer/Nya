// scripts/home-figures.ts
//
// Makes the figures the home page draws (app/welcome/figures.json) for Alex,
// its example, with the engine the Plan tab uses:
//
//   bun run home-figures
//
// Run it again when the engine, the market history or Alex changes:
// test/home-figures.test.ts fails while the page's figures are not what this
// makes.
//
// The seven years before the last are the one invented part. The last year is
// the demo's: its Investment returns screen gives the balance a year ago and
// what was put in since. Before that, savings that rise steadily, on what US
// stocks and bonds really did in the seven years before the last on file.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALEX, CHANGES, PAST_FROM, REPLAY_TO, STOPS_AT, type Figures, type Life, type Replay, type Start } from '@/app/welcome/alex';
import { atAge, planItem } from '@/lib/demo-seed/extras';
import { makeMarket, monthLabel } from '@/lib/fire/market';
import { planPath } from '@/lib/fire/path';
import { planFigures, type PlanFigures } from '@/lib/fire/plan-figures';
import { DEFAULT_PLAN_V2, type FirePlanV2 } from '@/lib/fire/plan-v2';
import { historicalCycles, type SimPlan } from '@/lib/fire/simulate';
import { usMarket } from '@/lib/fire/us-market';

/** How many years of the path ahead are kept: past the drawing's right edge. */
const YEARS_AHEAD = 19;

/** The demo's plan for Alex, with some of the changes made. */
function planned(mask: number, set: Partial<FirePlanV2> = {}): PlanFigures {
  let { spending, saving } = ALEX;
  const items = [planItem({ id: 'japan-trip', label: 'Japan trip', kind: 'one-off', from: atAge(32), once: 6_000 })];
  CHANGES.forEach((change, i) => {
    if (!((mask >> i) & 1)) return;
    if (change.spending) {
      spending += change.spending;
      saving -= change.spending;
    }
    // A year off: no pay, so neither what it covers nor what it saves.
    if (change.yearOff) items.push(planItem({ id: 'off', label: 'A year off', kind: 'pay', from: atAge(change.yearOff), until: { years: 1 }, yearly: -(ALEX.spending + ALEX.saving) }));
    if (change.child) items.push(planItem({ id: 'child', label: 'A child', kind: 'child', from: atAge(change.child.at), until: { years: 18 }, yearly: change.child.yearly }));
  });
  const plan: FirePlanV2 = { ...DEFAULT_PLAN_V2, age: ALEX.age, targetAge: 45, withdrawalRate: 0.035, stocksPct: 90, bondsPct: 10, partTimeIncome: 18_000, items, ...set };
  const figures = planFigures(plan, { spending, savings: saving, assets: ALEX.invested }, { count: { planInWalk: true }, detailed: null });
  if ('refused' in figures) throw new Error(`No plan for changes ${mask}: ${JSON.stringify(figures)}`);
  return figures;
}

function life(mask: number): Life {
  const figures = planned(mask);
  const path = planPath(figures, YEARS_AHEAD);
  const { fiNumber, fiAge } = figures.view;
  if (path === null || fiNumber === null || fiAge === null) throw new Error(`No path for changes ${mask}`);
  return { enough: Math.round(fiNumber), age: Number(fiAge.toFixed(3)), path: path.points.map((p) => Math.round(p.balance)) };
}

/** Stopping at `age` with `balance`, spending what Alex does whatever part of
 *  it that is, replayed from every month on file with the years to 95 after it. */
function replay(age: number, balance: number): Replay {
  const market = usMarket();
  const months = (REPLAY_TO - age) * 12;
  const { engine } = planned(0, { targetAge: age, start: 'fi-number' });
  if ('missing' in engine) throw new Error(`Nothing to replay from ${age}: ${JSON.stringify(engine.missing)}`);
  const sim: SimPlan = { ...engine.sim, startBalance: balance, rule: { kind: 'constant', rate: ALEX.spending / balance } };
  const all = historicalCycles(sim, market);
  // A market of one start's months alone, so its median is that start's path.
  const hardest = new Map<number, Start & { rank: number }>();
  for (let i = 0; i + months <= market.months; i++) {
    const first = monthLabel(market, i);
    const only = makeMarket(first, market.stocks.slice(i, i + months), market.bonds.slice(i, i + months), market.inflation.slice(i, i + months));
    const run = historicalCycles(sim, only);
    const { failedYear: out, endBalance } = run.worst[0];
    // Running out is worse than lasting, sooner worse than later, and among
    // the starts that lasted, ending with less.
    const rank = out ?? REPLAY_TO + endBalance;
    const [year, month] = first.split('-').map(Number);
    if (rank < (hardest.get(year)?.rank ?? Infinity)) hardest.set(year, { rank, year, month, out, balances: run.balance.p50.map((v) => Math.min(9_999, Math.round(v / 1000))) });
  }
  return { total: all.paths, lasted: all.successes, starts: [...hardest.values()].map(({ rank: _, ...start }) => start) };
}

/** The k at which `f`, which rises with it, reaches `want`. */
function solve(f: (k: number) => number, want: number, most: number): number {
  let low = 0;
  let high = most;
  for (let i = 0; i < 60; i++) {
    const k = (low + high) / 2;
    if (f(k) > want) high = k;
    else low = k;
  }
  return low;
}

function past(): number[] {
  // The Investment returns screen: $131,121.33 a year ago, $50,563.00 put in
  // and $202,600.00 now, for the accounts it counts. The one it leaves out
  // ($9,850.00) is given the same shape.
  const yearAgo = (131_121.33 * ALEX.invested) / 202_600;
  const putIn = (50_563 * ALEX.invested) / 202_600;
  const market = usMarket();
  const months = (ALEX.age - PAST_FROM - 1) * 12;
  const from = market.months - months - 12;
  const before = (k: number) => {
    let balance = 0;
    const each = [0];
    for (let i = 0; i < months; i++) {
      balance = (balance + k * (0.35 + (1.3 * i) / months)) * (1 + 0.9 * market.stocks[from + i] + 0.1 * market.bonds[from + i]);
      each.push(Math.round(balance));
    }
    return each;
  };
  const since = (rate: number) => {
    let balance = yearAgo;
    const each: number[] = [];
    for (let i = 0; i < 12; i++) {
      balance = (balance + putIn / 12) * (1 + rate);
      each.push(Math.round(balance));
    }
    return each;
  };
  return [...before(solve((k) => before(k)[months], yearAgo, 20_000)), ...since(solve((rate) => since(rate)[11], ALEX.invested, 0.1))];
}

export function homeFigures(): Figures {
  const lives = Array.from({ length: 1 << CHANGES.length }, (_, mask) => life(mask));
  return { past: past(), lives, replays: { [STOPS_AT]: replay(STOPS_AT, lives[0].enough) } };
}

/** The file's text: a line for each list, so a change reads as one. */
export function homeFiguresText(f: Figures): string {
  const list = (of: unknown[]) => of.map((x) => JSON.stringify(x)).join(',\n');
  const replays = Object.entries(f.replays).map(([age, r]) => `"${age}": {"total": ${r.total}, "lasted": ${r.lasted}, "starts": [\n${list(r.starts)}\n]}`);
  return `{\n"past": ${JSON.stringify(f.past)},\n"lives": [\n${list(f.lives)}\n],\n"replays": {\n${replays.join(',\n')}\n}\n}\n`;
}

if (import.meta.main) {
  const out = join(import.meta.dir, '..', 'app', 'welcome', 'figures.json');
  const text = homeFiguresText(homeFigures());
  writeFileSync(out, text);
  console.log(`Wrote ${out}, ${Math.round(text.length / 1024)} KB.`);
}
