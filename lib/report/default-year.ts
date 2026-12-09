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
// ONE READ. Last year's read (lib/report/read.ts readReportInput) reads the
// rows from its January 1 on, this year's too, so both years are built from
// it, as year over year's are (lib/report/year-over-year-read.ts); what was
// worked out from where the read starts is said again for this year
// (reportInputFor).
//
// READ ONLY, as every report is: nothing here writes anything.

import type { Ctx } from '../containers';
import { buildReport, type Report } from './build';
import { readReportInput, reportInputFor } from './read';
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
  const { input } = await readReportInput(ctx, periods.last, opts);
  const last = buildReport(input);
  if (activeMonths(last) >= 3) return last;
  const current = buildReport(reportInputFor(input, periods.current));
  return shouldPreferCurrentYear(last, current) ? current : last;
}
