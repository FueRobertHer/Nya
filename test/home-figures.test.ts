// The home page's figures (app/welcome): what it draws for its example is what
// Nya's own engine works out, and the sliders' few lines of arithmetic agree
// with it.

import { describe, expect, test } from 'bun:test';
import { AHEAD, ALEX, AS_IS, CHANGES, FIGURES, PAST, PAST_FROM, REPLAY_EDGE, REPLAY_TO, STOPS, STOPS_AT } from '@/app/welcome/alex';
import { LIMIT, yours } from '@/app/welcome/enough';
import { heightAt, line, under, type Point } from '@/app/welcome/plot';
import { STARTS } from '@/app/welcome/starts';
import { homeFigures } from '@/scripts/home-figures';
import { read } from './design-guard-metrics';

describe('Alex’s figures', () => {
  test('are what the engine makes: run `bun run home-figures` after changing it', () => {
    const stale = Object.entries(homeFigures()).filter(([name, text]) => read(`app/welcome/${name}`) !== text);
    expect(stale.map(([name]) => name)).toEqual([]);
  });

  test('start today with what Alex has, every way the page draws them', () => {
    expect(FIGURES.past).toHaveLength((ALEX.age - PAST_FROM) * 12 + 1);
    expect([FIGURES.past[0], FIGURES.past[FIGURES.past.length - 1]]).toEqual([0, ALEX.invested]);
    expect(FIGURES.lives).toHaveLength(1 << CHANGES.length);
    expect(FIGURES.lives.map((l) => l.path[0])).toEqual(FIGURES.lives.map(() => ALEX.invested));
    expect([PAST[0], PAST[PAST.length - 1], AHEAD[0]]).toEqual([[PAST_FROM, 0], [ALEX.age, ALEX.invested], [ALEX.age, ALEX.invested]]);
  });

  test('begin where Alex has enough, with it, and at the other ages with what there is by then', () => {
    expect(Math.round(AS_IS.age)).toBe(STOPS_AT);
    expect(STOPS).toContain(STOPS_AT);
    expect([Object.keys(STARTS), Object.keys(FIGURES.verdicts)]).toEqual([STOPS.map(String), STOPS.map(String)]);
    for (const age of STOPS) {
      const from = age === STOPS_AT ? AS_IS.enough : heightAt(AHEAD, age);
      expect([age, new Set(STARTS[age].map((s) => s.balances[0]))]).toEqual([age, new Set([Math.round(from / 1000)])]);
    }
  });

  test('draw each start to 95, or to the year it ran out, and none past the drawing', () => {
    for (const age of STOPS) {
      const odd = STARTS[age].filter(({ out, balances }) => balances.length !== (out === null ? REPLAY_TO - age + 1 : out + 2) || Math.max(...balances) > REPLAY_EDGE || (out !== null && balances[out + 1] !== 0));
      expect([age, odd]).toEqual([age, []]);
    }
  });

  test('say of each age what its lines show', () => {
    for (const age of STOPS) {
      const { total, lasted, worst } = FIGURES.verdicts[age];
      // Each year is drawn by its hardest month, so a year is drawn running
      // out whenever any of its months did.
      const out = STARTS[age].flatMap((s) => (s.out === null ? [] : [s.out]));
      expect([age, out.length > 0, out.length <= total - lasted]).toEqual([age, lasted < total, true]);
      expect([age, worst?.out]).toEqual([age, out.length ? Math.min(...out) : undefined]);
      if (worst) expect(STARTS[age].find((s) => s.year === worst.year)).toMatchObject(worst);
    }
    // The longer Alex works, the more starts last.
    const share = STOPS.map((age) => FIGURES.verdicts[age].lasted / FIGURES.verdicts[age].total);
    expect(share).toEqual([...share].sort((a, b) => a - b));
  });
});

describe('what would yours be', () => {
  const ask = (spend: number, have: number, save: number) => {
    const { enough, away, percent } = yours({ spend, have, save });
    return [Math.round(enough), percent, away];
  };

  test('as the sliders start', () => {
    expect(ask(4_000, 150_000, 2_000)).toEqual([1_371_429, 11, 22]);
  });

  test('already there, exactly there, and one year away', () => {
    expect(ask(1_000, 2_000_000, 0)).toEqual([342_857, 100, 0]);
    expect(ask(3_500, 1_200_000, 0)).toEqual([1_200_000, 100, 0]);
    expect(ask(1_000, 330_000, 1_500)).toEqual([342_857, 96, 1]);
  });

  test('not at this rate: null, and no more years worked out than it takes to say so', () => {
    expect(ask(15_000, 0, 0)).toEqual([5_142_857, 0, null]);
    expect(ask(15_000, 0, 1_000)).toEqual([5_142_857, 0, null]);
    expect(yours({ spend: 15_000, have: 0, save: 0 }).years).toHaveLength(LIMIT + 1);
  });

  test('never says all of it while some is missing, or none while there is some', () => {
    expect(ask(3_500, 1_199_999, 0)).toEqual([1_200_000, 99, 1]);
    expect(ask(4_000, 5_000, 2_000)).toEqual([1_371_429, 1, 27]);
  });

  test('says of Alex’s figures what the page says of Alex', () => {
    const { enough, away } = yours({ spend: ALEX.spending / 12, have: ALEX.invested, save: ALEX.saving / 12 });
    expect(Math.round(enough)).toBe(AS_IS.enough);
    expect(ALEX.age + away!).toBe(STOPS_AT);
  });
});

describe('the drawings’ shapes', () => {
  const points: Point[] = [[0, 0], [0.5, 0.25], [1, 1]];

  test('a line runs up from the ground at 1000, and the shape under it past the ground', () => {
    expect(line(points)).toBe('M0 1000L500 750L1000 0');
    expect(under(points)).toBe('M0 1000L500 750L1000 0V3000H0Z');
  });

  test('its height between its points, and past the last', () => {
    expect([0, 0.25, 0.5, 0.75, 1, 1.2].map((x) => heightAt(points, x))).toEqual([0, 0.125, 0.25, 0.625, 1, 1]);
  });
});
