// "What would yours be?" (app/welcome/Yours.tsx): from what a visitor says
// they spend, have and save, by the rules Alex's plan uses. Enough is what 3.5%
// a year covers the spending from; what is there grows 5% a year after
// inflation, and a year's savings go in at the end of it.

export const DRAW = 0.035;
export const GROWTH = 0.05;
/** Past this many years the answer is only that it takes longer. */
export const LIMIT = 60;

/** A month's spending, what is invested, and a month's saving. */
export type Given = { spend: number; have: number; save: number };

export type Yours = {
  enough: number;
  /** What is invested, today and after each year, up to the first that is
   *  enough (or LIMIT + 1 years, when none is). */
  years: number[];
  /** About how many years until there is enough: 0 when there already is,
   *  null when it takes more than LIMIT. */
  away: number | null;
  /** How much of enough is there today, as a whole percent: 100 only once it
   *  all is, and 0 only while nothing is. */
  percent: number;
};

export function yours({ spend, have, save }: Given): Yours {
  const enough = (spend * 12) / DRAW;
  const years = [have];
  while (years[years.length - 1] < enough && years.length <= LIMIT) years.push(years[years.length - 1] * (1 + GROWTH) + save * 12);
  const last = years.length - 1;
  const percent = have >= enough ? 100 : Math.min(99, Math.max(have > 0 ? 1 : 0, Math.round((have / enough) * 100)));
  if (years[last] < enough) return { enough, years, away: null, percent };
  if (last === 0) return { enough, years, away: 0, percent };
  // Within the last year by a straight line, and never "about 0 years" while
  // it isn't there yet.
  const before = years[last - 1];
  return { enough, years, away: Math.max(1, Math.round(last - 1 + (enough - before) / (years[last] - before))), percent };
}
