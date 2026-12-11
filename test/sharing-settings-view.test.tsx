import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, type FakeElement, fakeClock } from './mini-dom';

// Settings > Sharing (components/Sharing.tsx SharingSettings), used as a
// person would (react-dom/client over test/mini-dom.ts), with the sharing
// routes answered here: the list is in place, a person opens in a sheet of
// their own with What they see one level deeper and Back to come out of it,
// the sheet keeps its content while it slides away, Cancel and Save are its
// footer, and Save ends on a done line that takes focus. Remove, Block and
// Clear the record each ask first in a level of the sheet (Cancel first and
// with focus, the action in .btn.danger, a failure kept in its footer), and
// clearing the list's damaged records asks in a sheet of its own. Never
// window.confirm. Once a person is removed or blocked (their row gone with
// them) focus lands on the People card's title under the line saying so.

const dom = installDom();
const g = globalThis as Record<string, unknown>;
const realFetch = globalThis.fetch;
const realConfirm = (dom.document.defaultView as Record<string, unknown>).confirm;
afterAll(() => {
  globalThis.fetch = realFetch;
  (dom.document.defaultView as Record<string, unknown>).confirm = realConfirm;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
// React's client reads what the document supports once, when it loads: it is
// loaded afresh, after this file put a document there.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { SharingSettings } = await import('@/components/Sharing');

(g as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Conn = { id: string; label: string; introduced_as: string | null; since: string; sharing: Record<string, string>; expires_at: string | null; views?: Record<string, unknown> };
type Account = { id: string; label: string; institution?: string; name?: string; waiting?: boolean };
const ONE_ACCOUNT: Account[] = [{ id: 'a', label: 'Chase Checking ••1111' }];
// The accounts the server lists (a hidden one is never among them).
let accounts: Account[] = ONE_ACCOUNT;
const PAT: Conn = { id: 'c1', label: 'Pat', introduced_as: 'Patricia', since: '2026-09-28', sharing: { a: 'balance' }, expires_at: null };
const RECORD_ID = 'f'.repeat(32);
let connections: Conn[] = [];
let blocked: { id: string; label: string }[] = [];
let damaged: string[] = [];
// My record on the connection can't be read.
let recordUnreadable = false;
// The next PUT or DELETE is turned away with these words.
let refusePut: string | null = null;
let refuseDelete: string | null = null;
// The next read of the list answers 200 with a body that isn't JSON.
let brokenRead = false;
// PUTs are answered this many milliseconds late.
let slowPut = 0;
const asked: string[] = [];
const bodies: Record<string, unknown>[] = [];
beforeEach(() => {
  connections = [{ ...PAT }];
  accounts = ONE_ACCOUNT;
  blocked = [];
  damaged = [];
  recordUnreadable = false;
  refusePut = null;
  refuseDelete = null;
  brokenRead = false;
  slowPut = 0;
  asked.length = 0;
  bodies.length = 0;
});

globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = String(url).split('?')[0];
  asked.push(`${method} ${path}`);
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  if (body) bodies.push(body);
  if (method !== 'GET' && (method === 'PUT' ? refusePut : refuseDelete)) {
    const error = method === 'PUT' ? refusePut : refuseDelete;
    if (method === 'PUT') refusePut = null;
    else refuseDelete = null;
    return Response.json({ error }, { status: 409 });
  }
  if (path === '/api/connections' && method === 'DELETE') {
    const c = connections.find((x) => x.id === body.id);
    connections = connections.filter((x) => x.id !== body.id);
    blocked = blocked.filter((b) => b.id !== body.id);
    if (body.block && c) blocked.push({ id: c.id, label: c.label });
    return Response.json({ removed: true });
  }
  if (path === '/api/connections' && method === 'PUT') {
    if (slowPut) await new Promise((resolve) => setTimeout(resolve, slowPut));
    connections = connections.map((c) => (c.id === body.id ? { ...c, ...(body.label ? { label: body.label } : {}), ...('expires_at' in body ? { expires_at: body.expires_at } : {}) } : c));
    return Response.json({ saved: true });
  }
  if (path === '/api/connections' && brokenRead) {
    brokenRead = false;
    return new Response('<html>cut off', { status: 200 });
  }
  if (path === '/api/connections') return Response.json({ enabled: true, connections, blocked, accounts });
  if (path === '/api/connections/access-log' && method === 'DELETE') {
    damaged = damaged.filter((d) => d !== body.id);
    if (body.id === RECORD_ID) recordUnreadable = false;
    return Response.json({ cleared: true });
  }
  if (path === '/api/connections/access-log') return Response.json({ damaged, maybe_connected: false });
  if (path === '/api/connections/records')
    return Response.json({
      connection: 'c1',
      record_id: RECORD_ID,
      record_since: '2026-09-28T10:00:00.000Z',
      shown_to_them: recordUnreadable ? { days: null, problem: 'unreadable' } : { days: [], total_days: 0 },
      shown_to_me: { days: [], total_days: 0 },
    });
  if (path === '/api/connections/preview') return Response.json({ connection: 'c1', view: null });
  return new Response(null, { status: 404 });
}) as typeof fetch;
// Nothing here may ask through the browser's own dialog.
(dom.document.defaultView as Record<string, unknown>).confirm = () => {
  throw new Error('window.confirm was called');
};

const pass = fakeClock();
const settle = (ms = 5) => pass(ms);
const all = (root: FakeElement, pick: (e: FakeElement) => boolean) => root.findAll(pick);
const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
const button = (root: FakeElement, label: string) => all(root, (e) => e.tagName === 'BUTTON' && (e.textContent.trim() === label || e.getAttribute('aria-label') === label))[0];
const dialog = () => all(dom.document.body, (e) => e.getAttribute('role') === 'dialog')[0];
const footerOf = (d: FakeElement) => all(d, (e) => classOf(e).includes('sheet-footer'))[0];
const buttonsIn = (el: FakeElement) => all(el, (e) => e.tagName === 'BUTTON').map((b) => [b.textContent.trim(), b.getAttribute('class')]);
/** An action row, by its title. */
const row = (within: FakeElement, title: string) =>
  all(within, (e) => e.tagName === 'BUTTON' && classOf(e).includes('list-row') && all(e, (t) => classOf(t).includes('list-row-title'))[0]?.textContent === title)[0];
const personRows = (host: FakeElement) => all(host, (e) => e.tagName === 'BUTTON' && e.getAttribute('class') === 'list-row' && e.getAttribute('aria-haspopup') === 'dialog' && !e.textContent.startsWith('See what'));
const focused = () => dom.document.activeElement;
/** A select's chosen option's value, as React marks it. */
const chosen = (select: FakeElement) => select.findAll((e) => e.tagName === 'OPTION' && (e as unknown as { selected: boolean }).selected)[0]?.getAttribute('value');
/** Classes an ad blocker's social-share filters hide (##.share-row). */
const shareClasses = (el: FakeElement) => all(el, (e) => /\bshare/.test(e.getAttribute('class') ?? '')).map((e) => e.getAttribute('class'));
const press = async (el: FakeElement | undefined, ms = 20) => {
  if (!el) throw new Error('nothing to press');
  // A browser focuses a button as it is pressed.
  el.focus();
  act(() => click(el));
  await settle(ms);
};

async function mount() {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<SharingSettings />));
  await settle();
  return {
    host,
    done: async () => {
      act(() => root.unmount());
      await settle(360);
    },
  };
}

describe('Settings > Sharing', () => {
  test('the list in place, each person in their own sheet, and focus after a removal', async () => {
    blocked = [
      { id: 'c8', label: 'Ex' },
      { id: 'c9', label: 'Old' },
    ];
    const { host, done } = await mount();
    expect(asked).toEqual(['GET /api/connections', 'GET /api/connections/access-log']);

    // In place: the invite, the people and the blocked, no sheet open.
    expect(all(host, (e) => e.tagName === 'H2').map((h) => h.textContent.trim())).toEqual(['Invite someone', 'People', 'Blocked']);
    expect(dialog()).toBeUndefined();
    const first = personRows(host)[0];
    expect(first.getAttribute('aria-haspopup')).toBe('dialog');
    expect(first.textContent).toContain('Pat');

    // A person opens in their sheet, with their records asked for. (A browser
    // focuses a button as it is pressed: the sheet hands focus back to it.)
    await press(first, 5);
    expect(asked).toContain('GET /api/connections/records');
    expect(dialog().getAttribute('aria-label')).toBe('Pat');
    expect(button(dialog(), 'Back')).toBeUndefined();
    expect(dialog().textContent).toContain('What you call them');
    expect(shareClasses(dialog())).toEqual([]);

    // What they see is one level in, with Back, and without the person's
    // footer; Back lands on the row that opened it.
    await press(row(dialog(), 'See what Pat sees'), 5);
    expect(dialog().getAttribute('aria-label')).toBe('What Pat sees');
    expect(footerOf(dialog())).toBeUndefined();
    expect(shareClasses(dialog())).toEqual([]);
    act(() => click(button(dialog(), 'Back')));
    await settle();
    expect(dialog().getAttribute('aria-label')).toBe('Pat');
    expect(focused()).toBe(row(dialog(), 'See what Pat sees'));

    // Closed, it keeps Pat's content while it slides away, then goes.
    act(() => click(button(dialog(), 'Close')));
    expect(dialog().getAttribute('aria-label')).toBe('Pat');
    expect(dialog().textContent).toContain('What you call them');
    await settle(360);
    expect(dialog()).toBeUndefined();

    // Remove asks first, in a level of the sheet: what it does, Cancel first
    // and with focus, then Remove in danger, and nothing of the person's
    // sheet under it (no Save beside Remove).
    await press(personRows(host)[0], 5);
    const remove = row(dialog(), 'Remove');
    expect(remove.getAttribute('class')).toBe('list-row neg');
    expect(remove.textContent).toBe('RemoveAsks first.');
    await press(remove, 5);
    expect(dialog().getAttribute('aria-label')).toBe('Remove Pat');
    expect(dialog().textContent).toContain('Remove Pat?');
    expect(dialog().textContent).toContain('Everything shared both ways ends, and both records of showings go with it. This can’t be undone.');
    expect(dialog().textContent).not.toContain('What you call them');
    expect(buttonsIn(footerOf(dialog()))).toEqual([
      ['Cancel', 'btn secondary'],
      ['Remove', 'btn danger'],
    ]);
    expect(focused()).toBe(button(footerOf(dialog()), 'Cancel'));
    expect(shareClasses(dialog())).toEqual([]);
    expect(asked).not.toContain('DELETE /api/connections');

    // Cancel goes back to the person, focus on the row that asked.
    act(() => click(button(footerOf(dialog()), 'Cancel')));
    await settle();
    expect(dialog().getAttribute('aria-label')).toBe('Pat');
    expect(focused()).toBe(row(dialog(), 'Remove'));
    expect(asked).not.toContain('DELETE /api/connections');

    // Asked again and confirmed: the row is gone, so focus goes to People,
    // under the line saying what was done. The sheet keeps the level that
    // asked while it slides away.
    await press(row(dialog(), 'Remove'), 5);
    await press(button(footerOf(dialog()), 'Remove'));
    expect(asked.filter((a) => a === 'DELETE /api/connections')).toHaveLength(1);
    expect(bodies.at(-1)).toEqual({ id: 'c1', block: false });
    expect(personRows(host)).toHaveLength(0);
    expect(dialog().getAttribute('aria-label')).toBe('Remove Pat');
    expect(focused().getAttribute('id')).toBe('sharing-people-title');
    const status = all(host, (e) => e.getAttribute('role') === 'status')[0];
    expect(status.textContent).toBe('Done: Removed.');
    expect(host.textContent).toContain('No one yet.');
    await settle(360);
    expect(dialog()).toBeUndefined();

    // Unblocked: the row is gone with them, so focus goes to the Blocked
    // card's title while it has someone, then to People once it is gone.
    const unblock = () => all(host, (e) => e.tagName === 'BUTTON' && e.textContent.trim() === 'Unblock');
    await press(unblock()[0]);
    expect(unblock()).toHaveLength(1);
    expect(focused().getAttribute('id')).toBe('sharing-blocked-title');
    expect(status.textContent).toBe('Done: Unblocked.');
    await press(unblock()[0]);
    expect(all(host, (e) => e.getAttribute('id') === 'sharing-blocked-title')).toHaveLength(0);
    expect(focused().getAttribute('id')).toBe('sharing-people-title');

    await done();
  });

  test('Block asks first too; a refusal stays in its footer, beside Block; once blocked, they are under Blocked', async () => {
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    await press(row(dialog(), 'Block'), 5);
    expect(dialog().getAttribute('aria-label')).toBe('Block Pat');
    expect(dialog().textContent).toContain('Block Pat?');
    expect(dialog().textContent).toContain(
      'Everything shared both ways ends, and they can’t connect with you again. Both records of showings go with it, and unblocking them later doesn’t bring this connection back.'
    );
    expect(buttonsIn(footerOf(dialog()))).toEqual([
      ['Cancel', 'btn secondary'],
      ['Block', 'btn danger'],
    ]);
    expect(focused()).toBe(button(footerOf(dialog()), 'Cancel'));
    expect(shareClasses(dialog())).toEqual([]);

    // Turned away: said in the level's footer, which Block names; the level stays.
    refuseDelete = 'Something went wrong.';
    await press(button(footerOf(dialog()), 'Block'));
    expect(dialog().getAttribute('aria-label')).toBe('Block Pat');
    const note = all(footerOf(dialog()), (e) => classOf(e).includes('sheet-footer-note'))[0];
    expect(note.textContent).toBe('Critical: Something went wrong.');
    expect(all(note, (e) => e.getAttribute('role') === 'alert')).toHaveLength(1);
    expect(button(footerOf(dialog()), 'Block').getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    // Not said on the list behind it.
    expect(all(host, (e) => classOf(e).includes('critical') && !dialog().findAll((d) => d === e).length)).toHaveLength(0);

    // Tried again: blocked, the sheet goes, and focus lands on People.
    await press(button(footerOf(dialog()), 'Block'));
    expect(bodies.at(-1)).toEqual({ id: 'c1', block: true });
    expect(personRows(host)).toHaveLength(0);
    expect(focused().getAttribute('id')).toBe('sharing-people-title');
    expect(all(host, (e) => e.getAttribute('role') === 'status')[0].textContent).toBe('Done: Blocked.');
    await settle(360);
    expect(dialog()).toBeUndefined();
    expect(all(host, (e) => e.tagName === 'H2').map((h) => h.textContent.trim())).toEqual(['Invite someone', 'People', 'Blocked']);
    await done();
  });

  test('Cancel and Save are the footer; after Save a done line says so in the sheet and takes focus; a failed Save is said beside it', async () => {
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    expect(buttonsIn(footerOf(dialog()))).toEqual([
      ['Cancel', 'btn secondary'],
      ['Save', 'btn'],
    ]);
    // The body's status region is there before anything is said in it.
    const status = () => all(dialog(), (e) => e.getAttribute('role') === 'status' && e.tagName === 'DIV')[0];
    expect(status().textContent).toBe('');

    const name = all(dialog(), (e) => e.tagName === 'LABEL' && e.textContent.startsWith('What you call them'))[0].findAll((e) => e.tagName === 'INPUT')[0];
    act(() => type(name, 'Patty'));
    await press(button(footerOf(dialog()), 'Save'));
    expect(asked).toContain('PUT /api/connections');
    expect(bodies.at(-1)).toMatchObject({ id: 'c1', label: 'Patty' });
    // Still open, on the person, the done line in the always-present region,
    // with focus on it; nothing in the footer's note.
    expect(dialog().getAttribute('aria-label')).toBe('Patty');
    expect(status().textContent).toBe('Done: Saved.');
    const line = all(status(), (e) => classOf(e).includes('notice'))[0];
    expect(classOf(line)).toEqual(['notice', 'done']);
    expect(focused()).toBe(line);
    expect(all(footerOf(dialog()), (e) => classOf(e).includes('sheet-footer-note'))).toHaveLength(0);

    // A failed Save: why, beside it in the footer, which Save names; no done line.
    refusePut = 'That couldn’t be saved.';
    await press(button(footerOf(dialog()), 'Save'));
    const note = all(footerOf(dialog()), (e) => classOf(e).includes('sheet-footer-note'))[0];
    expect(note.textContent).toBe('Critical: That couldn’t be saved.');
    expect(all(note, (e) => e.getAttribute('role') === 'alert')).toHaveLength(1);
    expect(button(footerOf(dialog()), 'Save').getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    expect(status().textContent).toBe('');

    // Cancel leaves the sheet, as closing does.
    act(() => click(button(footerOf(dialog()), 'Cancel')));
    await settle(360);
    expect(dialog()).toBeUndefined();
    await done();
  });

  test('a list that can’t be read again after a removal says so and leaves nothing waiting', async () => {
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    await press(row(dialog(), 'Remove'), 5);
    brokenRead = true;
    await press(button(footerOf(dialog()), 'Remove'));
    await settle(360);
    // The removal went through, so the sheet goes; the list says it couldn't
    // be read again, and nothing is left waiting on it.
    expect(asked).toContain('DELETE /api/connections');
    expect(dialog()).toBeUndefined();
    expect(host.textContent).toContain('Could not load sharing.');
    expect(all(host, (e) => e.tagName === 'BUTTON' && e.getAttribute('disabled') !== null)).toEqual([]);
    await done();
  });

  test('a Save that ends after its sheet was closed leaves focus where closing put it', async () => {
    const { host, done } = await mount();
    const first = personRows(host)[0];
    await press(first, 5);
    slowPut = 100;
    await press(button(footerOf(dialog()), 'Save'), 5);
    act(() => click(button(dialog(), 'Close')));
    await settle(5);
    expect(focused()).toBe(first);
    // The save lands while the sheet slides away: its line isn't focused.
    await settle(150);
    expect(asked).toContain('PUT /api/connections');
    expect(focused()).toBe(personRows(host)[0]);
    await settle(360);
    expect(dialog()).toBeUndefined();
    expect(focused()).toBe(personRows(host)[0]);
    await done();
  });

  test('Set all: the accounts differ, so none is picked; a press sets each with a balance, never one waiting or hidden; Save sends it', async () => {
    accounts = [
      { id: 'a', label: 'Chase Checking', institution: 'Chase', name: 'Checking' },
      { id: 'b', label: 'Chase Card', institution: 'Chase', name: 'Card' },
      { id: 'c', label: 'Vanguard Brokerage', institution: 'Vanguard', name: 'Brokerage' },
      { id: 'w', label: 'Ally Savings', institution: 'Ally', name: 'Savings', waiting: true },
    ];
    connections = [{ ...PAT, sharing: { a: 'transactions', b: 'balance', c: 'exists', w: 'balance', hidden_one: 'balance' } }];
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    const control = () => all(dialog(), (e) => e.tagName === 'FIELDSET' && classOf(e).includes('level-all'))[0];
    const chips = () => all(control(), (e) => e.tagName === 'BUTTON');
    const chip = (word: string) => chips().find((b) => b.textContent.trim() === word)!;
    const select = (label: string) => all(dialog(), (e) => e.tagName === 'SELECT' && e.getAttribute('aria-label') === `What they see of ${label}`)[0];
    const said = () => all(control(), (e) => e.getAttribute('role') === 'status')[0];

    // Counted: the three with a balance. Four chips, each a button of its
    // own (no radio group), none on while the accounts differ; the line says
    // why and names the one waiting, which keeps its choice.
    const legend = all(control(), (e) => e.tagName === 'LEGEND')[0].textContent;
    expect(legend).toBe('Set all 3 accounts');
    expect(legend.length).toBeLessThanOrEqual(25);
    expect(chips().map((b) => [b.textContent.trim(), b.getAttribute('class'), b.getAttribute('aria-pressed'), b.getAttribute('role')])).toEqual([
      ['Not shared', 'chip', 'false', null],
      ['That it exists', 'chip', 'false', null],
      ['Balance', 'chip', 'false', null],
      ['Balance and transactions', 'chip', 'false', null],
    ]);
    const note = all(control(), (e) => e.tagName === 'P' && e.getAttribute('id') === control().getAttribute('aria-describedby'))[0];
    expect(note.textContent).toBe(
      'They’re set differently now, so none is picked. A choice sets every account listed here but Savings, which waits for its balance and keeps its choice. Save sends it.'
    );
    expect(said().textContent).toBe('');
    expect(shareClasses(dialog())).toEqual([]);
    expect(all(dialog(), (e) => classOf(e).includes('peer-row'))).toHaveLength(4);

    // A press sets the three in the draft, and nothing is sent.
    await press(chip('Balance'));
    expect(['Chase Checking', 'Chase Card', 'Vanguard Brokerage', 'Ally Savings'].map((l) => chosen(select(l)))).toEqual([
      'balance',
      'balance',
      'balance',
      'balance',
    ]);
    expect(chip('Balance').getAttribute('aria-pressed')).toBe('true');
    expect(note.textContent).toBe('A choice sets every account listed here but Savings, which waits for its balance and keeps its choice. Save sends it.');
    expect(said().textContent).toBe('All 3 set to Balance. Not saved yet: Save sends it.');
    expect(asked).not.toContain('PUT /api/connections');

    // Then Not shared: the waiting one still keeps its level.
    await press(chip('Not shared'));
    expect(chosen(select('Ally Savings'))).toBe('balance');
    expect(said().textContent).toBe('All 3 set to Not shared. Not saved yet: Save sends it.');

    // Save sends the draft: the three at Not shared, the waiting one as it
    // was, the hidden one unnamed (the server keeps it as it is).
    await press(button(footerOf(dialog()), 'Save'));
    expect(bodies.at(-1)).toMatchObject({ id: 'c1', accounts: { a: 'none', b: 'none', c: 'none', w: 'balance' } });
    expect(Object.keys((bodies.at(-1) as { accounts: object }).accounts)).not.toContain('hidden_one');
    expect(said().textContent).toBe('');
    await done();
  });

  test('Set all: one account changed after empties the line; Not shared says what else they still see; Cancel puts them back; one account, no control', async () => {
    accounts = [
      { id: 'a', label: 'Chase Checking', institution: 'Chase', name: 'Checking' },
      { id: 'b', label: 'Chase Card', institution: 'Chase', name: 'Card' },
    ];
    connections = [{ ...PAT, sharing: { a: 'balance', b: 'balance' }, views: { net_worth: { detail: 'total', accounts: false } } }];
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    const control = () => all(dialog(), (e) => e.tagName === 'FIELDSET' && classOf(e).includes('level-all'))[0];
    const chip = (word: string) => all(control(), (e) => e.tagName === 'BUTTON' && e.textContent.trim() === word)[0];
    const select = (label: string) => all(dialog(), (e) => e.tagName === 'SELECT' && e.getAttribute('aria-label') === `What they see of ${label}`)[0];
    const said = () => all(control(), (e) => e.getAttribute('role') === 'status')[0];

    // Both at Balance: that chip is on, and the line has no "differently".
    expect(chip('Balance').getAttribute('aria-pressed')).toBe('true');
    expect(control().textContent).toContain('A choice sets every account listed here. Save sends it.');
    // Pressing the chip that is on changes nothing: nothing is said.
    await press(chip('Balance'));
    expect(said().textContent).toBe('');

    // Not shared for both: More than accounts is left as it is, and said.
    await press(chip('Not shared'));
    expect(said().textContent).toBe('All 2 set to Not shared. Not saved yet: Save sends it. Pat would still see your net worth, under More than accounts.');

    // One account changed on its own: the line goes, and no chip is on.
    act(() => type(select('Chase Card'), 'exists'));
    await settle();
    expect(said().textContent).toBe('');
    expect(all(control(), (e) => e.getAttribute('aria-pressed') === 'true')).toHaveLength(0);

    // Cancel drops it all: opened again, both are at Balance, as saved.
    await press(chip('That it exists'));
    act(() => click(button(footerOf(dialog()), 'Cancel')));
    await settle(360);
    expect(dialog()).toBeUndefined();
    expect(asked).not.toContain('PUT /api/connections');
    await press(personRows(host)[0], 5);
    expect([select('Chase Checking'), select('Chase Card')].map((s) => chosen(s))).toEqual(['balance', 'balance']);
    expect(said().textContent).toBe('');
    act(() => click(button(dialog(), 'Close')));
    await settle(360);
    await done();

    // Ended, and kept ended by Save: Not shared says nothing of what else
    // they'd see, since they see nothing.
    connections = [{ ...PAT, expires_at: '2020-01-01T08:00:00.000Z', sharing: { a: 'balance', b: 'balance' }, views: { net_worth: { detail: 'total', accounts: false } } }];
    const ended = await mount();
    await press(personRows(ended.host)[0], 5);
    await press(chip('Not shared'));
    expect(said().textContent).toBe('All 2 set to Not shared. Not saved yet: Save sends it.');
    act(() => click(button(dialog(), 'Close')));
    await settle(360);
    await ended.done();

    // With one account to set (the other waiting), there is no control.
    accounts = [
      { id: 'a', label: 'Chase Checking', institution: 'Chase', name: 'Checking' },
      { id: 'w', label: 'Ally Savings', institution: 'Ally', name: 'Savings', waiting: true },
    ];
    connections = [{ ...PAT, sharing: { a: 'balance', w: 'balance' } }];
    const again = await mount();
    await press(personRows(again.host)[0], 5);
    expect(all(dialog(), (e) => classOf(e).includes('level-all'))).toHaveLength(0);
    await again.done();
  });

  test('Renew says what it did, or why it failed, at the top of the sheet, never in Save’s footer, and focus goes to the done line', async () => {
    connections = [{ ...PAT, expires_at: '2020-01-01T08:00:00.000Z' }];
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    const ended = () => all(dialog(), (e) => classOf(e).includes('notice') && classOf(e).includes('caution'))[0];
    expect(ended().textContent).toContain('Ended');
    const renew = () => all(ended(), (e) => e.tagName === 'BUTTON')[0];
    expect(renew().textContent).toStartWith('Renew until');

    // Turned away: an alert at the top of the body, nothing beside Save.
    refusePut = 'That couldn’t be renewed.';
    await press(renew());
    const alert = all(dialog(), (e) => e.getAttribute('role') === 'alert')[0];
    expect(alert.textContent).toBe('Critical: That couldn’t be renewed.');
    expect(all(footerOf(dialog()), (e) => e.getAttribute('role') === 'alert')).toHaveLength(0);
    expect(all(footerOf(dialog()), (e) => classOf(e).includes('sheet-footer-note'))).toHaveLength(0);
    expect(button(footerOf(dialog()), 'Save').getAttribute('aria-describedby')).toBeNull();

    await press(renew());
    expect(all(dialog(), (e) => e.getAttribute('role') === 'alert')).toHaveLength(0);
    const status = all(dialog(), (e) => e.getAttribute('role') === 'status' && e.tagName === 'DIV')[0];
    expect(status.textContent).toStartWith('Done: Renewed until');
    expect(focused()).toBe(all(status, (e) => classOf(e).includes('done'))[0]);
    expect(footerOf(dialog()).textContent).not.toContain('Renewed');
    await done();
  });

  test('Clear the record asks in a level of the sheet, and says what it did at the top', async () => {
    recordUnreadable = true;
    const { host, done } = await mount();
    await press(personRows(host)[0], 5);
    const clear = button(dialog(), 'Clear the record');
    expect(clear.getAttribute('class')).toBe('btn secondary');
    await press(clear, 5);
    expect(dialog().getAttribute('aria-label')).toBe('Clear the record');
    expect(dialog().textContent).toContain('Clear this record?');
    expect(dialog().textContent).toContain('It can’t be read, so nothing readable is lost, and the next showing starts a new one. This can’t be undone.');
    expect(buttonsIn(footerOf(dialog()))).toEqual([
      ['Cancel', 'btn secondary'],
      ['Clear', 'btn danger'],
    ]);
    expect(focused()).toBe(button(footerOf(dialog()), 'Cancel'));
    expect(shareClasses(dialog())).toEqual([]);

    // Cancel: back, focus on Clear the record.
    act(() => click(button(footerOf(dialog()), 'Cancel')));
    await settle();
    expect(dialog().getAttribute('aria-label')).toBe('Pat');
    expect(focused()).toBe(button(dialog(), 'Clear the record'));
    expect(asked).not.toContain('DELETE /api/connections/access-log');

    await press(button(dialog(), 'Clear the record'), 5);
    await press(button(footerOf(dialog()), 'Clear'));
    expect(bodies.at(-1)).toEqual({ id: RECORD_ID });
    expect(dialog().getAttribute('aria-label')).toBe('Pat');
    const status = all(dialog(), (e) => e.getAttribute('role') === 'status' && e.tagName === 'DIV')[0];
    expect(status.textContent).toBe('Done: Cleared.');
    expect(focused()).toBe(all(status, (e) => classOf(e).includes('done'))[0]);
    expect(button(dialog(), 'Clear the record')).toBeUndefined();
    await done();
  });

  test('clearing the list’s damaged records asks in a sheet of its own; a failure stays there; done, the list says so and takes focus', async () => {
    damaged = ['a'.repeat(32)];
    const { host, done } = await mount();
    await press(button(host, 'Clear it'), 5);
    expect(dialog().getAttribute('aria-label')).toBe('Clear what can’t be read');
    expect(dialog().textContent).toContain('It belongs to no one you’re connected with now, and nothing readable is lost. This can’t be undone.');
    expect(buttonsIn(footerOf(dialog()))).toEqual([
      ['Cancel', 'btn secondary'],
      ['Clear', 'btn danger'],
    ]);
    expect(focused()).toBe(button(footerOf(dialog()), 'Cancel'));
    expect(shareClasses(dialog())).toEqual([]);

    // Turned away: said in its footer, not on the list.
    refuseDelete = 'That record isn’t damaged, so it was left as it is.';
    await press(button(footerOf(dialog()), 'Clear'));
    expect(all(footerOf(dialog()), (e) => classOf(e).includes('sheet-footer-note'))[0].textContent).toBe(
      'Critical: That record isn’t damaged, so it was left as it is.'
    );
    const list = host.findAll((e) => e.getAttribute('role') === 'dialog').length;
    expect(list).toBe(1);
    expect(all(host, (e) => e.getAttribute('role') === 'alert' && !all(dialog(), (d) => d === e).length)).toHaveLength(0);

    // Tried again: cleared, the sheet goes, and the list's done line has focus.
    await press(button(footerOf(dialog()), 'Clear'));
    expect(asked.filter((a) => a === 'DELETE /api/connections/access-log')).toHaveLength(2);
    const status = all(host, (e) => e.getAttribute('role') === 'status')[0];
    expect(status.textContent).toBe('Done: Cleared.');
    expect(focused()).toBe(all(status, (e) => classOf(e).includes('done'))[0]);
    expect(button(host, 'Clear it')).toBeUndefined();
    await settle(360);
    expect(dialog()).toBeUndefined();
    expect(shareClasses(host)).toEqual([]);
    await done();
  });
});
