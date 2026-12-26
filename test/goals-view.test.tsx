import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import GoalsCard, { GoalsCardView } from '@/components/GoalsCard';
import GoalSheet from '@/components/GoalSheet';
import { archivedGoal, draftOf, pickAccount, readDraft } from '@/components/goal-draft';
import { readFlowsAnswer, type GoalFlowsState } from '@/components/goal-flows-state';
import { localDate } from '@/lib/local-date';
import type { Goal } from '@/lib/goal-model';
import { withAccountEnds, type GoalAccount } from '@/lib/goal-view';

// The Goals card and its editor (#42), as rendered: what each goal shows,
// the "where you should be" marker and its words, the unallocated remainder,
// the archived list, and the editor's checks, which are the server's.

/** Markup as text, tags dropped and entities decoded, for reading sentences. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');

const TODAY = localDate();
const ACCOUNTS: GoalAccount[] = [
  { account_id: 'sav', name: 'Savings', institution: 'Chase', balance: 10_000, currency: 'USD', type: 'depository' },
  { account_id: 'card', name: 'Visa', institution: 'Chase', balance: 1200, currency: 'USD', type: 'credit' },
  { account_id: 'hid', name: 'Old savings', institution: 'Chase', balance: 500, currency: 'USD', type: 'depository', hidden: true },
  { account_id: 'nobal', name: 'New account', institution: 'Ally', balance: null, currency: 'USD', type: 'depository' },
  { account_id: 'yen', name: 'Yen', institution: 'Tokyo', balance: 100_000, currency: 'JPY', type: 'depository' },
];
const goal = (id: string, account_id: string | null, target: number, plan?: Goal['plan'], over: Partial<Goal> = {}): Goal => ({
  id,
  name: id,
  target,
  account_id,
  ...(plan ? { plan } : {}),
  ...over,
});
const card = (goals: Goal[], over: Partial<Parameters<typeof GoalsCard>[0]> = {}) =>
  renderToStaticMarkup(<GoalsCard goals={goals} accounts={ACCOUNTS} onSave={async () => true} {...over} />);

describe('the card', () => {
  test('a goal without a plan shows as it always did: the whole balance against the target', () => {
    const html = card([goal('Fund', 'sav', 15_000)]);
    expect(text(html)).toContain('Fund $10,000.00 of $15,000.00');
    expect(html).toContain('width:66.66666666666666%');
    // Nothing allocated: no line about it.
    expect(text(html)).not.toContain('unallocated');
  });

  test('allocations: each goal its part, the remainder above the list, never more than the balance', () => {
    const t = text(card([goal('Trip', 'sav', 3000, { allocation: 1200 }), goal('Fund', 'sav', 20_000)]));
    expect(t).toContain('Savings: $8,800.00 unallocated of $10,000.00');
    expect(t).toContain('Trip $1,200.00 of $3,000.00');
    expect(t).toContain('Fund $8,800.00 of $20,000.00');
  });

  test('a balance that fell below the allocations: scaled, and said', () => {
    const accounts = ACCOUNTS.map((a) => (a.account_id === 'sav' ? { ...a, balance: 6000 } : a));
    const t = text(card([goal('A', 'sav', 9000, { allocation: 4000 }), goal('B', 'sav', 9000, { allocation: 3500.5 })], { accounts }));
    expect(t).toContain('A $3,199.79 of $9,000.00');
    expect(t).toContain('B $2,800.21 of $9,000.00');
    expect(t).toContain('Savings: allocations are $1,500.50 more than its $6,000.00 balance');
    expect(t).toContain('so each is shown scaled to fit');
  });

  test('the marker: where it should be by now, a lighter tick, and in words for a screen reader', () => {
    const start = new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10);
    const end = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
    const html = card([goal('Trip', 'sav', 20_000, { target_date: end }, { plan_start: { date: start, amount: 0 } })]);
    expect(html).toContain('class="goal-marker"');
    expect(html).toMatch(/role="meter" aria-label="\$10,000\.00 of \$20,000\.00 saved, 50%\. To reach it by [^"]+, it would have \$\d[\d,]*\.\d\d by now\."/);
    // Without a target date, no marker.
    expect(card([goal('Trip', 'sav', 20_000)])).not.toContain('goal-marker');
  });

  test('a goal on a monthly target is projected at it, labelled; one paced by contributions waits for them', () => {
    const t = text(card([goal('Trip', 'sav', 12_000, { monthly_target: 500 }), goal('Car', 'yen', 200_000)]));
    expect(t).toContain('At this pace, reached in');
    expect(t).toContain('at your $500.00 monthly target');
    expect(t).not.toContain('No history to go by');
  });

  test('underfunded: short of its date, the outlook says so, flagged', () => {
    const soon = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const html = card([goal('Trip', 'sav', 20_000, { monthly_target: 100, target_date: soon })]);
    expect(html).toContain('class="goal-outlook behind"');
    expect(text(html)).toMatch(/a month short of .+ at your monthly target; at this pace, reached in/);
    expect(card([goal('Trip', 'sav', 12_000, { monthly_target: 500 })])).not.toContain('behind');
  });

  test('accounts that can’t be counted say why, and a card or loan never reads as savings', () => {
    const t = text(card([goal('A', null, 100), goal('B', 'gone', 100), goal('C', 'hid', 100), goal('D', 'card', 100), goal('E', 'nobal', 100)]));
    expect(t).toContain('No account linked');
    expect(t).toContain('Linked account disconnected');
    expect(t).toContain('Tracked account is hidden');
    expect(t).toContain('owed, not saved');
    expect(t).not.toContain('$1,200.00 of');
    expect(t).toContain('No balance is known for its account yet');
  });

  test('an unlinked goal surfaces its saved monthly target and target date alongside No account linked', () => {
    const t = text(card([goal('Japan trip', null, 6_000, { monthly_target: 300, target_date: '2027-06-01' })]));
    expect(t).toContain('No account linked');
    expect(t).toContain('Target $300.00/mo');
    expect(t).toContain('By Jun 1, 2027');
  });

  test('an account that ended: the goal says so with its day, and its balance is no one’s (#50)', () => {
    const accounts = withAccountEnds(ACCOUNTS, [{ account_id: 'sav', lifecycle: { state: 'closed', on: '2026-09-30' }, label: { name: 'Savings', institution: 'Chase' }, type: 'depository' }]);
    const html = renderToStaticMarkup(<GoalsCard goals={[goal('Trip', 'sav', 12_000, { allocation: 4000 })]} accounts={accounts} onSave={async () => true} />);
    const t = text(html);
    expect(t).toContain('Its account closed on Sep 30, 2026, so it counts nothing from then');
    expect(t).not.toContain('$4,000.00 of');
    // No unallocated line for it, and no meter.
    expect(t).not.toContain('unallocated');
    expect(html).not.toContain('meter-fill');
  });

  test('reached: marked, in green', () => {
    const html = card([goal('Fund', 'sav', 8000)]);
    expect(text(html)).toContain('· reached');
    expect(html).toContain('meter-fill done');
  });

  test('archived goals: out of the list, counting nothing, in a closed list that opens', () => {
    const html = card([goal('Fund', 'sav', 20_000), goal('Bike', 'sav', 900, { archived: true }, { archived_on: '2026-09-01', archived_amount: 950 })]);
    const t = text(html);
    expect(t).toContain('Fund $10,000.00 of $20,000.00');
    expect(t).toContain('1 archived · Show');
    expect(html).toContain('aria-expanded="false"');
    expect(t).not.toContain('Reached $900.00');
  });

  test('loading and unreadable: never "none"', () => {
    expect(text(card([], { status: 'loading' }))).toContain('Loading goals…');
    expect(text(card([], { status: 'error', error: 'Your saved goals could not be read' }))).toContain('Your saved goals could not be read');
    expect(text(card([]))).toContain('No goals yet');
  });

  test('no goal at all: the empty state, its icon, where to start, and Add goal as its one primary', () => {
    const html = card([]);
    expect(html).toContain('</span><h3>No goals yet</h3><p class="helper">Start with one, such as three months of expenses in savings.</p><button type="button" class="btn" aria-haspopup="dialog">Add goal</button></div>');
    // The icon is decoration: a screen reader skips it.
    expect(html).toMatch(/<div class="empty-state"><span class="empty-state-icon"><svg [^>]*aria-hidden="true">/);
    expect(html.split('>Add goal<').length - 1).toBe(1);
    expect(html).not.toContain('empty-note');
    // A save that failed, with no goal: said in the empty state, between its line and its button.
    const failed = card([], { saveError: 'Could not save goals. Showing what is saved.' });
    expect(failed).toContain('<p class="helper">Start with one, such as three months of expenses in savings.</p><p class="stale-note">Could not save goals. Showing what is saved.</p><button type="button" class="btn"');
    expect(failed.split('Could not save goals').length - 1).toBe(1);
    // With a goal, no empty state, and Add goal is the tonal one under the list.
    const one = card([goal('Fund', 'sav', 15_000)]);
    expect(one).not.toContain('empty-state');
    expect(one).toContain('<button class="secondary">Add goal</button>');
  });

  test('the house style: no em or en dashes', () => {
    const html = card([goal('Trip', 'sav', 3000, { allocation: 1200, monthly_target: 100 }), goal('B', null, 5), goal('C', 'card', 5)]);
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  test('plans that can’t be read: said with the load’s error, the damaged ones offered for deletion, never one a later version saved', () => {
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1].trim()).filter(Boolean);
    const failed = { status: 'error' as const, error: 'Your saved goals could not be read, so they have been left untouched and editing is paused.', onRepaired: () => {} };
    const one = card([], { ...failed, damage: { unreadable: 1, unrecognised: 0 } });
    expect(text(one)).toContain('Your saved goals could not be read');
    expect(text(one)).toContain('The plan of one goal is damaged and can’t be read. Goals can’t be shown or changed until it is removed.');
    expect(text(one)).toContain('Deleting it keeps that goal, with its name, target and account, and no plan');
    expect(buttons(one)).toEqual(['Delete the damaged plan']);
    const newer = card([], { ...failed, damage: { unreadable: 0, unrecognised: 2 } });
    expect(text(newer)).toContain('The plans of 2 goals are in a form this version of Nya can’t read, though they look intact');
    expect(buttons(newer)).toEqual([]);
    // Both: removing the damaged ones isn't enough on its own, and it says so.
    const both = card([], { ...failed, damage: { unreadable: 2, unrecognised: 1 } });
    expect(text(both)).toContain('removing these isn’t enough on its own');
    expect(buttons(both)).toEqual(['Delete the damaged plans']);
    for (const html of [one, newer, both]) expect(html).not.toMatch(/[\u2013\u2014]/);
    // No count (the goals themselves can't be read, or storage was out of
    // reach): the error alone, nothing offered.
    expect(buttons(card([], failed))).toEqual([]);
    expect(text(card([], failed))).not.toContain('damaged');
  });
});

describe('the card, with the months in', () => {
  const months = ['2026-07', '2026-08', '2026-09'];
  const view = (goals: Goal[], flows: Map<string, any>, notes: string[] = []) =>
    text(renderToStaticMarkup(<GoalsCardView goals={goals} accounts={ACCOUNTS} onSave={async () => true} flows={{ status: 'ready', flows, notes }} />));

  test('what the server couldn’t read for the paces is said once, above the goals, in its words, as a caution', () => {
    const html = renderToStaticMarkup(
      <GoalsCardView goals={[goal('Fund', 'sav', 20_000)]} accounts={ACCOUNTS} onSave={async () => true} flows={{ status: 'ready', flows: new Map(), notes: ['Some recorded balances couldn’t be read, so a month whose end they hold reads as unknown'] }} />
    );
    expect(html).toMatch(/<div class="notice caution"><svg[^>]*>.*?<\/svg><div><span class="visually-hidden">Caution: <\/span>Some recorded balances couldn’t be read, so a month whose end they hold reads as unknown<\/div><\/div>/);
    expect(html.indexOf('notice caution')).toBeLessThan(html.indexOf('budget-row'));
    expect(html).not.toContain('stale-note');
  });

  test('a connection that stopped before the months: not "no contributions", and why, as a warning', () => {
    // Noon on Jun 10 in the machine's time zone, so Jun 10 in any.
    const stopped = { kind: 'stopped', institution: 'Chase', since: new Date('2026-06-10T12:00:00').toISOString() };
    const t = view([goal('Fund', 'sav', 20_000)], new Map([['sav', { source: 'transactions', months: months.map((month) => ({ month, amount: null, gaps: [stopped] })) }]]));
    expect(t).not.toContain('No contributions');
    expect(t).toContain('What went into Savings lately isn’t known, so neither is its pace');
    expect(t).toContain('What went into Savings lately isn’t known: Chase hasn’t synced since Jun 10.');
  });

  test('paced by its balance because Chase’s transactions couldn’t be read: said on the goal', () => {
    const t = view([goal('Fund', 'sav', 20_000)], new Map([['sav', { source: 'balances', months: months.map((month) => ({ month, amount: 500 })), fallback: { unreadable: 'Chase' } }]]));
    expect(t).toContain('Chase’s transactions couldn’t be read, so this goal is paced by Savings’s recorded balance instead.');
    expect(t).toContain('Paced by its recorded balance, which includes interest and market moves');
  });

  test('information reads as information, warnings as warnings, and the marker in words too', () => {
    const start = new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10);
    const end = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
    const html = renderToStaticMarkup(
      <GoalsCardView
        goals={[goal('Trip', 'sav', 20_000, { target_date: end }, { plan_start: { date: start, amount: 0 }, relinked: true }), goal('Fund', 'sav', 30_000)]}
        accounts={ACCOUNTS}
        onSave={async () => true}
        flows={{ status: 'ready', flows: new Map(), notes: [] }}
      />
    );
    expect(html).toContain('<p class="panel-note goal-note">Follows Savings, which was reconnected.</p>');
    expect(html).toMatch(/<p class="panel-note goal-note">To reach it by [^<]+, it would have \$[\d,]+\.\d\d by now\.<\/p>/);
    expect(html).toContain('<p class="panel-note goal-note">Counts the same $10,000.00 as Fund: give each an allocation to split it.</p>');
  });

  test('every goal archived: no "No goals yet" above the archived list', () => {
    const t = view([goal('Bike', 'sav', 900, { archived: true }, { archived_on: '2026-09-01', archived_amount: 950 })], new Map());
    expect(t).not.toContain('No goals yet');
    expect(t).toContain('1 archived · Show');
  });
});

describe('one notice at the top of Goals (design-system.md "Status and honesty" rule 3)', () => {
  const months = ['2026-07', '2026-08', '2026-09'];
  // Two accounts at Chase, so two goals can say the same of the bank.
  const accounts: GoalAccount[] = [...ACCOUNTS, { account_id: 'sav2', name: 'Rainy day', institution: 'Chase', balance: 4000, currency: 'USD', type: 'depository' }];
  const importing = { kind: 'importing', institution: 'Chase' };
  // Noon on Jun 10 in the machine's time zone, so Jun 10 in any.
  const stopped = { kind: 'stopped', institution: 'Chase', since: new Date('2026-06-10T12:00:00').toISOString() };
  /** Months known, the last one still importing: the pace may be off. */
  const known = { source: 'transactions', months: [{ month: months[0], amount: 375.5 }, { month: months[1], amount: 189.75 }, { month: months[2], amount: 330.1, gaps: [importing] }] };
  /** Every month short: what went in lately isn't known. */
  const unknown = { source: 'transactions', months: months.map((month) => ({ month, amount: null, gaps: [stopped] })) };
  const render = (goals: Goal[], flows: Map<string, any>, over: Partial<GoalFlowsState> = {}) =>
    renderToStaticMarkup(<GoalsCardView goals={goals} accounts={accounts} onSave={async () => true} flows={{ status: 'ready', flows, notes: [], ...over }} />);
  const count = (html: string, s: string) => html.split(s).length - 1;
  const OFF = 'The pace may be off: Chase is still importing older transactions.';
  const BADGE = '<span class="badge warn">Pace may be off</span>';

  test('a gap note two goals say word for word: said once at the top, in its words, as a caution, and each goal badged', () => {
    const goals = [goal('Fund', 'sav', 20_000, { monthly_target: 400 }), goal('Trip', 'sav2', 9000, { monthly_target: 100 })];
    const html = render(goals, new Map([['sav', known], ['sav2', known]]));
    expect(count(html, OFF)).toBe(1);
    expect(html).toMatch(new RegExp(`<div class="notice caution"><svg[^>]*>.*?</svg><div><span class="visually-hidden">Caution: </span>${OFF.replace(/[.]/g, '\\.')}</div></div>`));
    expect(html.indexOf(OFF)).toBeLessThan(html.indexOf('budget-row'));
    expect(html).not.toContain('stale-note');
    // A badge on each goal's line, beside its name.
    expect(count(html, BADGE)).toBe(2);
    for (const name of ['Fund', 'Trip']) expect(html).toContain(`<span class="budget-name">${name}</span> ${BADGE}</span>`);
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  test('a gap note only one goal says stays on that goal, as a warning, with no badge and no notice', () => {
    const goals = [goal('Fund', 'sav', 20_000, { monthly_target: 400 }), goal('Trip', 'sav2', 9000, { monthly_target: 100 })];
    const html = render(goals, new Map([['sav', known]]));
    expect(html).toContain(`<p class="stale-note goal-note">${OFF}</p>`);
    expect(count(html, OFF)).toBe(1);
    expect(html).not.toContain('notice');
    expect(html).not.toContain('badge');
  });

  test('no goal with a gap note: no notice and no badge', () => {
    const goals = [goal('Fund', 'sav', 20_000, { monthly_target: 400 }), goal('Trip', 'sav2', 9000, { monthly_target: 100 })];
    const clean = { source: 'transactions', months: months.map((month) => ({ month, amount: 250 })) };
    const html = render(goals, new Map([['sav', clean], ['sav2', clean]]));
    expect(html).not.toContain('notice');
    expect(html).not.toContain('badge');
    expect(html).not.toContain('stale-note');
  });

  test('what went into an account lately isn’t known, said by both its goals: once at the top, each badged that its pace isn’t known', () => {
    const said = 'What went into Savings lately isn’t known: Chase hasn’t synced since Jun 10.';
    const html = render([goal('Fund', 'sav', 20_000, { allocation: 6000 }), goal('Trip', 'sav', 9000)], new Map([['sav', unknown]]));
    expect(count(html, said)).toBe(1);
    expect(html.indexOf(said)).toBeLessThan(html.indexOf('budget-row'));
    expect(count(html, '<span class="badge warn">Pace not known</span>')).toBe(2);
    expect(html).not.toContain('Pace may be off');
    // Each goal's outlook still says so on the goal, as before.
    expect(count(html, 'so this goal’s own pace isn’t known')).toBe(2);
  });

  test('with what the server couldn’t read: gathered into one line that says how many and of what, every note in full', () => {
    const goals = [goal('Fund', 'sav', 20_000, { monthly_target: 400 }), goal('Trip', 'sav2', 9000, { monthly_target: 100 })];
    const note = 'Some recorded balances couldn’t be read, so a month whose end they hold reads as unknown';
    const html = render(goals, new Map([['sav', known], ['sav2', known]]), { notes: [note] });
    expect(html).toContain('<details class="notice-summary"><summary class="notice caution">');
    expect(text(html)).toContain('Caution: 2 notes: some data couldn’t be read and a goal’s pace may be off');
    expect(count(html, note)).toBe(1);
    expect(count(html, OFF)).toBe(1);
    expect(count(html, BADGE)).toBe(2);
  });

  test('the months couldn’t be read: said at the top, in its words, as a caution, when a goal is projected', () => {
    const t = (goals: Goal[]) => render(goals, new Map(), { status: 'error', flows: null });
    const said = 'How much went into your accounts couldn’t be read just now, so goals are projected at their monthly targets only.';
    expect(t([goal('Fund', 'sav', 20_000, { monthly_target: 400 })])).toMatch(new RegExp(`<div class="notice caution"><svg[^>]*>.*?</svg><div><span class="visually-hidden">Caution: </span>${said.replace(/[.]/g, '\\.')}</div></div>`));
    // No goal projected: nothing to say it of.
    expect(t([goal('Fund', null, 20_000)])).not.toContain('notice');
  });

  test('no title of its own: the Budgets bar names the segment', () => {
    for (const html of [render([goal('Fund', 'sav', 20_000)], new Map()), card([], { status: 'loading' }), card([], { status: 'error', error: 'Your saved goals could not be read' }), card([])]) {
      expect(html).not.toContain('inst-name');
      expect(html).not.toContain('inst-header');
      expect(html).not.toContain('>Goals<');
    }
  });
});

describe('the editor', () => {
  const sheet = (g: Goal | null, goals: Goal[]) =>
    text(renderToStaticMarkup(<GoalSheet open goal={g} goals={goals} accounts={ACCOUNTS} flows={null} today={TODAY} saveError={null} onClose={() => {}} onSave={async () => true} />));

  test('every field, and the accounts it offers: no hidden account, card or loan', () => {
    const t = sheet(null, []);
    for (const label of ['Name', 'Target', 'Account', 'Set part of the balance aside for this goal', 'Monthly target (optional)', 'Target date (optional)']) expect(t).toContain(label);
    expect(t).toContain('Savings (Chase)');
    expect(t).not.toContain('Visa');
    expect(t).not.toContain('Old savings');
    expect(t).toContain('Add goal');
  });

  test('a goal reached is archived, not deleted; one not reached may be either', () => {
    const reached = goal('Fund', 'sav', 8000);
    const t = sheet(reached, [reached]);
    expect(t).toContain('Archive goal');
    expect(t).not.toContain('Delete goal');
    expect(t).toContain('Reached. Archive it to keep it');
    const going = goal('Fund', 'sav', 80_000);
    const u = sheet(going, [going]);
    expect(u).toContain('Archive goal');
    expect(u).toContain('Delete goal');
  });

  test('a goal on a card keeps its account listed, marked', () => {
    const g = goal('Old', 'card', 500);
    expect(sheet(g, [g])).toContain('Visa (Chase) · owed, not saved');
  });

  test('an account that ended isn’t offered; a goal on one keeps it listed, marked, and nothing more can be set aside from it', () => {
    const ended = [{ account_id: 'sav', lifecycle: { state: 'left' as const, on: '2026-09-30' }, label: { name: 'Savings', institution: 'Chase' }, type: 'depository' }];
    const accounts = withAccountEnds(ACCOUNTS, ended);
    const render = (g: Goal | null, goals: Goal[]) =>
      text(renderToStaticMarkup(<GoalSheet open goal={g} goals={goals} accounts={accounts} flows={null} today={TODAY} saveError={null} onClose={() => {}} onSave={async () => true} />));
    expect(render(null, [])).not.toContain('Savings');
    const g = goal('Trip', 'sav', 3000, { allocation: 1000 });
    expect(render(g, [g])).toContain('Savings (Chase) · no longer yours');
    const opts = { goal: g, goals: [g], accounts, today: '2026-10-10', newId: 'n' };
    // Kept as it is, it saves; raised, it says why.
    expect(readDraft(draftOf(g), opts).ready).toBe(true);
    expect(readDraft({ ...draftOf(g), allocation: '1500' }, opts).errors).toEqual(['Nothing can be set aside from Savings: it isn’t yours from Sep 30, 2026.']);
  });

  test('the box to set part of the balance aside: checked with an allocation, never checked without an account', () => {
    const html = (g: Goal) => renderToStaticMarkup(<GoalSheet open goal={g} goals={[g]} accounts={ACCOUNTS} flows={null} today={TODAY} saveError={null} onClose={() => {}} onSave={async () => true} />);
    const box = (h: string) => h.match(/<input type="checkbox"[^>]*>/)![0];
    const allocated = html(goal('a', 'sav', 9000, { allocation: 3000 }));
    expect(box(allocated)).toContain('checked');
    expect(box(allocated)).not.toContain('disabled');
    // No account, as "No account" leaves it: nothing set aside, and Save open.
    const none = html(goal('a', null, 9000, { allocation: 3000 }));
    expect(box(none)).not.toContain('checked');
    // Save in the sheet's footer, after Cancel.
    expect(none).toMatch(/<div class="sheet-footer"><button type="button" class="btn secondary">Cancel<\/button><button type="button" class="btn">Save<\/button><\/div>/);
  });
});

describe('the editor’s checks are the server’s', () => {
  const base = { goal: null, goals: [] as Goal[], accounts: ACCOUNTS, today: '2026-10-10', newId: 'new-id' };
  const draft = (over: Partial<ReturnType<typeof draftOf>>) => ({ ...draftOf(null), name: 'Trip', target: '3000', account: 'sav', ...over });

  test('an allocation within what is free is taken; one more is refused, saying how much is free', () => {
    const goals = [goal('a', 'sav', 9000, { allocation: 6000 })];
    expect(readDraft(draft({ allocate: true, allocation: '4000' }), { ...base, goals })).toMatchObject({ ready: true, errors: [], room: 4000 });
    const over = readDraft(draft({ allocate: true, allocation: '4000.01' }), { ...base, goals });
    expect(over.ready).toBe(false);
    expect(over.errors).toEqual(['Savings has $4,000.00 you can set aside for this goal.']);
  });

  test('after the balance fell, a goal may keep what it has, or less, never more', () => {
    const accounts = ACCOUNTS.map((a) => (a.account_id === 'sav' ? { ...a, balance: 6000 } : a));
    const mine = goal('b', 'sav', 9000, { allocation: 3500.5 });
    const goals = [goal('a', 'sav', 9000, { allocation: 4000 }), mine];
    const opts = { ...base, accounts, goals, goal: mine };
    expect(readDraft(draftOf(mine), opts).ready).toBe(true);
    expect(readDraft({ ...draftOf(mine), allocation: '3000' }, opts).ready).toBe(true);
    expect(readDraft({ ...draftOf(mine), allocation: '3500.51' }, opts).errors).toEqual(['Savings has $3,500.50 you can set aside for this goal.']);
  });

  test('an allocation kept as it is saves, even on an account that can’t be counted just now', () => {
    const mine = goal('b', 'nobal', 900, { allocation: 300 });
    expect(readDraft(draftOf(mine), { ...base, goals: [mine], goal: mine }).ready).toBe(true);
    expect(readDraft({ ...draftOf(mine), allocation: '301' }, { ...base, goals: [mine], goal: mine }).errors).toEqual([
      'Nothing can be set aside from New account: no balance is known for it yet.',
    ]);
  });

  test('nothing allocated is a choice: 0 is taken', () => {
    expect(readDraft(draft({ allocate: true, allocation: '0' }), base)).toMatchObject({ ready: true, entry: { plan: { allocation: 0 } } });
  });

  test('nothing can be set aside from a hidden account, a card, or one with no balance', () => {
    expect(readDraft(draft({ account: 'hid', allocate: true, allocation: '1' }), base).errors).toEqual(['Nothing can be set aside from Old savings: it is hidden.']);
    expect(readDraft(draft({ account: 'card', allocate: true, allocation: '1' }), base).errors).toEqual(['Nothing can be set aside from Visa: its balance is owed, not saved.']);
    expect(readDraft(draft({ account: 'nobal', allocate: true, allocation: '1' }), base).errors).toEqual(['Nothing can be set aside from New account: no balance is known for it yet.']);
  });

  test('in the account’s currency: whole yen, the yen balance', () => {
    const read = readDraft(draft({ account: 'yen', target: '200000', allocate: true, allocation: '1500.4' }), base);
    expect(read).toMatchObject({ currency: 'JPY', ready: true, entry: { plan: { allocation: 1500 } } });
    expect(readDraft(draft({ account: 'yen', target: '200000', allocate: true, allocation: '100001' }), base).errors[0]).toContain('¥100,000');
  });

  test('a target date from today on, or the one it already has', () => {
    expect(readDraft(draft({ date: '2026-10-09' }), base).errors).toEqual(['Pick a target date from today on.']);
    expect(readDraft(draft({ date: '2026-10-10' }), base).ready).toBe(true);
    const old = goal('t', 'sav', 3000, { target_date: '2026-01-01' });
    expect(readDraft({ ...draftOf(old) }, { ...base, goal: old, goals: [old] }).ready).toBe(true);
  });

  test('amounts that aren’t: said', () => {
    expect(readDraft(draft({ target: 'lots' }), base).errors).toEqual(['Enter a target, like 5000.']);
    expect(readDraft(draft({ monthly: '-5' }), base).errors).toEqual(['Enter a monthly target, like 250.']);
    expect(readDraft(draft({ name: ' ' }), base).ready).toBe(false);
  });

  test('"No account" sets nothing aside, in the same step, and saves', () => {
    const mine = goal('b', 'sav', 9000, { allocation: 3000, monthly_target: 100 });
    const opts = { ...base, goals: [mine], goal: mine };
    const none = pickAccount(draftOf(mine), '');
    expect(none.allocate).toBe(false);
    const read = readDraft(none, opts);
    expect(read).toMatchObject({ ready: true, errors: [], entry: { account_id: null, plan: { monthly_target: 100 } } });
    expect(read.entry.plan).not.toHaveProperty('allocation');
    // What was typed for it stays, for an account picked again; another
    // account keeps the box as it was.
    expect(pickAccount(none, 'sav')).toMatchObject({ allocate: false, allocation: '3000' });
    expect(pickAccount(draftOf(mine), 'yen')).toMatchObject({ allocate: true, allocation: '3000' });
    // A box left checked with no account sets nothing aside, and stops nothing.
    expect(readDraft({ ...draftOf(mine), account: '' }, opts)).toMatchObject({ ready: true, errors: [], entry: { account_id: null } });
  });

  test('the goal a save sends: its plan, and a new goal’s id', () => {
    expect(readDraft(draft({ monthly: '250', date: '2027-06-01' }), base).entry).toEqual({
      id: 'new-id',
      name: 'Trip',
      target: 3000,
      account_id: 'sav',
      plan: { monthly_target: 250, target_date: '2027-06-01' },
    });
  });
});

describe('archiving from the editor', () => {
  const mine = goal('b', 'sav', 9000, { allocation: 3000, monthly_target: 100 }, { name: 'Trip' });
  const opts = { goal: mine, goals: [mine], accounts: ACCOUNTS, today: '2026-10-10' };

  test('as saved, when nothing was changed: archived, its allocation released', () => {
    expect(archivedGoal(draftOf(mine), opts)).toEqual({ ...mine, plan: { monthly_target: 100, archived: true } });
  });

  test('with what was typed, which would otherwise be lost', () => {
    expect(archivedGoal({ ...draftOf(mine), name: 'Trip to Japan', target: '9500', monthly: '' }, opts)).toEqual({
      id: 'b',
      name: 'Trip to Japan',
      target: 9500,
      account_id: 'sav',
      plan: { archived: true },
    });
    // What was typed for the allocation doesn't matter: archiving releases it.
    expect(archivedGoal({ ...draftOf(mine), allocation: '999999' }, opts)?.plan).toEqual({ monthly_target: 100, archived: true });
  });

  test('waits while what was typed can’t be saved, rather than drop it', () => {
    expect(archivedGoal({ ...draftOf(mine), target: 'lots' }, opts)).toBeNull();
    expect(archivedGoal({ ...draftOf(mine), name: ' ' }, opts)).toBeNull();
  });
});

describe('the months, as the card reads them', () => {
  test('a good answer, each account’s months checked', () => {
    const read = readFlowsAnswer({ months: ['2026-07'], flows: { sav: { source: 'transactions', months: [{ month: '2026-07', amount: 10 }] } }, notes: ['x', 3] });
    expect(read?.flows.get('sav')?.months[0].amount).toBe(10);
    expect(read?.notes).toEqual(['x']);
  });

  test('anything else reads as not loaded, never as months with nothing in them', () => {
    expect(readFlowsAnswer(null)).toBeNull();
    expect(readFlowsAnswer({ flows: [] })).toBeNull();
    expect(readFlowsAnswer({ flows: { sav: { source: 'guess', months: [] } } })).toBeNull();
    expect(readFlowsAnswer({ flows: { sav: { source: 'balances', months: [{ month: '2026-07', amount: '10' }] } } })).toBeNull();
  });
});
