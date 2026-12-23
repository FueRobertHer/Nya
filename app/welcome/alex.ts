// Alex, the example the home page draws: the demo's single account
// (lib/demo-seed/profiles.ts), with its simulated balances. The figures drawn
// are Nya's own engine's (figures.json, made by scripts/home-figures.ts;
// test/home-figures.test.ts holds the two together).

import figures from './figures.json';

/** What the demo shows for Alex on the day the page's screens were taken: a
 *  year's spending and saving, and what is invested. */
export const ALEX = { age: 31, spending: 41_175.37, saving: 66_263, invested: 212_450 };

/** Where the drawing of Alex's past starts, with nothing invested. */
export const PAST_FROM = 23;

/** The changes a visitor can make to Alex's life. A set of them is a mask, a
 *  bit for each in this order. */
export const CHANGES: { label: string; spending?: number; yearOff?: number; child?: { at: number; yearly: number } }[] = [
  { label: 'Spend $300 less a month', spending: -3_600 },
  { label: 'Take a year off at 35', yearOff: 35 },
  { label: 'Pay $600 more a month in rent', spending: 7_200 },
  { label: 'Have a child at 34, at $14,000 a year', child: { at: 34, yearly: 14_000 } },
];

/** Alex's plan with some of the changes made: enough, the age it is reached,
 *  and what is invested each year from today. */
export type Life = { enough: number; age: number; path: number[] };

/** One year's hardest month to stop in: how many years the money lasted (null
 *  when it was still there at 95), and each year's balance, in thousands. */
export type Start = { year: number; month: number; out: number | null; balances: number[] };

/** Every month on file with the years to 95 after it, as one to stop in: how
 *  many there are, how many lasted, and a line for each year. */
export type Replay = { total: number; lasted: number; starts: Start[] };

export type Figures = {
  /** What was invested each month from PAST_FROM to today. */
  past: number[];
  /** By mask of CHANGES. */
  lives: Life[];
  /** By the age Alex stops at. */
  replays: Record<string, Replay>;
};

export const FIGURES: Figures = figures;

/** Alex as things are. */
export const AS_IS = FIGURES.lives[0];

/** The age the replay on the page stops at: the one Alex has enough at. */
export const STOPS_AT = 41;
/** Where every replay ends. */
export const REPLAY_TO = 95;
