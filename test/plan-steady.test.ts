import { describe, expect, mock, test } from 'bun:test';
import { planFigures, type PlanFigures } from '@/lib/fire/plan-figures';
import { planPath } from '@/lib/fire/path';
import { savingsIn, walkToFi } from '@/lib/fire/events';
import { projectBalance } from '@/lib/fire/fi';
import { itemFromExpense, type Anchor, type PlanItem } from '@/lib/fire/items';
import { DEFAULT_PLAN_V2, type FirePlanV2 } from '@/lib/fire/plan-v2';
import { fiHeadline } from '@/components/plan-text';
import { OFF } from './plan-gen';
import * as steady from '@/lib/fire/steady';

// Where each item falls on the steady path (lib/fire/steady.ts), through the
// figures that build the path it reads (lib/fire/plan-figures.ts): fixed
// edges, balance anchors latched, and the two searches.

const m = { spending: null, savings: null, assets: null };
// FI number $1,000,000 (4%, no tax); $500,000 now and $50,000 a year at 5%.
const base: FirePlanV2 = { ...DEFAULT_PLAN_V2, age: 40, targetAge: 60, spending: 40_000, savings: 50_000, assets: 500_000, realReturn: 0.05, taxRate: 0 };
const A = 500_000;
const C = 50_000;
const G = 0.05;
const TARGET = 1_000_000;

const when = (anchor: Anchor, offset = 0) => ({ anchor, offset });
/** A cost paid once, a home's, which counts in the walk with or without a plan's one-offs and income. */
const cost = (id: string, from: ReturnType<typeof when>, amount: number): PlanItem => ({ ...itemFromExpense({ id, label: id, amount: 0, atAge: 50 }), kind: 'home', from, once: amount, yearly: 0 });
/** More spent a year, from `from` until `until`. */
const spend = (id: string, from: ReturnType<typeof when>, yearly: number, until: PlanItem['until'] = null): PlanItem => ({ ...itemFromExpense({ id, label: id, amount: 0, atAge: 50 }), kind: 'spending', from, until, once: null, yearly });

const figures = (over: Partial<FirePlanV2>): PlanFigures => {
  const f = planFigures({ ...base, ...over }, m, { count: OFF });
  if ('refused' in f) throw new Error('refused');
  return f;
};

describe('two part-time jobs begun before today, one ending on FI', () => {
  const job = (id: string, start: number, until: PlanItem['until']): PlanItem => ({ ...itemFromExpense({ id, label: id, amount: 0, atAge: 50 }), kind: 'part-time', from: when({ at: 'age', age: start }), until, once: null, yearly: 25_000, replaces: 50_000 });

  test('the take-home they replaced comes back once, so saving is what it was', () => {
    const f = figures({ assets: 300_000, items: [job('a', 36, when({ at: 'fi' }, -2)), job('b', 38, when({ at: 'age', age: 43 }))] });
    const [a, b] = f.resolution.ages as { start: number; end: number }[];
    expect(b.end).toBe(43);
    expect(a.end).toBeGreaterThan(43);
    const w = f.events!.walk;
    expect(savingsIn(w, C, 2)).toBe(C);
    // One gone, so its pay is; the take-home isn't back while the other runs.
    expect(savingsIn(w, C, 3)).toBe(C - 25_000);
    expect(savingsIn(w, C, a.end - 40)).toBe(C);
  });
});

describe('fixed edges', () => {
  test('an age, an edge on another item’s end, the stop', () => {
    const a = spend('a', when({ at: 'age', age: 45 }), 1_000, { years: 5 });
    const b = cost('b', when({ at: 'item', id: 'a', edge: 'end' }, 2), 10_000);
    const c = cost('c', when({ at: 'stop' }, -1), 10_000);
    const f = figures({ items: [a, b, c] });
    expect(f.resolution.ages).toEqual([{ start: 45, end: 50 }, { start: 52, end: null }, { start: 59, end: null }]);
    expect(f.resolution.searched).toBe('none');
    expect(f.events?.walk.costs).toEqual([{ year: 12, amount: 10_000 }, { year: 19, amount: 10_000 }]);
  });

  test('a partner’s age is turned into yours; without the partner’s age it isn’t placed', () => {
    const x = { ...cost('x', when({ at: 'age', age: 60 }), 1), owner: 'partner' as const };
    expect(figures({ items: [x], partnerAge: 37 }).resolution.ages).toEqual([{ start: 63, end: null }]);
    const f = figures({ items: [x] });
    expect([f.resolution.ages, f.resolution.why]).toEqual([[null], ['no-age']]);
  });
});

describe('balance anchors', () => {
  test('fire at the start of the first year the balance reaches them, and stay fired', () => {
    const k = Array.from({ length: 30 }, (_, i) => i).find((i) => projectBalance(A, C, G, i) >= 800_000) as number;
    // A cost it starts takes the balance back under: still placed.
    const x = spend('x', when({ at: 'balance', amount: 800_000 }), 60_000);
    const f = figures({ items: [x] });
    expect(f.resolution.ages).toEqual([{ start: 40 + k, end: null }]);
    const p = planPath(f);
    expect(p?.points[k + 2].balance).toBeLessThan(800_000 + 2 * C * 2);
  });

  test('one never reached waits, and an end before its start runs no years', () => {
    const never = cost('n', when({ at: 'balance', amount: 1e12 }), 1);
    const early = spend('e', when({ at: 'age', age: 50 }), 1_000, when({ at: 'balance', amount: 100 }));
    const f = figures({ items: [never, early] });
    expect(f.resolution.ages).toEqual([null, { start: 50, end: 50 }]);
    expect(f.resolution.why).toEqual(['not-reached', 'no-years']);
  });

  test('an edge after a balance follows it', () => {
    const x = spend('x', when({ at: 'balance', amount: 700_000 }), 1_000, { years: 3 });
    const y = cost('y', when({ at: 'item', id: 'x', edge: 'end' }), 5_000);
    const f = figures({ items: [x, y] });
    const start = (f.resolution.ages[0] as { start: number }).start;
    expect(f.resolution.ages).toEqual([{ start, end: start + 3 }, { start: start + 3, end: null }]);
  });
});

describe('finding FI', () => {
  const plain = figures({}).view.fiAge as number;
  /** The first whole age k at which, with the cost at k, the walk is at FI by k. */
  const firstWith = (amount: number) => {
    for (let k = 40; k <= 95; k++) {
      const r = walkToFi(A, C, G, TARGET, { moneyIn: [], costs: [{ year: k - 40, amount }], spans: [] });
      if ('years' in r && Math.round(40 + r.years) <= k) return k;
    }
    return null;
  };

  test('$350,000 at FI: the first age at which, after it, you’re still at your FI number', () => {
    const f = figures({ items: [cost('house', when({ at: 'fi' }), 350_000)] });
    const k = firstWith(350_000) as number;
    expect(k).toBeGreaterThan(Math.round(plain));
    expect(f.resolution).toMatchObject({ searched: 'fi', fi: k, stop: 60 });
    expect(f.resolution.ages).toEqual([{ start: k, end: null }]);
    expect([f.view.fiAge, f.view.yearsToFi]).toEqual([k, k - 40]);
  });

  test('a cost after FI leaves FI where it was; one that would fall before today starts today', () => {
    const later = figures({ items: [cost('trip', when({ at: 'fi' }, 5), 300_000)] });
    expect(later.resolution.fi).toBe(Math.round(plain));
    expect(later.resolution.ages).toEqual([{ start: Math.round(plain) + 5, end: null }]);
    const before = figures({ items: [cost('gift', when({ at: 'fi' }, -40), 1)] });
    expect(before.resolution.ages).toEqual([{ start: 40, end: null }]);
  });

  test('none by 95: what waits on FI isn’t placed, and FI is never', () => {
    const f = figures({ items: [cost('x', when({ at: 'fi' }), 1)], savings: 0, assets: 1_000 });
    expect(f.resolution).toMatchObject({ searched: 'fi', fi: null });
    expect(f.resolution.why).toEqual(['waits-on-fi']);
    expect([f.view.fiAge, f.view.yearsToFi]).toEqual([null, Infinity]);
  });

  test('what an item on FI changes in retirement sets the FI number each age is tested against, though it starts after FI', () => {
    const f = figures({ items: [spend('travel', when({ at: 'fi' }, 2), 10_000)] });
    expect(f.view.fiNumber).toBe(1_250_000);
    const r = walkToFi(A, C, G, 1_250_000, { moneyIn: [], costs: [], spans: [] });
    const k = Math.round(40 + (r as { years: number }).years);
    expect(k).toBeGreaterThan(Math.round(plain));
    expect(f.resolution.fi).toBe(k);
    expect(f.resolution.ages).toEqual([{ start: k + 2, end: null }]);
  });

  test('not worked out isn’t never: with spending unknown, nothing is said', () => {
    const f = figures({ items: [cost('x', when({ at: 'fi' }), 1)], spending: null });
    expect(f.resolution).toMatchObject({ searched: 'fi', fi: null });
    expect([f.view.fiAge, f.view.yearsToFi]).toEqual([null, null]);
  });
});

describe('stop when I reach FI', () => {
  test('the stop is FI’s age, as it rounds', () => {
    const f = figures({ stopAtFi: true, targetAge: null });
    expect(f.resolution).toMatchObject({ searched: 'stop', stop: Math.round(figures({}).view.fiAge as number) });
    expect(f.view.stopAge).toBe(f.resolution.stop);
    expect(f.view.fiAge).toBe(f.resolution.stop);
    expect(planPath(f)?.stopAge).toBe(f.resolution.stop as number);
  });

  test('a cost when you stop moves the stop: the walk counts it in the year it stops', () => {
    const plain = figures({ stopAtFi: true, targetAge: null }).resolution.stop as number;
    const f = figures({ stopAtFi: true, targetAge: null, items: [cost('party', when({ at: 'stop' }), 350_000)] });
    expect(f.resolution.stop).toBeGreaterThan(plain);
    expect(f.resolution.ages).toEqual([{ start: f.resolution.stop as number, end: null }]);
  });

  test('none by 95: no stop, nothing on it placed, nothing drawn', () => {
    const f = figures({ stopAtFi: true, targetAge: null, savings: 0, assets: 1_000, items: [cost('x', when({ at: 'stop' }), 1)] });
    expect(f.resolution).toMatchObject({ searched: 'stop', stop: null });
    expect(f.resolution.why).toEqual(['waits-on-stop']);
    expect(f.view.fiAge).toBeNull();
    expect(planPath(f)).toBeNull();
  });

  test('not worked out isn’t never: with spending unknown, nothing is said', () => {
    const f = figures({ stopAtFi: true, targetAge: null, spending: null });
    expect(f.resolution).toMatchObject({ searched: 'stop', stop: null });
    expect([f.view.fiAge, f.view.yearsToFi]).toEqual([null, null]);
  });

  test('past 95, today’s age is tried: at FI there, the answer is now; not, it says not by today’s age', () => {
    const at = figures({ age: 97, stopAtFi: true, targetAge: null, assets: 2_000_000 });
    expect(at.resolution).toMatchObject({ searched: 'stop', stop: 97 });
    expect(at.view.yearsToFi).toBe(0);
    const not = figures({ age: 97, stopAtFi: true, targetAge: null, savings: 0, assets: 1_000 });
    expect(not.view.yearsToFi).toBe(Infinity);
    expect(fiHeadline(not.view, { age: 97, stopAge: null, stopAtFi: true }).headline).toBe('Not by 97');
    expect(fiHeadline(not.view, { age: 40, stopAge: null, stopAtFi: true }).headline).toBe('Not by 95');
  });
});

// What a search builds, counted: the same on any machine, however busy.
// Every figure is the real one: the search is only watched.
const built = { paths: 0, walks: 0 };
const resolveItems = steady.resolveItems;
mock.module('@/lib/fire/steady', () => ({
  ...steady,
  resolveItems: (plan: Parameters<typeof resolveItems>[0], world: Parameters<typeof resolveItems>[1]) =>
    resolveItems(plan, {
      path: (...a) => (built.paths++, world.path(...a)),
      fiAge: (...a) => (built.walks++, world.fiAge(...a)),
    }),
}));

/** What the yardstick made, kept so none of its work can be dropped. */
let kept = 0;

/** A fixed workload of the search's own kind, to time the search against:
 *  400 rounds of what a candidate does twice (25 items placed, a spread
 *  each, their costs gathered, a balance walked 56 years with each year's
 *  costs summed, points made of it and scanned for thresholds). None of the
 *  app's code, so no change to the app moves it; about as long as the search. */
function yardstick(): void {
  const items = Array.from({ length: 25 }, (_, i) => ({ id: `i${i}`, amount: 500 + i * 40, at: i % 3, threshold: 600_000 + i * 50_000 }));
  for (let k = 0; k < 400; k++) {
    for (let pass = 0; pass < 2; pass++) {
      const placed = items.map((x, i) => ({ ...x, start: 40 + ((k + i) % 56) }));
      const costs: { year: number; amount: number }[] = [];
      for (const p of placed) if (p.at !== 0) costs.push({ year: p.start - 40, amount: p.amount });
      let balance = 10_000;
      const balances: number[] = [];
      for (let y = 0; y <= 55; y++) {
        balance = balance * 1.05 + 1_000 - costs.reduce((s, x) => (x.year === y ? s + x.amount : s), 0);
        balances.push(balance);
      }
      const points = balances.map((b, y) => ({ age: 40 + y, balance: b }));
      const copy = [...points.map((x) => x.balance)];
      const fired = new Map<string, number>();
      for (const p of placed) {
        if (p.at !== 0) continue;
        const hit = copy.findIndex((b) => b >= p.threshold);
        if (hit >= 0) fired.set(p.id, hit);
      }
      kept += copy[copy.length - 1] + fired.size;
    }
  }
}

describe('the longest search, 25 items with balance anchors and a milestone nothing is timed on', () => {
  const items: PlanItem[] = Array.from({ length: 25 }, (_, i) =>
    i === 24 ? { ...spend('m', when({ at: 'balance', amount: 5_000_000 }), 0), kind: 'milestone', yearly: null } : i % 3 === 0 ? spend(`s${i}`, when({ at: 'balance', amount: 600_000 + i * 50_000 }), 500) : i % 3 === 1 ? cost(`c${i}`, when({ at: 'fi' }, i % 5), 1_000) : cost(`a${i}`, when({ at: 'stop' }, -(i % 4)), 1_000)
  );
  // A stop no walk reaches: every candidate to 95 is tried.
  const slow = { stopAtFi: true, targetAge: null, items, savings: 1_000, assets: 10_000 };

  test('one walk an age, and a path', () => {
    built.paths = built.walks = 0;
    expect(figures(slow).resolution.stop).toBeNull();
    // Every age from today's to 95 tried (56), each with one walk to FI and one
    // path (no balance is reached, so no pass fires one), and the answer's two.
    expect(built).toEqual({ paths: 56 + 2, walks: 56 });
  });

  // What each of those costs: the search timed against the yardstick, in turn
  // in the same process, so what slows one slows the other (a busy machine,
  // a slower core). A bound in milliseconds failed under load, a run that only
  // waited for a CPU. Each is the best of seven, after a full collection; the
  // first of each runs colder. On the development machine the search took 0.3
  // to 1.7 times the yardstick, quiet or loaded (30 runs beside 24 busy
  // processes, 30 beside 20 that allocate, 5 beside 20 more); with 2 ms more on each path built, 6.9 times or more
  // loaded and 13 quiet. So the bound, 3.5, is about twice the most an
  // unchanged search measured and half the least the slower one did. Set
  // STEADY_TIMING=1 to print the figures.
  test('takes under 3.5 times a fixed workload of its own kind', () => {
    const timed = (work: () => unknown) => {
      Bun.gc(true);
      const t = performance.now();
      work();
      return performance.now() - t;
    };
    let search = Infinity;
    let reference = Infinity;
    for (let i = 0; i < 7; i++) {
      search = Math.min(search, timed(() => figures(slow)));
      reference = Math.min(reference, timed(yardstick));
    }
    if (process.env.STEADY_TIMING) console.log(JSON.stringify({ searchMs: +search.toFixed(1), yardstickMs: +reference.toFixed(1), ratio: +(search / reference).toFixed(2) }));
    expect(search / reference).toBeLessThan(3.5);
  });
});
