// lib/format.ts
//
// Shared money formatting. Amounts carry a currency (Plaid's iso_currency_code,
// its unofficial code for a cryptocurrency, or a manual row's own), so format
// in that currency rather than assuming USD: a EUR or GBP charge should not
// render with a "$". A code Intl doesn't take (Plaid's unofficial codes can be
// longer than three letters) is written after the number, "12.50 DOGE", never
// as dollars. Only with no currency at all does it fall back to a plain "$":
// the common single-currency case, and account-level figures (net worth,
// balances) that don't yet surface a currency code.
//
// HIDING AMOUNTS (components/hide-amounts.ts). A person can hide every amount
// on their screen, to use Nya in public, on a shared screen or in a
// screenshot: each formatter here then writes the amount's figures as MASK,
// keeping its sign and its currency where they would be ("−$••••", "•••• €"),
// so the page keeps its shape and nothing of the size. Only the page in the
// browser ever turns it on (the switch in the header, remembered on the
// device). Where there is no browser it can't be turned on at all
// (setAmountsHidden), since there the flag would be the whole server
// process's: the read-only API, the downloads, emails and every route's
// answer always carry the figures. A page that must show them whatever the
// switch says (a report being printed) turns it off meanwhile.
//
// THE MINUS SIGN. An amount below zero is written with the true minus sign
// (MINUS, U+2212) before its currency's symbol, "−$1,240.50", as the design
// system writes numbers: the hyphen is a dash's width and sits too low. It is
// a rule of the screen only. What leaves Nya as data (the read-only API and
// the emails built from it, the downloads, an OFX statement's words) and any
// text read back keep the hyphen, through asciiMinus. Where a person types an
// amount, either is read.
//
// THE MASK is four dots whatever the amount's size, so it never says how
// large a hidden one is.

import { localDate } from './local-date';

// MADE ONCE. Intl's number formatters cost far more to make than to use, and
// a list writes hundreds of amounts at a time (a month of Activity's rows), so
// each one here is made once for its options and kept: the same options in the
// same locale write the same text, and a number's text depends on nothing
// else. Days are not kept so: a day's words depend on the time zone too, which
// can change while the page is open.
const numberFormats = new Map<string, Intl.NumberFormat>();
/** The Intl.NumberFormat the kept ones were made with. When another takes
 *  its place (a test faking a German browser, then putting the real one
 *  back), the kept ones are dropped and made anew with it. */
let madeWith = Intl.NumberFormat;

/** new Intl.NumberFormat(locale, options), made once for them. A code Intl
 *  refuses throws as ever, and nothing is kept. */
function numberFormat(locale: string | undefined, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  if (Intl.NumberFormat !== madeWith) {
    numberFormats.clear();
    madeWith = Intl.NumberFormat;
  }
  const key = `${locale ?? ''}|${JSON.stringify(options)}`;
  let f = numberFormats.get(key);
  if (f === undefined) {
    f = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, f);
  }
  return f;
}

/** What a hidden amount's figures are written as: four dots, whatever the
 *  amount's size. */
export const MASK = '••••';

/** The minus sign an amount on the screen is written with (U+2212). */
export const MINUS = '\u2212';

/** Text the formatters here wrote, with the hyphen for each minus sign
 *  (MINUS), for what leaves Nya as data or is read back: the read-only API,
 *  the emails, the downloads. */
export function asciiMinus(text: string): string {
  return text.replace(/\u2212/g, '-');
}

/** An amount written elsewhere (Intl's own, with the hyphen it writes for a
 *  minus) with the true minus sign, as the formatters here write one. Only
 *  for an amount's text, which holds no other hyphen. */
export function trueMinus(text: string): string {
  return text.replace(/-/g, MINUS);
}

/** Intl's parts with its minus sign (the hyphen) made the true one. */
const withMinus = <P extends { type: string; value: string }>(parts: P[]): P[] => parts.map((p) => (p.type === 'minusSign' ? { ...p, value: MINUS } : p));

let hidden = false;

/** Turns hiding amounts on or off for this page. Only the browser's switch
 *  (components/hide-amounts.ts) calls it, and only a browser's page can turn
 *  it on: on the server it stays off, whatever calls it. */
export function setAmountsHidden(on: boolean): void {
  if (on && typeof window === 'undefined') return;
  hidden = on;
}

/** Whether this page hides amounts now. */
export function amountsHidden(): boolean {
  return hidden;
}

/** How many decimal places an amount in the currency has: its minor unit, as
 *  Intl knows it (2 for USD and EUR, 0 for JPY, 3 for KWD), or 2 for a code
 *  Intl doesn't take. */
export function minorDigits(currency: string): number {
  try {
    return numberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** The amount rounded to the currency's minor unit (half away from zero). */
export function toMinorUnits(amount: number, currency: string): number {
  const scale = 10 ** minorDigits(currency);
  return (Math.sign(amount) * Math.round(Math.abs(amount) * scale)) / scale;
}

/** Whether a change of this amount would be written as zero in the
 *  currency (none named: in cents): a change line then says there was no
 *  change, rather than "+$0.00" in the color of a gain. */
export function roundsToNothing(amount: number, currency: string | null): boolean {
  return toMinorUnits(amount, currency || 'USD') === 0;
}

type Sign = 'auto' | 'always' | 'exceptZero';

const signOf = (n: number, sign: Sign) => (n < 0 ? MINUS : (n > 0 && sign !== 'auto') || (n === 0 && sign === 'always') ? '+' : '');

// The parts of a formatted number that tell its size, written once as MASK.
const FIGURES: ReadonlySet<string> = new Set(['integer', 'group', 'decimal', 'fraction', 'compact', 'exponentSeparator', 'exponentMinusSign', 'exponentInteger', 'nan', 'infinity', 'unknown']);

/**
 * An amount as it shows while amounts are hidden: the sign and the currency
 * where the formatters below write them, in this locale, and MASK for the
 * figures, the same whatever the size (a compact "K" or "M" says a size too).
 * The sign stays, as the color of money in and out already says it.
 */
export function hiddenMoney(amount: number, currency?: string | null, sign: Sign = 'auto'): string {
  const n = amount === 0 ? 0 : amount; // never "-0"
  if (currency) {
    try {
      let out = '';
      let masked = false;
      for (const p of withMinus(numberFormat(undefined, { style: 'currency', currency, signDisplay: sign }).formatToParts(n))) {
        if (!FIGURES.has(p.type)) out += p.value;
        else if (!masked) {
          out += MASK;
          masked = true;
        }
      }
      return out;
    } catch {
      return `${signOf(n, sign)}${MASK} ${currency}`;
    }
  }
  return `${signOf(n, sign)}$${MASK}`;
}

/** A figure written some other way than the formatters below (a holding's
 *  quantity, a rule's amount), as MASK while amounts are hidden. */
export function hiddenFigure(text: string): string {
  return hidden ? MASK : text;
}

/** A share quantity with locale grouping and up to three decimal places, or
 *  MASK while amounts are hidden. */
export function formatQuantity(quantity: number): string {
  return hidden ? MASK : quantity.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

// An amount in text written elsewhere (an answer from the server): a
// currency's symbol before the figures (with a code's letters, "CA$12.00",
// or an ISO code and a no-break space, "XAU 12.00"), a symbol after them
// ("12,50 €"), or a code after figures with a fraction ("12.50 DOGE", as
// formatMoney writes a code Intl refuses), never after a bare number
// ("12:00 UTC", "2026 IRS"). The figures end on a digit, so a full stop
// after an amount stays.
const AMOUNT_IN_TEXT =
  /[+\-\u2212]?(?:(?:[A-Z]{0,3}\p{Sc}|\b[A-Z]{3}\u00a0)[\s\u00a0\u202f]?\d(?:[\d,.\u00a0\u202f]*\d)?|\d(?:[\d,.\u00a0\u202f]*\d)?[\s\u00a0\u202f]?\p{Sc}|\d(?:[\d,.\u00a0\u202f]*\d)?[.,]\d+[\s\u00a0\u202f]?[A-Z]{3,10}\b)/gu;
const FIGURES_IN_TEXT = /\d(?:[\d,.\u00a0\u202f]*\d)?/u;

/** Text written elsewhere (an error a route answers with, which names a
 *  balance) with each amount in it MASK'd while amounts are hidden, and as
 *  it is otherwise. For text the formatters here didn't write. */
export function hideAmountsIn(text: string): string {
  return hidden ? text.replace(AMOUNT_IN_TEXT, (m) => m.replace(FIGURES_IN_TEXT, MASK)) : text;
}

// Figures as a file writes them: digits with the separators a bank's export
// uses ("1,234.56", "1.234,56", "1'234.56", "1 234,56"), and a date's, so
// "2026-09-01" is one mask, said as one "hidden".
const FIGURES_ANYWHERE = /\d(?:[\d,.'\/\-\u00a0\u202f]*\d)?/gu;

/** Text read from a file (a CSV line's cells), whose amounts carry no
 *  currency to tell them by, with every figure in it MASK'd while amounts
 *  are hidden (a date's too), and as it is otherwise. */
export function hideFiguresIn(text: string): string {
  return hidden ? text.replace(FIGURES_ANYWHERE, MASK) : text;
}

// A hidden amount as the formatters write it: its sign, and its symbol
// before MASK (with a code's letters, "CA$") or an ISO code and a no-break
// space; or MASK with its symbol or code after it ("•••• €", "•••• DOGE").
// Never a word's letters before it, nor a word after one with a symbol
// before it ("$•••• IRA contribution" keeps its IRA). Its sign is the true
// minus or the hyphen, as an amount from elsewhere may have.
const MASK_IN_TEXT = MASK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HIDDEN_IN_TEXT = new RegExp(
  `[+\\-\\u2212]?(?:(?:[A-Z]{0,3}\\p{Sc}[\\s\\u00a0\\u202f]?|\\b[A-Z]{3}\\u00a0)${MASK_IN_TEXT}|${MASK_IN_TEXT}(?:[\\s\\u00a0\\u202f]?(?:\\p{Sc}|[A-Z]{2,10}\\b))?)`,
  'gu'
);

/** Text that may hold hidden amounts, as a screen reader is to say it: each
 *  one as "hidden" ("Groceries hidden of hidden"), never a row of bullets. */
export function spoken(text: string): string {
  return text.includes(MASK) ? text.replace(HIDDEN_IN_TEXT, 'hidden') : text;
}

const plain = (abs: number) =>
  abs.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** The amount in a code Intl refused, the code after it: "−12.50 DOGE". */
function withCode(amount: number, currency: string, sign: string): string {
  return `${sign}${plain(Math.abs(amount))} ${currency}`;
}

export function formatMoney(amount: number, currency?: string | null): string {
  return hidden ? hiddenMoney(amount, currency) : fullMoney(amount, currency);
}

/** formatMoney's figures, whatever the switch says: only for what is
 *  measured here, never drawn (amountSamples). */
function fullMoney(amount: number, currency?: string | null): string {
  return joined(fullMoneyRuns(amount, currency));
}

/** A run of a written amount: its cents (the decimal separator and the
 *  figures after it, wherever the locale puts them: "1.234,56 €") or not. */
export type MoneyRun = { text: string; cents: boolean };

const joined = (runs: readonly MoneyRun[]) => runs.map((r) => r.text).join('');

/** Runs of a number's parts as Intl writes them, the cents marked. */
export function centsRuns(parts: readonly { type: string; value: string }[]): MoneyRun[] {
  const runs: MoneyRun[] = [];
  for (const p of parts) {
    const cents = p.type === 'decimal' || p.type === 'fraction';
    const last = runs[runs.length - 1];
    if (last && last.cents === cents) last.text += p.value;
    else runs.push({ text: p.value, cents });
  }
  return runs;
}

/** fullMoney's three ways (a currency Intl takes, one it refuses, none), as
 *  runs, which fullMoney joins. `plain` is toLocaleString with these
 *  options, which Intl's parts make up exactly. */
function fullMoneyRuns(amount: number, currency?: string | null): MoneyRun[] {
  const plainRuns = (abs: number) => centsRuns(numberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).formatToParts(abs));
  const sign = amount < 0 ? MINUS : '';
  if (currency) {
    let format: Intl.NumberFormat | null = null;
    try {
      format = numberFormat(undefined, { style: 'currency', currency });
    } catch {
      // A code Intl refuses: "−12.50 DOGE", as withCode writes it.
    }
    if (format) return centsRuns(withMinus(format.formatToParts(amount)));
    return merged([{ text: sign, cents: false }, ...plainRuns(Math.abs(amount)), { text: ` ${currency}`, cents: false }]);
  }
  return merged([{ text: `${sign}$`, cents: false }, ...plainRuns(Math.abs(amount))]);
}

/** Next runs of the same kind made one, and empty ones dropped. */
const merged = (runs: MoneyRun[]): MoneyRun[] => centsRuns(runs.filter((r) => r.text).map((r) => ({ type: r.cents ? 'fraction' : 'literal', value: r.text })));

/** formatMoney as runs, so a figure can draw its cents apart (Home's net
 *  worth). While amounts are hidden it is one run, the masked amount, with
 *  no cents to draw. */
export function moneyRuns(amount: number, currency?: string | null): MoneyRun[] {
  return hidden ? [{ text: hiddenMoney(amount, currency), cents: false }] : fullMoneyRuns(amount, currency);
}

/** With its sign shown: "+$12.00", "−¥3,200". `always` signs zero too
 *  ("+$0.00"); otherwise zero has none. */
export function signedMoney(amount: number, currency: string | null, opts: { always?: boolean } = {}): string {
  const n = amount === 0 ? 0 : amount; // never "-0"
  if (hidden) return hiddenMoney(n, currency, opts.always ? 'always' : 'exceptZero');
  const sign = n > 0 || (n === 0 && opts.always) ? '+' : n < 0 ? MINUS : '';
  if (currency) {
    try {
      return joinedParts(
        numberFormat(undefined, {
          style: 'currency',
          currency,
          signDisplay: opts.always ? 'always' : 'exceptZero',
        }).formatToParts(n)
      );
    } catch {
      return withCode(n, currency, sign);
    }
  }
  return `${sign}$${plain(Math.abs(n))}`;
}

/** Intl's parts as one text, with the true minus sign. */
const joinedParts = (parts: { type: string; value: string }[]) =>
  withMinus(parts)
    .map((p) => p.value)
    .join('');

// Compact form for a chart's axis only ($1.2K, €3.4M), where ticks must fit
// beside the plot: an amount a person reads (a label, a table's cell, a
// sentence) is written in full, never abbreviated.
export function compactMoney(amount: number, currency?: string | null): string {
  return hidden ? hiddenMoney(amount, currency) : fullCompact(amount, currency);
}

/** Compact form with an explicit sign (+$8.9K, −$1.2K, +$609, $0), for tight chart bar labels. */
export function signedCompactMoney(
  amount: number,
  currency?: string | null,
  opts: { always?: boolean; wholeUnderThousand?: boolean } = {}
): string {
  const n = amount === 0 ? 0 : amount;
  if (hidden) return hiddenMoney(n, currency, opts.always ? 'always' : 'exceptZero');
  const rounded = opts.wholeUnderThousand && Math.abs(n) < 1000 ? Math.round(n) : n;
  const clean = rounded === 0 ? 0 : rounded;
  if (clean < 0) return fullCompact(clean, currency);
  const body = fullCompact(clean, currency);
  return clean > 0 || (opts.always && !opts.wholeUnderThousand) ? `+${body}` : body;
}

/** compactMoney's figures, whatever the switch says: only for what is
 *  measured here, never drawn (amountSamples). */
function fullCompact(amount: number, currency?: string | null): string {
  if (currency) {
    try {
      return joinedParts(
        numberFormat(undefined, {
          style: 'currency',
          currency,
          notation: 'compact',
          minimumFractionDigits: 0,
          maximumFractionDigits: 1,
        }).formatToParts(amount)
      );
    } catch {
      // A code Intl refuses: the compact number, the code after it.
      const compact = numberFormat(undefined, {
        notation: 'compact',
        minimumFractionDigits: 0,
        maximumFractionDigits: 1,
      }).format(Math.abs(amount));
      return `${amount < 0 ? MINUS : ''}${compact} ${currency}`;
    }
  }
  const abs = Math.abs(amount);
  const sign = amount < 0 ? MINUS : '';
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${Math.round(abs)}`;
}

/**
 * An exchange rate as a person reads it: "1 USD = 0.86573 EUR", to five
 * significant figures, for showing only (lib/fx/rates.ts converts with the
 * exact rate, never this). A rate is not an amount of the person's money (the
 * ECB's are public, and a rate of their own is a price), so it shows while
 * amounts are hidden: it is not one of the hide-amounts scan's formatters
 * (test/amount-sources.ts FORMATTERS), and test/hide-amounts.test.tsx holds
 * it to that.
 */
export function formatRate(rate: number, from: string, to: string): string {
  return `1 ${from} = ${numberFormat(undefined, { maximumSignificantDigits: 5 }).format(rate)} ${to}`;
}

/** A fraction as a percentage to a tenth, signed: "+9.2%", "−1.4%", and
 *  "0.0%" once it rounds to nothing. A share, not an amount of the person's
 *  money (Accounts > Investments' rates and total returns), so it shows while
 *  amounts are hidden, as formatRate's rate does. */
export function signedPercent(fraction: number): string {
  const text = `${Math.abs(fraction * 100).toFixed(1)}%`;
  if (text === '0.0%') return text;
  return `${fraction > 0 ? '+' : MINUS}${text}`;
}

/** A currency's name for many of it, in English as the app's words are:
 *  "US dollars", "Canadian dollars", "Euros"; the code itself where Intl has
 *  no name. Words, not an amount: no figure is written. */
export function currencyPlural(code: string): string {
  try {
    const part = numberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'name' })
      .formatToParts(2)
      .find((p) => p.type === 'currency');
    return part ? part.value.charAt(0).toUpperCase() + part.value.slice(1) : code;
  } catch {
    return code;
  }
}

/**
 * A day (YYYY-MM-DD, a calendar day as the bank or the person gives it) as a
 * person reads it: "Today" and "Yesterday", then "Aug 7" within the current
 * year and "Aug 7, 2025" outside it. Which day is today is the person's own,
 * in their time zone (the browser's), never UTC's; `now` is for tests. Mid
 * sentence (`sentence`) it says "today" and "yesterday". For the screen only:
 * a file, an answer of the API or an attribute a program reads keeps the
 * ISO day.
 */
export function formatDay(iso: string, opts: DayOptions = {}): string {
  return dayWords(iso, opts, false);
}

/** formatDay's words, with the year named even within the current one when
 *  `year` is set. */
function dayWords(iso: string, opts: DayOptions, year: boolean): string {
  const now = new Date(opts.now ?? Date.now());
  const day = iso.slice(0, 10);
  const today = localDate(now);
  if (day === today) return opts.sentence ? 'today' : 'Today';
  if (day === localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return opts.sentence ? 'yesterday' : 'Yesterday';
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    ...(opts.weekday ? { weekday: opts.weekday } : {}),
    month: 'short',
    day: 'numeric',
    ...(year || day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
  });
}

/**
 * The days from `from` to `to` (YYYY-MM-DD each), said as formatDay says a
 * day: "Aug 7 to Nov 3", "Aug 7, 2024 to Nov 3, 2024", and one day alone
 * when they are the same. When the two fall in different years, each names
 * its own, "Nov 16, 2025 to Nov 3, 2026": formatDay leaves the current year
 * off, and "Nov 16, 2025 to Nov 3" would read as though both were in 2025.
 * "today" and "yesterday" stay as they are, since they name their day whole.
 */
export function formatDaySpan(from: string, to: string, opts: DayOptions = {}): string {
  const [a, b] = [from.slice(0, 10), to.slice(0, 10)];
  if (a === b) return formatDay(a, opts);
  const both = a.slice(0, 4) !== b.slice(0, 4);
  return `${dayWords(a, opts, both)} to ${dayWords(b, { ...opts, sentence: true }, both)}`;
}

/** How formatDay says a day: `now` for tests; `sentence` for the middle of
 *  one ("today"); `weekday` for a day's heading, which names it before any
 *  other day than today and yesterday ("Sat, Oct 24"). */
export type DayOptions = { now?: Date | number; sentence?: boolean; weekday?: 'short' | 'long' };

/**
 * The day an instant (an ISO time: when something was saved, imported or
 * ended) fell on in the person's own time zone, said as formatDay says a
 * day: "Today", "Yesterday", "Aug 7", "Aug 7, 2025". Not its UTC day, which
 * is already tomorrow from a US evening on. A bare YYYY-MM-DD is a calendar
 * day, said as it is. Null when it is neither.
 */
export function formatInstantDay(iso: string, opts: DayOptions = {}): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return formatDay(iso, opts);
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : formatDay(localDate(d), opts);
}

/** A day formatDay wrote mid sentence, after "on": "on Aug 7", but "today"
 *  and "yesterday" alone, so a sentence never says "on today". */
export function onDay(day: string): string {
  return day === 'today' || day === 'yesterday' ? day : `on ${day}`;
}

/**
 * Amounts as wide as the widest each short form writes in `currency` in this
 * locale (formatMoney's under ten, compactMoney's at each size), with 8s for
 * figures: nobody's amount, the same whatever the switch says. For a layout
 * that must not move with an amount's size, nor with whether amounts are
 * hidden (a chart's labels, cut to fit beside the room their amounts take,
 * would otherwise say how long a hidden figure is). Measured, never drawn.
 */
export function amountSamples(currency?: string | null): string[] {
  return [fullMoney(8.88, currency), ...[888, 888_888, 888_888_888, 888_888_888_888].map((n) => fullCompact(n, currency))];
}

// The most common currency across a set of amounts, used to label summed
// figures (totals, budgets) with a single symbol. Null when nothing carries a
// currency. A total adds up only the amounts in this one and says what it
// left out (lib/spending.ts); only net worth converts, once the person has
// chosen a home currency (lib/fx/net-worth.ts), and every other caller over
// balances is listed in test/currency-callers.test.ts with its reason.
export function dominantCurrency(
  items: { iso_currency_code: string | null }[]
): string | null {
  const counts: Record<string, number> = {};
  for (const it of items) {
    const c = it.iso_currency_code;
    if (c) counts[c] = (counts[c] ?? 0) + 1;
  }
  let best: string | null = null;
  for (const [c, n] of Object.entries(counts)) {
    if (best === null || n > counts[best]) best = c;
  }
  return best;
}

/**
 * A number that is nobody's amount, grouped as the locale groups it
 * ("1,470"): a count of things, or a bound the app sets on what a field
 * takes. The same whatever the switch says. The scan of the source
 * (test/amount-sources.ts) takes a number written by toLocaleString, with
 * nothing beside it to say what it is, for an amount written past the
 * formatters, so one that is none is written through this instead.
 */
export function plainNumber(n: number): string {
  return n.toLocaleString();
}

/**
 * An amount as a form's field holds it to be edited: its figures alone, to
 * `places` decimals ("1234.50"), with no symbol or grouping. Written whatever
 * the switch says, as the person's own figure in their own field, which the
 * CSS hook covers with one mask while amounts are hidden (app/globals.css,
 * "Hide amounts"). Never for text drawn on a page, where it would show: the
 * scan of the source reports any that is.
 */
export function fieldAmount(amount: number, places = 2): string {
  return amount.toFixed(places);
}

/**
 * An empty amount field's example: zero, to the currency's own `places`
 * ("0.00", "0" for yen, "0.000" for dinars). No figure of anyone's, the same
 * whatever the switch says, so it is written as text, never as an amount nor
 * as a field's figures (test/amount-sources.ts), as a placeholder may be.
 */
export function zeroExample(places: number): string {
  return places > 0 ? `0.${'0'.repeat(places)}` : '0';
}
