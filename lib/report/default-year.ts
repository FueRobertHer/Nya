// lib/report/default-year.ts
//
// The year an accountant's report opens on when its address names none
// (app/api/reports with `kind=year` and no `year`, from the report page,
// components/ReportsPage.tsx): last year, the tax year people most often
// report on, unless it has fewer than three months with transactions and this
// year has more (someone who started using Nya recently), and then this year
// so far. Chosen on the server, in the one request that makes the report, so
// the page never asks for one year and then another: the report it gets back
// says which year it is (its period), and the page's year and address follow
// that.
//
// EACH YEAR READ AS ITSELF. The report chosen is the one `year=` that year
// makes, so the address it is then given opens it again as it was. Last
// year's read holds this year's rows too, but a report is not built from a
// read for another period: where a read starts decides where a split, a group
// or a shared expense that crosses that day is placed, and what the read's
// notes count (lib/activity.ts finishActivity), and a SimpleFIN bank's
// history is said to be still importing from it (lib/report/read.ts). So each
// year is read on its own, both at once, so the wait is one read's, not two
// one after the other. This year's is used only when last year is short,
// which is when it can be chosen; otherwise it is never waited for, and its
// failing fails nothing.
//
// READ ONLY, as every report is: nothing here writes anything.

import type { Ctx } from '../containers';
import type { Report } from './build';
import { readReport } from './read';
import { dayIn, resolvePeriod, type Period } from './period';

/** Months with a transaction in them: a year still running counts those to come as none. */
const activeMonths = (r: Pick<Report, 'months'>) => r.months.filter((m) => m.transactions > 0).length;

/** Whether this year's report is the one to open on instead of last year's:
 *  last year has fewer than three months with transactions and this year has
 *  more. */
export function shouldPreferCurrentYear(prior: Pick<Report, 'months'>, current: Pick<Report, 'months'>): boolean {
  const priorActive = activeMonths(prior);
  return priorActive < 3 && activeMonths(current) > priorActive;
}

/** Last year and this year, on the person's calendar at `now`, or why they
 *  can't be read (a time zone whose today can't be). */
export function defaultYearPeriods(timeZone: string, now: number): { last: Period; current: Period } | { error: string } {
  const today = dayIn(now, timeZone);
  if (!today) return { error: 'Today’s date couldn’t be read in that time zone.' };
  const year = Number(today.slice(0, 4));
  const last = resolvePeriod({ kind: 'year', year: year - 1 }, timeZone, now);
  const current = resolvePeriod({ kind: 'year', year }, timeZone, now);
  if ('error' in last) return last;
  if ('error' in current) return current;
  return { last, current };
}

/** The report on the year chosen (see the header), in `currency` if given,
 *  else each year's own, as a report on that year chooses it. */
export async function readDefaultYearReport(
  ctx: Ctx,
  periods: { last: Period; current: Period },
  opts: { currency?: string | null; now?: number } = {}
): Promise<Report> {
  const lastRead = readReport(ctx, periods.last, opts);
  const currentRead = readReport(ctx, periods.current, opts);
  // Handled here too, so a failure of the read the answer may not need is
  // never an unhandled rejection; awaited below, it still throws.
  currentRead.catch(() => {});
  const last = await lastRead;
  if (activeMonths(last) >= 3) return last;
  const current = await currentRead;
  return shouldPreferCurrentYear(last, current) ? current : last;
}
