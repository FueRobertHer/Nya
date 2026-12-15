import { describe, expect, test } from 'bun:test';
import { asciiMinus, compactMoney, formatDay, formatDaySpan, formatMoney, hiddenMoney, MASK, MINUS, signedCompactMoney, signedMoney, signedPercent, spoken, trueMinus } from '@/lib/format';
import { wholeMoney } from '@/components/plan-text';

// Numbers, money and dates as the design system writes them on the screen
// (lib/format.ts): the true minus sign before the currency's symbol, one
// mask of four dots whatever the size, and days as "Today", "Yesterday",
// "Aug 7" or "Aug 7, 2025".

describe('the minus sign', () => {
  test('is the true minus (U+2212), before the currency symbol, in every formatter', () => {
    expect(MINUS).toBe('−');
    expect(formatMoney(-1240.5, 'USD')).toBe('−$1,240.50');
    expect(formatMoney(-1240.5)).toBe('−$1,240.50');
    expect(formatMoney(-12.5, 'DOGE')).toBe('−12.50 DOGE');
    expect(signedMoney(-3200, 'JPY')).toBe('−¥3,200');
    expect(signedMoney(-5, null)).toBe('−$5.00');
    expect(signedMoney(5, 'USD', { always: true })).toBe('+$5.00');
    expect(compactMoney(-1234, 'USD')).toBe('−$1.2K');
    expect(wholeMoney(-1240.6, 'USD')).toBe('−$1,241');
    for (const s of [formatMoney(-1, 'EUR'), signedMoney(-1, 'GBP'), compactMoney(-5_000_000), wholeMoney(-3, null)]) expect(s).not.toContain('-');
  });

  test('signedCompactMoney with wholeUnderThousand rounds sub-1000 nets to whole units without trailing .0 or + on zero', () => {
    const opts = { always: true, wholeUnderThousand: true } as const;
    expect(signedCompactMoney(608.69, 'USD', opts)).toBe('+$609');
    expect(signedCompactMoney(-608.69, 'USD', opts)).toBe('−$609');
    expect(signedCompactMoney(609, 'USD', opts)).toBe('+$609');
    expect(signedCompactMoney(999.6, 'USD', opts)).toBe('+$1K');
    expect(signedCompactMoney(1234, 'USD', opts)).toBe('+$1.2K');
    expect(signedCompactMoney(-0.3, 'USD', opts)).toBe('$0');
    expect(signedCompactMoney(0.2, 'USD', opts)).toBe('$0');
    expect(signedCompactMoney(0, 'USD', opts)).toBe('$0');
    expect(signedCompactMoney(608.69, 'JPY', opts)).toBe('+¥609');
    expect(signedCompactMoney(608.69, 'KWD', opts)).not.toMatch(/\.0\b/);
    expect(signedCompactMoney(608.69, 'KWD', opts)).toContain('609');
  });

  test('a share is signed the same way, with none once it rounds to nothing', () => {
    expect(signedPercent(0.092)).toBe('+9.2%');
    expect(signedPercent(-0.014)).toBe('−1.4%');
    expect(signedPercent(1.275)).toBe('+127.5%');
    expect(signedPercent(0.0004)).toBe('0.0%');
    expect(signedPercent(-0.0004)).toBe('0.0%');
  });

  test('hidden, the sign stays and is the true minus too', () => {
    expect(hiddenMoney(-5, 'USD')).toBe(`−$${MASK}`);
    expect(hiddenMoney(-5, null)).toBe(`−$${MASK}`);
    expect(hiddenMoney(-5, 'DOGE')).toBe(`−${MASK} DOGE`);
  });

  test('what leaves Nya as data has the hyphen back; text written elsewhere takes the true one', () => {
    expect(asciiMinus(`Changed by ${formatMoney(-80, 'USD')} a month, and ${formatMoney(-12.5, 'DOGE')}.`)).toBe('Changed by -$80.00 a month, and -12.50 DOGE.');
    expect(asciiMinus('No amount here.')).toBe('No amount here.');
    expect(trueMinus('-$12.00')).toBe('−$12.00');
  });
});

describe('the mask', () => {
  test('is four dots, whatever the size', () => {
    expect(MASK).toBe('••••');
    for (const n of [1, 1_000, 1_000_000_000]) expect(hiddenMoney(n, 'USD')).toBe('$••••');
  });

  test('a screen reader hears "hidden" for each, whichever minus it carries', () => {
    expect(spoken(`Spent −$${MASK}, -$${MASK} and ${MASK} DOGE`)).toBe('Spent hidden, hidden and hidden');
  });
});

describe('a day', () => {
  // Noon on Thursday, October 29, 2026, in the person's own time zone.
  const now = new Date(2026, 9, 29, 12);

  test('"Today" and "Yesterday" in the person\'s time zone, then the day, with its year outside this one', () => {
    expect(formatDay('2026-10-29', { now })).toBe('Today');
    expect(formatDay('2026-10-28', { now })).toBe('Yesterday');
    expect(formatDay('2026-10-27', { now })).toBe(new Date(2026, 9, 27).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    expect(formatDay('2026-08-07', { now })).toBe(new Date(2026, 7, 7).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    expect(formatDay('2025-08-07', { now })).toBe(new Date(2025, 7, 7).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }));
    expect(formatDay('2026-11-03', { now })).toBe(new Date(2026, 10, 3).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  });

  test('mid sentence in lower case; yesterday across a year is still yesterday', () => {
    expect(formatDay('2026-10-29', { now, sentence: true })).toBe('today');
    expect(formatDay('2026-10-28', { now, sentence: true })).toBe('yesterday');
    expect(formatDay('2025-12-31', { now: new Date(2026, 0, 1, 0, 30) })).toBe('Yesterday');
  });
});

describe('a span of days', () => {
  // As above: Thursday, October 29, 2026.
  const now = new Date(2026, 9, 29, 12);
  const said = (y: number, m: number, d: number, year: boolean) =>
    new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });

  test('within one year, each day as formatDay says it', () => {
    expect(formatDaySpan('2026-08-07', '2026-10-03', { now })).toBe(`${said(2026, 8, 7, false)} to ${said(2026, 10, 3, false)}`);
    expect(formatDaySpan('2024-08-07', '2024-11-03', { now })).toBe(`${said(2024, 8, 7, true)} to ${said(2024, 11, 3, true)}`);
    expect(formatDaySpan('2026-08-07', '2026-08-07', { now })).toBe(said(2026, 8, 7, false));
  });

  test('across a new year, both days name their year, this one too', () => {
    expect(formatDaySpan('2025-11-16', '2026-10-03', { now })).toBe(`${said(2025, 11, 16, true)} to ${said(2026, 10, 3, true)}`);
    expect(formatDaySpan('2025-12-31', '2026-01-02', { now, sentence: true })).toBe(`${said(2025, 12, 31, true)} to ${said(2026, 1, 2, true)}`);
    expect(formatDaySpan('2024-11-16', '2025-01-02', { now })).toBe(`${said(2024, 11, 16, true)} to ${said(2025, 1, 2, true)}`);
  });

  test('today and yesterday stay words, and the end is mid sentence', () => {
    expect(formatDaySpan('2025-11-16', '2026-10-29', { now })).toBe(`${said(2025, 11, 16, true)} to today`);
    expect(formatDaySpan('2026-10-28', '2026-10-29', { now })).toBe('Yesterday to today');
    expect(formatDaySpan('2026-10-28', '2026-10-29', { now, sentence: true })).toBe('yesterday to today');
    expect(formatDaySpan('2026-10-29', '2026-10-29', { now, sentence: true })).toBe('today');
  });
});

describe('the number formatters, each made once', () => {
  /** `fn` run with Intl.NumberFormat as `make` makes it of the real one,
   *  put back after. */
  function withNumberFormat<T>(make: (real: typeof Intl.NumberFormat) => typeof Intl.NumberFormat, fn: () => T): T {
    const real = Intl.NumberFormat;
    Intl.NumberFormat = make(real);
    try {
      return fn();
    } finally {
      Intl.NumberFormat = real;
    }
  }
  /** A browser in German: a formatter given no locale writes German. */
  const german = (real: typeof Intl.NumberFormat) =>
    class extends real {
      constructor(locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
        super(locales ?? 'de-DE', options);
      }
    } as unknown as typeof Intl.NumberFormat;

  test('a stand-in Intl.NumberFormat is used while it is in place, and nothing it made is kept after', () => {
    // Intl's own text for a currency, in German and here.
    const inGerman = (currency: string) => new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(1234.5);
    const here = (currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(1234.5);
    expect(inGerman('EUR')).not.toBe(here('EUR'));
    // Made before the stand-in: it doesn't hide it.
    expect(formatMoney(1234.5, 'EUR')).toBe(here('EUR'));
    expect(withNumberFormat(german, () => formatMoney(1234.5, 'EUR'))).toBe(inGerman('EUR'));
    expect(formatMoney(1234.5, 'EUR')).toBe(here('EUR'));
    // First made by the stand-in: it doesn't outlive it.
    expect(withNumberFormat(german, () => formatMoney(1234.5, 'NOK'))).toBe(inGerman('NOK'));
    expect(formatMoney(1234.5, 'NOK')).toBe(here('NOK'));
  });

  test('one formatter for the same options; a code Intl refuses is tried again each time, and still written with its code', () => {
    const made: unknown[] = [];
    const counted = (real: typeof Intl.NumberFormat) =>
      class extends real {
        constructor(locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
          made.push(options?.currency);
          super(locales, options);
        }
      } as unknown as typeof Intl.NumberFormat;
    const written = withNumberFormat(counted, () => [1, 2, 3].flatMap((n) => [formatMoney(n, 'USD'), formatMoney(-n, 'DOGE')]));
    expect(written).toEqual(['$1.00', '−1.00 DOGE', '$2.00', '−2.00 DOGE', '$3.00', '−3.00 DOGE']);
    expect(made.filter((c) => c === 'USD')).toHaveLength(1);
    expect(made.filter((c) => c === 'DOGE')).toHaveLength(3);
  });
});
