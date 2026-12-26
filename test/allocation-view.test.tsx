import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import AllocationCard, {
  useAllocation,
  AllocationHistoryChart,
  seriesAccountsOf,
  type HistoryAccount,
  type HistoryAnswer,
  AllocationNotes,
  BucketView,
  ClassView,
  DriftSection,
  HistoryBody,
  MixSection,
  ShareTable,
  dayMixText,
  dayShares,
  readSplit,
  type AllocationState,
} from '@/components/AllocationCard';
import { CLASS_COLORS, leadText, mixBasisText, mixLeftOutText, mixText, noMixText, pointsText, tenthPct } from '@/components/allocation-text';
import { AssumptionsForm } from '@/components/PlanForms';
import { allocate, planMix, shares, type AllocAccount, type AllocHolding, type AllocInstitution } from '@/lib/allocation/allocation';
import { CLASS_NAMES, SLOTS } from '@/lib/allocation/classes';
import { EMPTY_SETTINGS, type AllocationSettings } from '@/lib/allocation/settings';
import type { SeriesDay } from '@/lib/allocation/series';
import { DEFAULT_PLAN, type FirePlan } from '@/lib/fire/plan';
import { wholeMoney } from '@/components/plan-text';
import { initialListState } from '@/lib/whole-list-store';
import { planOf } from '@/lib/fire/plan-v2';
import { leftOutOf, type LeaveOut } from '@/lib/fire/child-accounts';

// Days are said as the design system says them (lib/format.ts formatDay):
// without their year in this one, on a today held still.
beforeAll(() => setSystemTime(new Date('2026-10-29T12:00:00')));
afterAll(() => setSystemTime());

// The Allocation section of the Plan tab, rendered: the unclassified share
// shown plainly and never folded into a class, what is left out named, the
// as-of line, and the plan's mix changed only on the person's word.

const noop = () => {};
const money = (n: number) => wholeMoney(n, 'USD');
const plan = (over: Partial<FirePlan> = {}): FirePlan => ({ ...DEFAULT_PLAN, ...over });
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    // A tag closing before punctuation leaves a space in front of it.
    .replace(/ ([.,:;])/g, '$1');
const acct = (account_id: string, over: Partial<AllocAccount> = {}): AllocAccount => ({ account_id, name: account_id, type: 'investment', subtype: 'brokerage', balance: 0, currency: 'USD', ...over });
const inst = (name: string, accounts: AllocAccount[], over: Partial<AllocInstitution> = {}): AllocInstitution => ({ name, error: false, staleAsOf: null, missing: 0, accounts, ...over });
const hold = (account_id: string, ticker: string | null, value: number | null, over: Partial<AllocHolding> = {}): AllocHolding => ({ account_id, ticker, name: ticker ?? 'Unknown', security_type: 'etf', is_cash_equivalent: false, value, ...over });

const institutions = [
  inst('Vanguard', [acct('brk', { name: 'Brokerage', balance: 100_000 }), acct('k', { name: '401(k)', subtype: '401k', balance: 50_000 })]),
  inst('Manual accounts', [acct('manual_1', { name: 'Old pension', subtype: null, balance: 10_000 })], { item_id: null }),
];
const holdings = [
  hold('brk', 'VTI', 50_000),
  hold('brk', 'VXUS', 22_000),
  hold('brk', 'BND', 20_000),
  hold('brk', 'VMFXX', 8_000, { security_type: 'mutual fund', name: 'Vanguard Federal Money Market Fund' }),
  hold('k', 'VFIFX', 50_000, { security_type: 'mutual fund', name: 'Vanguard Target Retirement 2050 Fund' }),
];
const alloc = (settings: AllocationSettings | null = null) => allocate({ institutions, holdings, settings, currency: 'USD' });

describe('the allocation by class', () => {
  // The screen review: "Unclassified: a fund whose mix Nya doesn't know…"
  // under each of six holdings.
  test("holdings unclassified for one reason say it once, over the list, and only of the holdings", () => {
    const funds = allocate({
      institutions,
      holdings: [
        ...holdings,
        hold('brk', 'FFFHX', 30_000, { security_type: 'mutual fund', name: 'Fidelity Freedom 2050 Fund' }),
        hold('k', 'TRRMX', 20_000, { security_type: 'mutual fund', name: 'T. Rowe Price Retirement 2050 Fund' }),
      ],
      settings: null,
      currency: 'USD',
    });
    const html = renderToStaticMarkup(<ClassView alloc={funds} money={money} editable settings={EMPTY_SETTINGS} open={noop} />);
    const t = text(html);
    const WHY = "a fund whose mix Nya doesn't know (a target-date fund, whose mix moves every year, or an actively managed one, say)";
    expect(t).toContain(`For each holding here: ${WHY}.`);
    // Once in the list (each holding's own table, opened on purpose, says each).
    const list = text(html.slice(0, html.indexOf('<details class="plan-table-view">')));
    expect(list.split(WHY).length - 1).toBe(1);
    expect(t).toContain('VFIFX $50,000 Vanguard Target Retirement 2050 Fund. In 401(k).');
    // The manual account in the same list keeps its own reason.
    expect(t).toContain('Old pension $10,000 Old pension is an account you track by hand, with no positions to go by.');
    // How each holding is classified still says each one's in full.
    expect(t).toContain("FFFHX $30,000 Unclassified: a fund whose mix Nya doesn't know");
  });

  test('holdings unclassified for different reasons say a few words each, and each reason in full once, behind Why unclassified?', () => {
    const mixed = allocate({
      institutions,
      holdings: [...holdings, hold('brk', 'TQQQ', 5_000, { security_type: 'etf', name: 'ProShares UltraPro QQQ' })],
      settings: null,
      currency: 'USD',
    });
    const html = renderToStaticMarkup(<ClassView alloc={mixed} money={money} editable settings={EMPTY_SETTINGS} open={noop} />);
    const t = text(html);
    expect(t).not.toContain('For each holding here');
    expect(t).toContain('VFIFX $50,000 Vanguard Target Retirement 2050 Fund. Mix not known. In 401(k).');
    expect(t).toContain('TQQQ $5,000 ProShares UltraPro QQQ. Leveraged or inverse. In Brokerage.');
    const why = text(html.slice(html.indexOf('<summary>Why unclassified?</summary>')));
    expect(why).toContain("Mix not known: a fund whose mix Nya doesn't know");
    expect(why).toContain('Leveraged or inverse: a leveraged or inverse fund');
  });

  // The screen review: "NH PORTFOLIO 1055 (FIDELITY INDEX)".
  test("a holding with no ticker is named readably, its broker's capitals made words", () => {
    const nh = allocate({
      institutions: [inst('Fidelity', [acct('nh', { name: 'NH 529', subtype: '529', balance: 9_055 })])],
      holdings: [hold('nh', null, 9_055, { security_type: 'mutual fund', name: 'NH PORTFOLIO 1055 (FIDELITY INDEX)' })],
      settings: null,
      currency: 'USD',
    });
    const t = text(renderToStaticMarkup(<ClassView alloc={nh} money={money} editable settings={EMPTY_SETTINGS} open={noop} />));
    expect(t).toContain('NH Portfolio 1055 (Fidelity Index) $9,055');
    expect(t).not.toContain('PORTFOLIO');
  });

  test('shows every class held with its amount and share, the unclassified share plainly, and a way to classify it', () => {
    const t = text(renderToStaticMarkup(<ClassView alloc={alloc()} money={money} editable settings={EMPTY_SETTINGS} open={noop} />));
    expect(t).toContain('US stocks $50,000 31%');
    // 37.5% by the largest remainder, which gave the tie to bonds.
    expect(t).toContain('Unclassified $60,000 37%');
    expect(t).toContain('Unclassified: $60,000');
    expect(t).toContain("VFIFX $50,000 Vanguard Target Retirement 2050 Fund. Unclassified: a fund whose mix Nya doesn't know (a target-date fund, whose mix moves every year, or an actively managed one, say)");
    expect(t).not.toContain('balanced');
    expect(t).toContain('Old pension $10,000 Old pension is an account you track by hand, with no positions to go by.');
    expect(t).toContain('Classify');
    // Every holding, and how it is classified.
    expect(t).toContain("VTI $50,000 100% US stocks, from Nya's list of index funds.");
    expect(t).toContain('VMFXX $8,000 Cash: a cash or money market position.');
  });

  test('an account its institution lists no positions for can be classified; one whose positions didn’t come can’t, and its split isn’t applied', () => {
    const split = { ...EMPTY_SETTINGS, accounts: [{ account_id: 'k', split: { cash: 100 } }] };
    const listedNone = allocate({ institutions: [inst('Fidelity', [acct('k', { name: '401(k)', balance: 30_000 })], { item_id: 'i' })], holdings: [], settings: null, currency: 'USD' });
    const t = text(renderToStaticMarkup(<ClassView alloc={listedNone} money={money} editable settings={EMPTY_SETTINGS} open={noop} />));
    expect(t).toContain('401(k) $30,000 Fidelity lists no positions for 401(k).');
    expect(t).toContain('Classify');
    // The holdings call failed for it (/api/net-worth's holdings_unanswered).
    const failed = allocate({
      institutions: [inst('Fidelity', [acct('k', { name: '401(k)', balance: 30_000, positionsFailed: true })], { item_id: 'i' })],
      holdings: [],
      settings: split,
      currency: 'USD',
    });
    expect(failed.classes).toMatchObject({ unclassified: 30_000, cash: 0 });
    expect(failed.gaps).toEqual([expect.objectContaining({ kind: 'no-answer', amount: 30_000, split: null })]);
    const html = renderToStaticMarkup(<ClassView alloc={failed} money={money} editable settings={split} open={noop} />);
    expect(text(html)).toContain("401(k) $30,000 No positions came from Fidelity for 401(k) this time, so what it holds isn't known.");
    expect(html).not.toContain('aria-label="Classify 401(k)"');
  });

  test('Classify is offered only for a security whose ticker or name a save takes', () => {
    const long = 'L'.repeat(41);
    const a = allocate({
      institutions: [inst('X', [acct('s', { balance: 300 })])],
      holdings: [hold('s', long, 100, { security_type: 'mutual fund', name: 'A fund' }), hold('s', 'T 2.5 05/15/30', 100, { security_type: 'mutual fund' }), hold('s', 'OK', 100, { security_type: 'mutual fund' })],
      settings: null,
      currency: 'USD',
    });
    const html = renderToStaticMarkup(<ClassView alloc={a} money={money} editable settings={EMPTY_SETTINGS} open={noop} />);
    expect(html).not.toContain(`aria-label="Classify ${long}"`);
    expect(text(html)).toContain("It can't be classified by hand: a ticker is 1 to 40 characters, with no control characters.");
    // A bond's ticker with spaces is one a save takes.
    expect(html).toContain('aria-label="Classify T 2.5 05/15/30"');
    expect(html).toContain('aria-label="Classify OK"');
  });

  test('a leveraged or inverse fund is unclassified, and says why', () => {
    const a = allocate({ institutions: [inst('X', [acct('s', { balance: 100 })])], holdings: [hold('s', 'SQQQ', 100, { security_type: 'equity', name: 'ProShares UltraPro Short QQQ' })], settings: null, currency: 'USD' });
    const t = text(renderToStaticMarkup(<ClassView alloc={a} money={money} editable settings={EMPTY_SETTINGS} open={noop} />));
    expect(t).toContain('Unclassified $100 100%');
    expect(t).toContain("Unclassified: a leveraged or inverse fund, which moves by a multiple of what it tracks, or against it, so it isn't counted as what it tracks.");
  });

  test('a split the person set classifies it, and says so', () => {
    const mine = { ...EMPTY_SETTINGS, funds: [{ ticker: 'VFIFX', split: { 'us-stocks': 54, 'intl-stocks': 36, bonds: 10 } }], accounts: [{ account_id: 'manual_1', split: { bonds: 100 } }] };
    const t = text(renderToStaticMarkup(<ClassView alloc={alloc(mine)} money={money} editable settings={mine} open={noop} />));
    expect(t).not.toContain('Unclassified $');
    expect(t).toContain('VFIFX $50,000 54% US stocks, 36% international stocks, 10% bonds, as you set it.');
    expect(t).toContain('classified as you set it: 100% bonds');
  });

  test('the bar and the rows: a key beside every name, money owed named, never drawn', () => {
    const a = allocate({ institutions: [inst('X', [acct('m', { balance: 100_000 })])], holdings: [hold('m', 'VTI', 120_000), hold('m', 'CUR:USD', -20_000, { security_type: 'cash' })], settings: null, currency: 'USD' });
    const html = renderToStaticMarkup(<ShareTable caption="By asset class" totals={a.classes} order={SLOTS} colors={CLASS_COLORS} label={(s) => CLASS_NAMES[s]} money={money} />);
    const t = text(html);
    expect(html).toContain('<caption class="visually-hidden">By asset class</caption>');
    expect(t).toContain('US stocks $120,000 120%');
    expect(t).toContain('Cash −$20,000 -20%');
    expect(t).toContain('Cash is below zero (−$20,000): money owed');
    // One segment, US stocks: the negative cash isn't a part of the bar.
    expect([...html.matchAll(/class="alloc-seg"/g)].length).toBe(1);
    expect(html.match(/class="alloc-swatch"/g)!.length).toBe(2);
  });

  test('what is left out or can’t be seen is named, one sentence each', () => {
    const a = allocate({
      institutions: [
        inst('Vanguard', [acct('us', { balance: 10_000 })], { missing: 1 }),
        inst('Questrade', [acct('ca', { balance: 5_000, currency: 'CAD' })]),
        inst('Chase', [], { error: true }),
      ],
      holdings: [hold('us', 'VTI', 10_000), hold('us', 'NEW', null), { ticker: 'OLD', value: 5, name: 'Old' }],
      settings: null,
      currency: 'USD',
    });
    const t = text(renderToStaticMarkup(<AllocationNotes alloc={a} money={money} />));
    expect(t).toContain("1 position belongs to no account Nya can show, so it isn't counted.");
    expect(t).toContain("Left out: CA$5,000, in another currency. The allocation doesn't convert currencies.");
    expect(t).toContain("Chase couldn't be reached and isn't counted");
    expect(t).toContain("1 account at Vanguard couldn't be shown");
    expect(t).toContain("1 position has no value from the institution, so it isn't counted.");
  });
});

describe('the allocation by tax bucket', () => {
  test('each account’s bucket and where it came from, with a way to change it', () => {
    const mine = { ...EMPTY_SETTINGS, buckets: [{ account_id: 'k', bucket: 'roth' as const }] };
    const html = renderToStaticMarkup(<BucketView alloc={alloc(mine)} money={money} editable open={noop} />);
    const t = text(html);
    // Its table is named for what its rows are by, not the class view's name.
    expect(html).toContain('<caption class="visually-hidden">By tax bucket</caption>');
    expect(t).toContain('Taxable $100,000');
    expect(t).toContain('Roth $50,000');
    expect(t).toContain('Unclassified $10,000');
    expect(t).toContain('Brokerage · Vanguard Taxable $100,000, from its type, brokerage.');
    expect(t).toContain('401(k) · Vanguard Roth $50,000, as you set it; its type says tax-deferred.');
    expect(t).toContain('Old pension · Manual accounts Unclassified $10,000, unclassified: an account you track by hand has no type to go by.');
    expect(t).toContain('A 401(k) can hold Roth money');
  });

  test('an account counted at a recovered balance says from when', () => {
    const a = allocate({
      institutions: [inst('Fidelity', [acct('f', { name: '401(k)', subtype: '401k', balance: 70_000 })], { error: true, staleAsOf: '2026-10-01' })],
      holdings: [],
      settings: null,
      currency: 'USD',
    });
    const t = text(renderToStaticMarkup(<BucketView alloc={a} money={money} editable open={noop} />));
    expect(t).toContain("401(k) · Fidelity Tax-deferred $70,000, its balance on Oct 1 (Fidelity couldn't be reached since), from its type, 401(k).");
  });
});

describe('drift', () => {
  test('without a target, offers to set one', () => {
    const t = text(renderToStaticMarkup(<DriftSection alloc={alloc()} target={null} money={money} editable onSet={noop} />));
    expect(t).toContain('Set a target');
  });

  test('against a target: each class’s target, where it is now, the drift and the money it takes; unclassified left out and said', () => {
    const t = text(renderToStaticMarkup(<DriftSection alloc={alloc()} target={{ 'us-stocks': 50, 'intl-stocks': 30, bonds: 20 }} money={money} editable onSet={noop} />));
    expect(t).toContain('Against your target, of what is classified: 50% US stocks, 30% international stocks, 20% bonds');
    // Of the $100,000 classified: US stocks are at 50%.
    expect(t).toContain('US stocks 50% 50% on target');
    expect(t).toContain('International stocks $8,000 under 30% 22% -8 points');
    expect(t).toContain('Cash $8,000 over 0% 8% +8 points');
    expect(t).toContain('$60,000 unclassified is left out of these shares');
    expect(pointsText(0.04)).toBe('on target');
    // The shares' rule: money that is there never reads 0%, a share short of
    // the whole never 100%.
    expect([tenthPct(0.03), tenthPct(99.97), tenthPct(100), tenthPct(0), tenthPct(54.25), tenthPct(-0.02)]).toEqual(['<0.1%', '>99.9%', '100%', '0%', '54.3%', '>-0.1%']);
    expect(pointsText(1)).toBe('+1 point');
    expect(pointsText(-2.25)).toBe('-2.3 points');
  });
});

describe('the sentence it opens with', () => {
  const of = (hs: AllocHolding[], over: Partial<AllocInstitution> = {}, balance = hs.reduce((s, x) => s + (x.value ?? 0), 0)) =>
    allocate({ institutions: [inst('Vanguard', [acct('b', { balance })], over)], holdings: hs, settings: null, currency: 'USD' });
  const mm = (v: number) => hold('b', 'VMFXX', v, { security_type: 'mutual fund' });
  const T = { 'us-stocks': 60, 'intl-stocks': 20, bonds: 20 };
  const mixed = (us: number, intl: number, bonds: number, cash = 0) => [hold('b', 'VTI', us), hold('b', 'VXUS', intl), hold('b', 'BND', bonds), ...(cash ? [mm(cash)] : [])];

  test('names the class furthest over and the one furthest under, past 5 points, and never what to do about it', () => {
    expect(leadText(of(mixed(72_000, 20_000, 7_000, 1_000)), T)).toBe('US stocks are 12 points over your target, and bonds are 13 points under.');
    // One side only: the others are each within 5.
    expect(leadText(of(mixed(68_000, 16_000, 16_000)), T)).toBe('US stocks are 8 points over your target.');
    expect(leadText(of(mixed(64_000, 24_000, 12_000)), T)).toBe('Bonds are 8 points under your target.');
    expect(leadText(of(mixed(50_000, 15_000, 15_000, 20_000)), T)).toBe('Cash is 20 points over your target, and US stocks are 10 points under.');
    // Stocks as one share.
    expect(leadText(of(mixed(70_000, 20_000, 10_000)), { stocks: 80, bonds: 20 })).toBe('Stocks are 10 points over your target, and bonds are 10 points under.');
  });

  test('close to target: within 5 points, 5 itself included', () => {
    const CLOSE = 'Every class is within 5 points of your target.';
    expect(leadText(of(mixed(60_000, 20_000, 20_000)), T)).toBe(CLOSE);
    expect(leadText(of(mixed(65_000, 20_000, 15_000)), T)).toBe(CLOSE);
    expect(leadText(of(mixed(65_100, 20_000, 14_900)), T)).toBe('US stocks are 5 points over your target, and bonds are 5 points under.');
  });

  test('no target: the largest part', () => {
    expect(leadText(of(mixed(72_000, 20_000, 7_000, 1_000)), null)).toBe('US stocks are the largest part of your investments, at 72%.');
    expect(leadText(of([hold('b', 'VTI', 100)]), null)).toBe('US stocks are all of your investments.');
    expect(leadText(alloc(), null)).toBe('The largest part of your investments, 37%, isn’t classified yet.');
    // Cash owed: no share past 100% said as a part.
    expect(leadText(of([hold('b', 'VTI', 120_000), mm(-20_000)]), null)).toBe('US stocks are the largest part of your investments.');
  });

  test('no target and a tie: none is called the largest', () => {
    expect(leadText(of(mixed(50_000, 0, 50_000)), null)).toBe('US stocks and bonds are the largest parts of your investments, at 50% each.');
    // Not equal, but the table shows the same percent for both.
    expect(leadText(of(mixed(50_100, 0, 49_900)), null)).toBe('US stocks and bonds are the largest parts of your investments, at 50% each.');
    // Equal, but rounded to 34%, 33% and 33%.
    expect(leadText(of(mixed(10_000, 10_000, 10_000)), null)).toBe('US stocks, international stocks and bonds are the largest parts of your investments.');
    const fund = hold('b', 'VFIFX', 50_000, { security_type: 'mutual fund', name: 'Vanguard Target Retirement 2050 Fund' });
    expect(leadText(of([hold('b', 'VTI', 50_000), fund]), null)).toBe('US stocks and money that isn’t classified yet are the largest parts of your investments, at 50% each.');
  });

  test('the classified share is what the table’s unclassified row leaves', () => {
    const fund = hold('b', 'VFIFX', 39_400, { security_type: 'mutual fund', name: 'Vanguard Target Retirement 2050 Fund' });
    const a = of([...mixed(20_200, 20_200, 20_200), fund]);
    expect(shares(a.classes, SLOTS).find((r) => r.slot === 'unclassified')?.label).toBe('40%');
    expect(leadText(a, T)).toMatch(/^Of the 60% that is classified, /);
  });

  test('what it can’t speak for is in the sentence: unclassified, not counted, or of no known region', () => {
    const fund = hold('b', 'VFIFX', 100_000, { security_type: 'mutual fund', name: 'Vanguard Target Retirement 2050 Fund' });
    const hs = mixed(72_000, 20_000, 8_000);
    expect(leadText(of([...hs, fund]), T)).toBe('Of the 50% that is classified, US stocks are 12 points over your target, and bonds are 12 points under.');
    expect(leadText(of(hs, { missing: 1 }), T)).toBe('Of what could be counted, US stocks are 12 points over your target, and bonds are 12 points under.');
    expect(leadText(of([...hs, fund], { missing: 1 }), T)).toMatch(/^Of what could be counted and classified, US stocks/);
    expect(leadText(of(hs, { missing: 1 }), null)).toBe('US stocks are the largest part of what could be counted, at 72%.');
    expect(leadText(of([fund]), T)).toBe('None of your investments is classified yet.');
    const single = hold('b', 'ACME', 20_000, { security_type: 'equity' });
    expect(leadText(of([hold('b', 'VTI', 60_000), hold('b', 'BND', 20_000), single]), T)).toBe(
      '20% of your investments is in stocks whose region isn’t known, so US and international stocks can’t be compared with your target yet.'
    );
  });

  test('stocks of no known region: a gap they could close is not said as one', () => {
    const acme = (v: number) => hold('b', 'ACME', v, { security_type: 'equity' });
    const NOT_YET = 'is in stocks whose region isn’t known, so US and international stocks can’t be compared with your target yet.';
    expect(leadText(of([acme(80_000), hold('b', 'BND', 20_000)]), T)).toBe(`80% of your investments ${NOT_YET}`);
    // Another class's gap is known, and still said.
    expect(leadText(of([acme(60_000), hold('b', 'BND', 40_000)]), T)).toBe(`Bonds are 20 points over your target; 60% of your investments ${NOT_YET}`);
    expect(leadText(of([acme(80_000), hold('b', 'BND', 20_000)], { missing: 1 }), T)).toBe(`Of what could be counted, 80% ${NOT_YET}`);
    // Never 100% while something else is there, nor past it with cash owed.
    expect(leadText(of([acme(99_700), hold('b', 'BND', 300)]), T)).toContain(`>99% of your investments ${NOT_YET}`);
    expect(leadText(of([acme(120_000), mm(-20_000)]), T)).toBe(
      'Bonds are 20 points under your target; the region of some stocks isn’t known, so US and international stocks can’t be compared with your target yet.'
    );
    // More than they could close: it stands.
    expect(leadText(of([hold('b', 'VTI', 20_000), acme(10_000), hold('b', 'BND', 70_000)]), T)).toBe('Bonds are 50 points over your target, and US stocks are 40 points under, not counting stocks whose region isn’t known.');
    // Few of them: the gap stands too.
    expect(leadText(of([hold('b', 'VTI', 72_000), acme(4_000), hold('b', 'BND', 24_000)]), T)).toBe('US stocks are 12 points over your target, and international stocks are 20 points under, not counting stocks whose region isn’t known.');
    // One region over by more than 5 is over whatever they are.
    expect(leadText(of([hold('b', 'VTI', 70_000), acme(18_000), hold('b', 'BND', 12_000)]), T)).toBe('US stocks are 10 points over your target, and bonds are 8 points under, not counting stocks whose region isn’t known.');
  });

  test('nothing to say: no money, or a saved target that can’t be used', () => {
    expect(leadText(of([]), T)).toBeNull();
    expect(leadText(of(mixed(1, 1, 1)), { bonds: 90 })).toBeNull();
  });

  test('over everything else on the card; a placeholder while the target loads, nothing when it can’t be read', () => {
    const card = (status: 'ready' | 'loading' | 'error') => {
      const a = of(mixed(72_000, 20_000, 8_000));
      const allocation: AllocationState = {
        settings: { ...initialListState<AllocationSettings | null>(null), status, value: { ...EMPTY_SETTINGS, target: T }, error: status === 'error' ? 'Couldn’t load your settings.' : null },
        load: async () => {},
        save: async () => true,
        withSettings: status === 'ready',
        alloc: a,
        mix: planMix(a, 0, []),
      };
      return renderToStaticMarkup(<AllocationCard allocation={allocation} plan={planOf(plan())} onUseMix={noop} institutions={institutions} balancesAsOf={null} />);
    };
    const ready = card('ready');
    const at = ready.indexOf('<p class="alloc-lead">US stocks are 12 points over your target, and bonds are 12 points under.</p>');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(ready.indexOf('alloc-bar'));
    expect(at).toBeLessThan(ready.indexOf('role="tablist"'));
    expect(card('loading')).toContain('<p class="alloc-lead" aria-hidden="true"><span class="skeleton"></span><span class="skeleton"></span></p>');
    expect(card('error')).not.toContain('alloc-lead');
  });
});

describe('the target, while it isn’t known', () => {
  test('a tiny share in the Now column reads as there, and the whole as short of it', () => {
    const a = allocate({
      institutions: [inst('X', [acct('m', { balance: 100_030 })])],
      holdings: [hold('m', 'VTI', 100_000), hold('m', 'VMFXX', 30, { security_type: 'mutual fund' })],
      settings: null,
      currency: 'USD',
    });
    const t = text(renderToStaticMarkup(<DriftSection alloc={a} target={{ 'us-stocks': 100 }} money={money} editable onSet={noop} />));
    expect(t).toContain('US stocks 100% >99.9% on target');
    expect(t).toContain('Cash 0% <0.1% on target');
    // No money line beside "on target".
    expect(t).not.toContain('$30 under');
  });

  test('while the settings load, or can’t be read, no target is said to be missing', () => {
    const loading = text(renderToStaticMarkup(<DriftSection alloc={alloc()} target={null} waiting="loading" money={money} editable={false} onSet={noop} />));
    expect(loading).toContain('Loading your target…');
    expect(loading).not.toContain('Set the allocation you aim for');
    const unreadable = text(renderToStaticMarkup(<DriftSection alloc={alloc()} target={null} waiting="unreadable" money={money} editable={false} onSet={noop} />));
    expect(unreadable).toContain('Your target shows here once your settings can be read.');
    expect(unreadable).not.toContain('Set a target');
    // Loaded, with none set: the offer to set one.
    expect(text(renderToStaticMarkup(<DriftSection alloc={alloc()} target={null} money={money} editable onSet={noop} />))).toContain('Set the allocation you aim for');
  });
});

describe('the plan’s mix, with a child’s accounts out (D7)', () => {
  const accounts = [inst('Vanguard', [acct('brk', { name: 'Brokerage', balance: 75_000 }), acct('college', { name: 'College', subtype: '529', balance: 25_000 })])];
  const held = [hold('brk', 'VTI', 75_000), hold('college', 'BND', 25_000, { security_type: 'bond fund' })];
  const stateWith = (leaveOut: LeaveOut | null) => {
    let got: AllocationState | null = null;
    function Probe() {
      got = useAllocation({ institutions: accounts, holdings: held, currency: 'USD', includeCash: false, leaveOut });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    return got as unknown as AllocationState;
  };

  test('off: the mix of everything, as ever', () => {
    expect(stateWith(null).mix).toEqual(planMix(stateWith(null).alloc));
    expect(stateWith(null).mix.whole).toBe(100_000);
  });

  test('on: the mix is of what the plan counts, names excluded visible accounts, and Portfolio’s own view still shows them all', () => {
    const { mix, alloc: all } = stateWith(leftOutOf([]));
    expect(mix.whole).toBe(75_000);
    expect(mix.leftOutAccounts).toEqual(['College']);
    expect(all.total).toBe(100_000);
    const t = text(renderToStaticMarkup(<MixSection mix={mix} plan={plan()} ready currency="USD" onUse={noop} />));
    expect(t).toContain('All $75,000 counted in your plan (leaving out College) is classified as stocks, bonds or cash');
  });

  test('on, with one counted anyway: back in the mix without leftOutAccounts', () => {
    const { mix } = stateWith(leftOutOf(['college']));
    expect(mix.whole).toBe(100_000);
    expect(mix.leftOutAccounts).toBeUndefined();
  });

  test('a hidden excluded account is never named in leftOutAccounts', () => {
    const withHidden = [
      inst('Vanguard', [
        acct('brk', { name: 'Brokerage', balance: 75_000 }),
        acct('hidden529', { name: 'Old 529', subtype: '529', balance: 10_000, hidden: true }),
      ]),
    ];
    let got: AllocationState | null = null;
    function Probe() {
      got = useAllocation({ institutions: withHidden, holdings: [hold('brk', 'VTI', 75_000)], currency: 'USD', includeCash: false, leaveOut: leftOutOf([]) });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect((got as unknown as AllocationState).mix.leftOutAccounts).toBeUndefined();
  });
});

describe('the plan’s mix', () => {
  const m = () => planMix(alloc());

  test('offers the mix of what is classified, says what it left out and how much of the whole that is, and changes nothing by itself', () => {
    const t = text(renderToStaticMarkup(<MixSection mix={m()} plan={plan()} ready currency="USD" onUse={noop} />));
    // Never "your accounts hold" a mix of part of them.
    expect(t).not.toContain('Your accounts hold');
    expect(t).toContain('Of the $160,000 in your accounts, $100,000 is classified as stocks, bonds or cash: 72% stocks, 20% bonds, 8% cash.');
    expect(t).toContain("Your plan's simulation uses 75% stocks, 25% bonds, 0% cash.");
    // 37%, as the share table above has it (the largest remainder there gave
    // the tie to bonds), never a second rounding that reads 38%.
    expect(t).toContain("Left out: $60,000 unclassified, 37% of the $160,000, which can't be counted as stocks or bonds without knowing what it is.");
    expect(text(renderToStaticMarkup(<ClassView alloc={alloc()} money={money} editable settings={EMPTY_SETTINGS} open={noop} />))).toContain('Unclassified $60,000 37%');
    expect(t).toContain('Use my allocation in the plan');
  });

  test('says when the plan already uses it, and offers nothing then', () => {
    const t = text(renderToStaticMarkup(<MixSection mix={m()} plan={plan({ stocksPct: 72, bondsPct: 20 })} ready currency="USD" onUse={noop} />));
    expect(t).toContain("Your plan's simulation already uses this mix.");
    expect(t).not.toContain('Use my allocation');
  });

  test('offers nothing while the person’s settings aren’t in the figures, or when there is no mix to take', () => {
    expect(renderToStaticMarkup(<MixSection mix={m()} plan={plan()} ready={false} currency="USD" onUse={noop} />)).toBe('');
    const none = planMix(allocate({ institutions: [inst('X', [acct('s', { balance: 5 })])], holdings: [hold('s', 'VFIFX', 5, { security_type: 'mutual fund' })], settings: null, currency: 'USD' }));
    const t = text(renderToStaticMarkup(<MixSection mix={none} plan={plan()} ready currency="USD" onUse={noop} />));
    expect(t).toContain('Nothing is classified as stocks, bonds or cash yet');
    expect(t).not.toContain('Use my allocation');
  });

  // Since rollout 6d the mix is set in one place, the Plan's Assumptions
  // sheet: the button opens it at the mix with this one filled in, and
  // nothing is saved until its Save (below, and test/plan-tab.test.tsx).
  test('"Use my allocation in the plan" hands the mix on to open the Assumptions sheet, and saves nothing', () => {
    const html = renderToStaticMarkup(<MixSection mix={m()} plan={plan()} ready currency="USD" onUse={noop} />);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toMatch(/<h3 class="plan-heading" tabindex="-1">For your plan<\/h3>/);
  });

  test('checking and savings, other currencies, and classes the simulation can’t hold are named in what it left out', () => {
    const a = allocate({
      institutions: [inst('X', [acct('s', { balance: 100_000 })]), inst('Q', [acct('c', { balance: 1_000, currency: 'CAD' })])],
      holdings: [hold('s', 'VTI', 80_000), hold('s', 'VNQ', 10_000), hold('s', 'IBIT', 10_000)],
      settings: null,
      currency: 'USD',
    });
    const mix = planMix(a, 5_000);
    expect(mixText(mix as never)).toBe('94% stocks, 0% bonds, 6% cash');
    expect(mixLeftOutText(mix, 'USD')).toBe(
      "Left out: $10,000 of real estate and $10,000 of crypto, 19% of the $105,000, which the simulation's stocks, bonds and cash can't stand for. CA$1,000 in another currency is left out too: the allocation doesn't convert currencies."
    );
    const t = text(renderToStaticMarkup(<MixSection mix={mix} plan={plan()} ready currency="USD" onUse={noop} />));
    expect(t).toContain(
      'Of the $105,000 your accounts hold in USD, $85,000 is classified as stocks, bonds or cash (with $5,000 of checking and savings as cash, as your plan counts them): 94% stocks, 0% bonds, 6% cash.'
    );
  });

  test('another currency alone is left out, not left out "too"; with nothing left out, all of it is the mix', () => {
    const a = allocate({
      institutions: [inst('X', [acct('s', { balance: 1_000 })]), inst('Q', [acct('c', { balance: 1_000, currency: 'CAD' })])],
      holdings: [hold('s', 'VTI', 1_000)],
      settings: null,
      currency: 'USD',
    });
    const mix = planMix(a);
    expect(mixLeftOutText(mix, 'USD')).toBe("CA$1,000 in another currency is left out: the allocation doesn't convert currencies.");
    expect(mixBasisText(mix, 'USD')).toBe('All $1,000 your accounts hold in USD is classified as stocks, bonds or cash');
    const solo = planMix(allocate({ institutions: [inst('X', [acct('s', { balance: 1_000 })])], holdings: [hold('s', 'VTI', 1_000)], settings: null, currency: 'USD' }));
    expect(mixBasisText(solo, 'USD')).toBe('All $1,000 in your accounts is classified as stocks, bonds or cash');
    expect(mixLeftOutText(solo, 'USD')).toBeNull();
  });

  test('a mix that can’t be taken says which class is below zero, and what could put it there', () => {
    const short = planMix(
      allocate({
        institutions: [inst('X', [acct('m', { balance: 10_000 })])],
        holdings: [hold('m', 'TSLA', -5_000, { security_type: 'equity' }), hold('m', 'CUR:USD', 15_000, { security_type: 'cash' })],
        settings: null,
        currency: 'USD',
      })
    );
    expect(short).toMatchObject({ ok: false, why: 'negative', below: ['stocks'] });
    expect(noMixText(short as never)).toBe("Your stocks (a short position, say) are below zero, which a mix of shares can't hold, so set the plan's mix yourself.");
    const margin = planMix(allocate({ institutions: [inst('X', [acct('m', { balance: 5_000 })])], holdings: [hold('m', 'VTI', 9_000), hold('m', 'CUR:USD', -4_000, { security_type: 'cash' })], settings: null, currency: 'USD' }));
    expect(noMixText(margin as never)).toBe("Your cash (money borrowed on margin, say) is below zero, which a mix of shares can't hold, so set the plan's mix yourself.");
    // An overdrawn checking account the plan counts as cash.
    const overdrawn = planMix(allocate({ institutions: [inst('X', [acct('m', { balance: 1_000 })])], holdings: [hold('m', 'VTI', 1_000)], settings: null, currency: 'USD' }), -300);
    expect(noMixText(overdrawn as never)).toBe(
      "Your cash (an overdrawn account the plan counts as cash, say) is below zero, which a mix of shares can't hold, so set the plan's mix yourself."
    );
  });

  test('the Assumptions sheet offers the allocation’s mix beside its own fields, and fills them in only when opened at it', () => {
    const offered = planMix(alloc());
    if (!offered.ok) throw new Error('a mix was expected');
    const sheet = (at: 'mix' | null) =>
      renderToStaticMarkup(<AssumptionsForm plan={planOf(plan())} onSave={async () => true} onDone={noop} editable fiSpending={1} assets={1} spending={1} currency="USD" allocationMix={offered} at={at} />);
    const html = sheet(null);
    const t = text(html);
    expect(t).not.toContain('Your accounts hold');
    expect(t).toContain('Of the $160,000 in your accounts, $100,000 is classified as stocks, bonds or cash: 72% stocks, 20% bonds, 8% cash.');
    expect(t).toContain("Left out: $60,000 unclassified, 37% of the $160,000, which can't be counted as stocks or bonds without knowing what it is.");
    expect(t).toContain("The plan keeps this mix until you change it: it doesn't follow your accounts. Stocks of every region count as stocks.");
    expect(t).toContain('Fill in my allocation');
    // Opened from its row the fields hold what the plan has: nothing is
    // filled in by itself.
    expect(html).toContain('value="75"');
    expect(html).toContain('value="25"');
    // Opened from "Use my allocation in the plan": filled in, and the plan's
    // own said until it is saved.
    const filled = sheet('mix');
    expect(filled).toContain('value="72"');
    expect(filled).toContain('value="20"');
    expect(text(filled)).toContain("Your plan's simulation uses 75% stocks, 25% bonds, 0% cash until you save.");
    expect(text(filled)).not.toContain('Fill in my allocation');
    const without = text(renderToStaticMarkup(<AssumptionsForm plan={planOf(plan())} onSave={async () => true} onDone={noop} editable fiSpending={1} assets={1} spending={1} currency="USD" />));
    expect(without).not.toContain('Fill in my allocation');
    expect(without).toContain('classify them under Allocation');
  });
});

describe('a split as typed', () => {
  test('percents that add up to 100, at most one decimal; an empty field is none', () => {
    expect(readSplit({ 'us-stocks': '54', 'intl-stocks': '36', bonds: '10', cash: '' })).toEqual({ 'us-stocks': 54, 'intl-stocks': 36, bonds: 10 });
    expect(readSplit({ 'us-stocks': '33.3', bonds: '33.3', cash: '33.4' })).toEqual({ 'us-stocks': 33.3, bonds: 33.3, cash: 33.4 });
    expect(readSplit({ stocks: '100', bonds: '0' })).toEqual({ stocks: 100 });
    expect(() => readSplit({ 'us-stocks': '50', bonds: '45' })).toThrow('add up to 95%');
    expect(() => readSplit({ 'us-stocks': '50.55', bonds: '49.45' })).toThrow('one decimal');
    expect(() => readSplit({ 'us-stocks': '-5', bonds: '105' })).toThrow('from 0 to 100');
    expect(() => readSplit({ 'us-stocks': 'lots' })).toThrow('from 0 to 100');
    expect(() => readSplit({})).toThrow('at least one');
  });

  test('a target gives stocks one way or the other', () => {
    expect(() => readSplit({ stocks: '50', 'us-stocks': '30', bonds: '20' }, { target: true })).toThrow('not both');
    expect(readSplit({ stocks: '50', 'us-stocks': '30', bonds: '20' })).toEqual({ stocks: 50, 'us-stocks': 30, bonds: 20 });
  });
});

describe('the mix over time', () => {
  const day = (date: string, classes: SeriesDay['classes'], over: Partial<SeriesDay> = {}): SeriesDay => ({
    date,
    classes,
    total: Object.values(classes).reduce((s, n) => s + (n ?? 0), 0),
    unlisted: 0,
    missing: [],
    otherCurrencies: {},
    noCurrency: 0,
    unpriced: 0,
    ...over,
  });
  const names = new Map([
    ['b', 'IRA at Fidelity'],
    ['k', '401(k) at Fidelity'],
  ]);
  const span = (account_id: string, first: string | null, last: string | null, state: HistoryAccount['state'] = 'shown', label: string | null = null, unlisted = false): HistoryAccount => ({
    account_id,
    state,
    first,
    last,
    label,
    unlisted,
  });
  const answer = (days: SeriesDay[], over: Partial<HistoryAnswer> = {}): HistoryAnswer => ({
    currency: 'USD',
    first_recorded: days[0]?.date ?? null,
    first_recorded_at: null,
    last_recorded: days.at(-1)?.date ?? null,
    days,
    accounts: [],
    unreadable_days: [],
    ...over,
  });
  const ready = (days: SeriesDay[], over: Partial<HistoryAnswer> = {}) => ({ kind: 'ready' as const, answer: answer(days, over) });
  const body = (days: SeriesDay[], over: Partial<HistoryAnswer> = {}) => renderToStaticMarkup(<HistoryBody state={ready(days, over)} accountNames={names} onRetry={noop} />);

  test('starts on the first recorded day, and says so in the axis’s own dates', () => {
    const t = text(body([day('2026-09-30', { 'us-stocks': 60, bonds: 40 }), day('2026-10-02', { 'us-stocks': 70, bonds: 30 })]));
    expect(t).toContain('Recorded from Sep 30, 2026, on 2 days: nothing is drawn before the first, or on a day nothing was recorded.');
    expect(t).toContain('Each day is counted as the allocation above is, from the positions and balances recorded that day.');
    // The readout reads the last day until another is touched.
    expect(t).toContain('70% US stocks, 30% bonds Oct 2 · $100 counted');
  });

  test('says from when it is shown, when recording began before the year it reads', () => {
    const t = text(body([day('2025-10-10', { bonds: 1 }), day('2026-10-09', { bonds: 1 })], { first_recorded: '2024-03-02' }));
    expect(t).toContain('Recorded from Mar 2, 2024, shown from Oct 10, 2025, on 2 days');
  });

  test('an account not recorded since a day: the latest days are marked, and the readout and the notes say since when', () => {
    const days = [day('2026-10-01', { 'us-stocks': 300, bonds: 100 }), day('2026-10-02', { 'us-stocks': 300, bonds: 100 }), day('2026-10-05', { bonds: 100 }, { missing: ['k'] }), day('2026-10-08', { bonds: 100 }, { missing: ['k'] })];
    const html = body(days, { accounts: [span('k', '2026-10-01', '2026-10-02')] });
    const t = text(html);
    expect(t).toContain('100% bonds Oct 8 · $100 counted · leaves out 401(k) at Fidelity (not recorded since Oct 2)');
    expect(t).toContain("401(k) at Fidelity hasn't been recorded since Oct 2, so the mix on the latest days leaves it out.");
    expect(t).toContain("On 2 days (marked), the mix leaves out 401(k) at Fidelity, which wasn't recorded then.");
    expect(t).toContain('Missing an account');
    expect(html.match(/opacity="0.45"/g)).toHaveLength(2);
    expect(html).toContain('leaving out 401(k) at Fidelity (not recorded since Oct 2)');
  });

  test('before an account was first recorded, and on a day between, each says which', () => {
    const days = [day('2026-10-01', { bonds: 1 }, { missing: ['k'] }), day('2026-10-04', { bonds: 1, 'us-stocks': 3 }), day('2026-10-05', { 'us-stocks': 3 }, { missing: ['b'] }), day('2026-10-06', { bonds: 1, 'us-stocks': 3 })];
    const t = text(body(days, { accounts: [span('b', '2026-10-04', '2026-10-06'), span('k', '2026-10-04', '2026-10-06')] }));
    expect(t).toContain('Leaves out 401(k) at Fidelity (first recorded on Oct 4)');
    expect(t).toContain('Leaves out IRA at Fidelity (not recorded that day)');
    // Two accounts on different days: the note agrees with the accounts, not the days.
    expect(t).toContain("On 2 days (marked), the mix leaves out accounts that weren't recorded then: 401(k) at Fidelity and IRA at Fidelity.");
    expect(t).not.toContain("hasn't been recorded since");
  });

  test('two accounts behind at the end are each said with since when', () => {
    const days = [day('2026-10-01', { bonds: 1 }), day('2026-10-08', { bonds: 1 }, { missing: ['b', 'k'] })];
    const t = text(body(days, { accounts: [span('b', '2026-09-20', '2026-10-01'), span('k', '2026-10-01', '2026-10-01')] }));
    expect(t).toContain("IRA at Fidelity (since Oct 1) and 401(k) at Fidelity (since Oct 1) haven't been recorded lately, so the mix on the latest days leaves them out.");
  });

  test('what the days count and leave out is said: money no position explains, accounts no longer linked, currencies, days that can’t be read', () => {
    const days = [
      day('2026-10-01', { 'us-stocks': 100, unclassified: 50 }, { unlisted: 50, noCurrency: 7, otherCurrencies: { CAD: 20 } }),
      day('2026-10-02', { 'us-stocks': 100 }, { missing: ['gone'] }),
      day('2026-10-03', { 'us-stocks': 100 }),
    ];
    const t = text(body(days, { accounts: [span('gone', '2026-10-01', '2026-10-03', 'gone', 'Rollover IRA at Schwab'), span('b', '2026-10-01', '2026-10-03', 'shown', null, true)], unreadable_days: ['2026-09-30'] }));
    expect(t).toContain(
      "Unclassified includes money no position explains, in IRA at Fidelity: an account kept by hand, a balance beyond its positions, or a day an account's positions didn't come."
    );
    // The day's own figure says how much of it no position explains.
    expect(t).toContain('Oct 1 67% US stocks, 33% unclassified $50 of it in no position $150');
    expect(t).toContain("Rollover IRA at Schwab isn't linked now, so on the days it was recorded it is counted from its positions alone.");
    expect(t).toContain('Leaves out Rollover IRA at Schwab (not recorded that day)');
    expect(t).toContain("Positions with no currency in an account that isn't linked now are left out: its currency isn't known.");
    expect(t).toContain("Money in CAD is left out: the allocation over time doesn't convert currencies.");
    expect(t).toContain("1 recorded day couldn't be read, so it isn't drawn.");
  });

  test('an account its institution can’t show is named as not recorded since, never as not linked, and today’s caveats are repeated', () => {
    const days = [day('2026-08-20', { 'us-stocks': 300, bonds: 100 }), day('2026-10-08', { bonds: 100 }, { missing: ['k'] })];
    const html = renderToStaticMarkup(
      <HistoryBody
        state={ready(days, { accounts: [span('k', '2026-08-20', '2026-08-20', 'unshown', '401(k) at Fidelity')] })}
        accountNames={new Map([['brk', 'Brokerage at Vanguard']])}
        caveats={[
          { kind: 'unreachable', institution: 'Fidelity' },
          { kind: 'missing', institution: 'Questrade', count: 1 },
        ]}
        onRetry={noop}
      />
    );
    const t = text(html);
    expect(t).toContain("401(k) at Fidelity hasn't been recorded since Aug 20, so the mix on the latest days leaves it out.");
    expect(t).not.toContain("isn't linked now");
    expect(t).toContain("Fidelity couldn't be reached and isn't counted, so the latest days may be short.");
    expect(t).toContain("1 account at Questrade couldn't be shown, so the latest days may be short.");
  });

  test('nothing recorded, unreadable, or not loaded: each says so, never an empty chart', () => {
    expect(text(body([]))).toContain('Nothing recorded yet. Plaid keeps no past holdings');
    const damagedOnly = text(body([], { first_recorded: '2026-10-01', unreadable_days: ['2026-10-01', '2026-10-02'] }));
    expect(damagedOnly).toContain('Nothing recorded can be shown yet.');
    expect(damagedOnly).toContain("2 recorded days couldn't be read, so they aren't drawn.");
    const unreadable = text(
      renderToStaticMarkup(
        <HistoryBody state={{ kind: 'unreadable', message: 'Your saved allocation settings could not be read, so they were left untouched.' }} accountNames={names} onRetry={noop} />
      )
    );
    expect(unreadable).toContain("Your saved allocation settings could not be read, so they were left untouched. The mix over time can't be shown until it can be read.");
    expect(renderToStaticMarkup(<AllocationHistoryChart days={[]} currency="USD" answer={{ accounts: [] }} nameOf={(id) => id} />)).toBe('');
    const failed = text(renderToStaticMarkup(<HistoryBody state={{ kind: 'failed' }} accountNames={names} onRetry={noop} />));
    expect(failed).toContain("couldn't be loaded");
    expect(failed).toContain('Try again');
  });

  test('a column is the shares of what was held, in the classes’ order; money owed isn’t drawn but is said', () => {
    const d = day('2026-10-01', { cash: -20, 'us-stocks': 120 });
    expect(dayShares(d)).toEqual([{ slot: 'us-stocks', share: 1 }]);
    expect(dayMixText(d)).toBe('120% US stocks, -20% cash');
    expect(dayShares(day('2026-10-01', { bonds: 25, 'us-stocks': 75 }))).toEqual([
      { slot: 'us-stocks', share: 0.75 },
      { slot: 'bonds', share: 0.25 },
    ]);
    const t = text(renderToStaticMarkup(<AllocationHistoryChart days={[d]} currency="USD" answer={{ accounts: [] }} nameOf={(id) => id} />));
    expect(t).toContain("Money owed on a day (cash borrowed on margin, say) isn't drawn");
  });

  test('rounding residue is no share of a day', () => {
    const d = day('2026-10-01', { 'us-stocks': 1_000, cash: 5.551115123125783e-17 });
    expect(dayShares(d)).toEqual([{ slot: 'us-stocks', share: 1 }]);
    expect(dayMixText(d)).toBe('100% US stocks');
  });

  test('13 monthly snapshots across a year draw readable stacked bars rather than 1px hairlines', () => {
    const months = [
      '2025-10-01', '2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01', '2026-03-01',
      '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01',
    ];
    const html = renderToStaticMarkup(
      <AllocationHistoryChart days={months.map((m) => day(m, { 'us-stocks': 75_000, bonds: 25_000 }))} currency="USD" answer={{ accounts: [] }} nameOf={(id) => id} />
    );
    const widths = [...html.matchAll(/<rect[^>]*width="([^"]+)"/g)].map((m) => Number(m[1]));
    expect(widths.length).toBe(26);
    // At fallback 340px width (plotW = 300), 13 monthly bars should be ~11px wide (well above 4px).
    for (const w of widths) expect(w).toBeGreaterThanOrEqual(8);
  });

  test('mixed sparse monthly snapshots plus trailing consecutive daily snapshots keep monthly bars wide with zero overlap', () => {
    const parseColumns = (dates: string[]) => {
      const html = renderToStaticMarkup(
        <AllocationHistoryChart days={dates.map((m) => day(m, { 'us-stocks': 100_000 }))} currency="USD" answer={{ accounts: [] }} nameOf={(id) => id} />
      );
      return [...html.matchAll(/<rect[^>]*x="([^"]+)"[^>]*width="([^"]+)"/g)].map((m) => ({ x: Number(m[1]), w: Number(m[2]) }));
    };

    // Single day and two adjacent days draw cleanly without overlap.
    const one = parseColumns(['2026-10-01']);
    expect(one).toHaveLength(1);
    expect(one[0].w).toBeGreaterThanOrEqual(8);
    const two = parseColumns(['2026-10-01', '2026-10-02']);
    expect(two).toHaveLength(2);
    expect(two[0].x + two[0].w).toBeLessThanOrEqual(two[1].x + 1e-6);

    // 11 monthly snapshots followed by 3 consecutive trailing daily snapshots (demo seed pattern).
    const mixed = [
      '2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01',
      '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01',
      '2026-10-22', '2026-10-23', '2026-10-24',
    ];
    const cols = parseColumns(mixed);
    expect(cols).toHaveLength(mixed.length);
    for (let k = 0; k < 11; k++) expect(cols[k].w).toBeGreaterThanOrEqual(8);
    for (let k = 0; k < cols.length - 1; k++) {
      expect(cols[k].x + cols[k].w).toBeLessThanOrEqual(cols[k + 1].x + 1e-6);
    }

    // 3-to-5-day gap at the right edge must not overlap after clamping the last bar.
    const edgeGap = ['2025-11-01', '2026-03-01', '2026-07-01', '2026-10-20', '2026-10-24'];
    const edgeCols = parseColumns(edgeGap);
    expect(edgeCols).toHaveLength(edgeGap.length);
    for (let k = 0; k < edgeCols.length - 1; k++) {
      expect(edgeCols[k].x + edgeCols[k].w).toBeLessThanOrEqual(edgeCols[k + 1].x + 1e-6);
    }
  });

  test('asks for the accounts the allocation above shows, with each one’s currency and whether it is kept by hand', () => {
    expect(seriesAccountsOf(institutions)).toEqual([
      { account_id: 'brk', currency: 'USD', manual: false, shown: true },
      { account_id: 'k', currency: 'USD', manual: false, shown: true },
      { account_id: 'manual_1', currency: 'USD', manual: true, shown: true },
    ]);
    // Hidden accounts and accounts that aren't investments aren't in it.
    const more = [inst('Bank', [acct('chk', { type: 'depository' }), acct('ira', { hidden: true })], { item_id: 'x' })];
    expect(seriesAccountsOf(more)).toEqual([]);
  });

  test('and the investment accounts an institution can’t show, which are still expected', () => {
    // Fidelity has failed past the recovery limit: it shows no account, and
    // names the ones it has (lib/last-known.ts unshown_accounts).
    const failing = inst('Fidelity', [], {
      item_id: 'if',
      error: true,
      unshown: [
        { account_id: 'k401', name: '401(k)', type: 'investment', currency: 'USD' },
        { account_id: 'cash', name: 'Cash Management', type: 'depository', currency: 'USD' },
        { account_id: 'old', name: 'From a payload with no kind', type: null, currency: null },
      ],
    });
    expect(seriesAccountsOf([...institutions, failing])).toEqual([
      { account_id: 'brk', currency: 'USD', manual: false, shown: true },
      { account_id: 'k', currency: 'USD', manual: false, shown: true },
      { account_id: 'manual_1', currency: 'USD', manual: true, shown: true },
      { account_id: 'k401', currency: 'USD', manual: false, shown: false },
    ]);
  });
});

describe('the card', () => {
  const state = (over: Partial<AllocationState> = {}): AllocationState => {
    const a = alloc();
    return {
      settings: { ...initialListState<AllocationSettings | null>(null), status: 'ready' },
      load: async () => {},
      save: async () => true,
      withSettings: true,
      alloc: a,
      mix: planMix(a),
      ...over,
    };
  };

  test('says what it covers, as of when, in which currency', () => {
    // When the balances were loaded is said where the person is: 3:04 PM on
    // Oct 9 in the machine's time zone, so the same words in any.
    const asOf = new Date('2026-10-09T15:04:00').toISOString();
    const t = text(renderToStaticMarkup(<AllocationCard allocation={state()} plan={plan()} onUseMix={noop} institutions={institutions} balancesAsOf={asOf} />));
    expect(t).toContain('Allocation');
    expect(t).toMatch(/Your investment accounts, as loaded Oct 9, 3:04\sPM, in USD\./);
    expect(t).toContain('Set a target');
    expect(t).toContain('Over time');
  });

  // Two views of the same accounts: tabs over one panel (look and feel, step 2a).
  test('by asset class or tax bucket: tabs, the chosen one labelling the panel', () => {
    const html = renderToStaticMarkup(<AllocationCard allocation={state()} plan={plan()} onUseMix={noop} institutions={institutions} balancesAsOf={null} />);
    expect(html).toContain('<div class="segmented plan-choice" role="tablist" aria-label="Allocation by">');
    expect(html).toMatch(/role="tab" id="allocation-tab-class" aria-controls="allocation-panel" aria-selected="true" tabindex="0">Asset class</);
    expect(html).toMatch(/role="tab" id="allocation-tab-bucket" aria-controls="allocation-panel" aria-selected="false" tabindex="-1">Tax bucket</);
    expect(html).toContain('<div id="allocation-panel" role="tabpanel" aria-labelledby="allocation-tab-class">');
  });

  test('with a copy open: says so, and its own settings, the same for every plan, can’t be changed there', () => {
    const html = renderToStaticMarkup(
      <AllocationCard allocation={state()} plan={plan()} onUseMix={noop} settingsLocked copyName="Retire at 50" institutions={institutions} balancesAsOf={null} />
    );
    const t = text(html);
    expect(t).toContain('Copy: Retire at 50');
    expect(t).toContain('Your target, fund splits and tax buckets are the same for every plan: change them with your plan open.');
    expect(html).toMatch(/<button class="plan-edit" disabled="">Set a target<\/button>/);
  });

  test('while the settings can’t be read, says the figures leave them out, and pauses editing', () => {
    const settings = { ...initialListState<AllocationSettings | null>(null), status: 'error' as const, error: 'Your saved allocation settings could not be read, so they have been left untouched and editing is paused.' };
    const html = renderToStaticMarkup(
      <AllocationCard allocation={state({ settings, withSettings: false })} plan={plan()} onUseMix={noop} institutions={institutions} balancesAsOf={null} />
    );
    const t = text(html);
    expect(t).toContain('could not be read');
    expect(t).toContain('The figures below leave out the buckets, splits and target you set until they load.');
    expect(t).not.toContain('Use my allocation');
    expect(html).toMatch(/<button class="plan-edit" disabled="">Set a target<\/button>/);
  });

  test('with no investment account, says so', () => {
    const empty = allocate({ institutions: [], holdings: [], settings: null, currency: 'USD' });
    const t = text(renderToStaticMarkup(<AllocationCard allocation={state({ alloc: empty, mix: planMix(empty) })} plan={plan()} onUseMix={noop} institutions={[]} balancesAsOf={null} />));
    expect(t).toContain('No investment accounts to show.');
  });
});
