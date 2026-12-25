// scripts/home-figures.ts
//
// Makes the figures the home page draws (figures.json and starts.json in
// app/welcome) for Alex, its example, with the engine the Plan tab uses:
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
import { ALEX, CHANGES, PAST_FROM, REPLAY_EDGE, REPLAY_TO, STOPS, STOPS_AT, type Figures, type Life, type Start, type Verdict } from '@/app/welcome/alex';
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
function replay(age: number, balance: number): { verdict: Verdict; starts: Start[] } {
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
    if (rank >= (hardest.get(year)?.rank ?? Infinity)) continue;
    const lived = out === null ? run.balance.p50 : run.balance.p50.slice(0, out + 2);
    hardest.set(year, { rank, year, month, out, balances: lived.map((v) => Math.min(REPLAY_EDGE, Math.round(v / 1000))) });
  }
  const starts = [...hardest.values()].map(({ rank: _, ...start }): Start => start);
  let worst: Verdict['worst'] = null;
  for (const { year, month, out } of starts) if (out !== null && out < (worst?.out ?? Infinity)) worst = { year, month, out };
  return { verdict: { total: all.paths, lasted: all.successes, worst }, starts };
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
  // The Investment returns screen, over the past year: $129,258.42 at its
  // start, $53,213.00 put in and $202,600.00 now, for the accounts it counts. The one it leaves out
  // ($9,850.00) is given the same shape.
  const yearAgo = (129_258.42 * ALEX.invested) / 202_600;
  const putIn = (53_213 * ALEX.invested) / 202_600;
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

/** The files, by name: a line for each list, so a change reads as one. */
export function homeFigures(): Record<'figures.json' | 'starts.json', string> {
  const lives = Array.from({ length: 1 << CHANGES.length }, (_, mask) => life(mask));
  // Alex stops with what there is at that age as things are: at the one there
  // is enough at, with enough.
  const replays = STOPS.map((age) => ({ age, ...replay(age, age === STOPS_AT ? lives[0].enough : lives[0].path[age - ALEX.age]) }));
  const list = (of: unknown[]) => of.map((x) => JSON.stringify(x)).join(',\n');
  const verdicts = replays.map((r) => `"${r.age}": ${JSON.stringify(r.verdict)}`);
  const starts = replays.map((r) => `"${r.age}": [\n${list(r.starts)}\n]`);
  return {
    'figures.json': `{\n"past": ${JSON.stringify(past())},\n"lives": [\n${list(lives)}\n],\n"verdicts": {\n${verdicts.join(',\n')}\n}\n}\n`,
    'starts.json': `{\n${starts.join(',\n')}\n}\n`,
  };
}

if (import.meta.main) {
  for (const [name, text] of Object.entries(homeFigures())) {
    const out = join(import.meta.dir, '..', 'app', 'welcome', name);
    writeFileSync(out, text);
    console.log(`Wrote ${out}, ${Math.round(text.length / 1024)} KB.`);
  }
}
