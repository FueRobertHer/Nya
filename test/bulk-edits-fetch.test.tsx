import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots } from './mini-dom';

// The selection sheet's two requests (components/transaction-edits.ts
// bulkEdit and undoBulk), on a fake fetch: how each answer is read (saved,
// refused by Nya in its words, not reached, answered unreadably), that the
// list is read again before the sheet hears back (quietly, or with the
// spinner when that read isn't kept), and that a tag made as typed joins
// the tags. Refused by Nya, nothing was written, so nothing is read again.
// And the review queue's approve as the sheet asks it (untilSaved): the rows
// shown approved only once saved, so a refusal leaves them as they were.

const dom = installDom();

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
/** How the next bulk request is answered; the list's own read answers ok. */
let answer: () => Response | Promise<Response> = () => Response.json({ results: [], undo: null });
let listOk = true;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : null });
  if (url === '/api/transactions') return listOk ? Response.json({ transactions: [] }) : new Response('no', { status: 500 });
  return answer();
}) as unknown as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { useTransactionEdits } = await import('@/components/transaction-edits');
const { useReview } = await import('@/components/review-state');
type Edits = ReturnType<typeof useTransactionEdits>;
type Txn = import('@/components/MonthBreakdown').Txn;
type Tag = import('@/lib/tags').Tag;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let edits: Edits;
let review: ReturnType<typeof useReview>;
let txnsNow: Txn[] | null = [];
let setRows: (t: Txn[]) => void = () => {};
let reloads = 0;
let made: Tag[] = [];
/** In order: the queue's list changed ("shown"), its request sent ("asked"). */
let events: string[] = [];
function Host() {
  const [txns, setTxns] = React.useState<Txn[] | null>([]);
  txnsNow = txns;
  setRows = (t) => setTxns(t);
  review = useReview({
    setTxns: (u) => {
      events.push('shown');
      setTxns(u);
    },
    refresh: () => {},
    reload: () => {},
  });
  edits = useTransactionEdits({
    txns,
    setTxns,
    setTxnNotes: () => {},
    setTxnIncomplete: () => {},
    loadTransactions: () => void reloads++,
    loadNetWorth: async () => {},
    requestBackfill: () => {},
    onTagMade: (t) => made.push(t),
  });
  return null;
}
// Mounted afresh for each test (test/mini-dom.ts unmounts each test's roots).
beforeEach(() => {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<Host />));
  calls = [];
  reloads = 0;
  made = [];
  listOk = true;
});

const ask = { action: 'exclude' as const, rows: [{ transaction_id: 'a' }] };
/** The requests made, as "METHOD url". */
const sent = () => calls.map((c) => `${c.method} ${c.url}`);
async function run<T>(p: () => Promise<T>): Promise<T> {
  let out!: T;
  await act(async () => {
    out = await p();
  });
  return out;
}

describe('bulkEdit', () => {
  test('saved: sends the ask as it is, reads the list again, then answers each row and the Undo', async () => {
    answer = () => Response.json({ results: [{ transaction_id: 'a', status: 'saved' }], undo: 'sealed', incomplete: true });
    const got = await run(() => edits.bulkEdit(ask));
    expect(calls[0]).toEqual({ url: '/api/transactions/bulk', method: 'POST', body: ask });
    expect(sent()).toEqual(['POST /api/transactions/bulk', 'GET /api/transactions']);
    expect(got).toEqual({ ok: true, results: [{ transaction_id: 'a', status: 'saved' }], undo: 'sealed', incomplete: true });
    expect(reloads).toBe(0);
  });

  test('a tag made as typed joins the tags; an Undo not kept is said', async () => {
    const tag = { id: 'g_trip', name: 'Trip', color: 'blue' };
    answer = () => Response.json({ results: [{ transaction_id: 'a', status: 'saved' }], undo: null, undo_unavailable: true, created_tag: tag });
    const got = await run(() => edits.bulkEdit({ action: 'add_tags', tag_ids: [], new_tag: 'Trip', rows: [{ transaction_id: 'a' }] }));
    expect(made).toEqual([tag as Tag]);
    expect(got).toEqual({ ok: true, results: [{ transaction_id: 'a', status: 'saved' }], undo: null, undo_unavailable: true });
  });

  test('refused by Nya in its words: nothing written, so nothing read again', async () => {
    answer = () => Response.json({ error: 'That tag no longer exists.' }, { status: 404 });
    expect(await run(() => edits.bulkEdit(ask))).toEqual({ ok: false, error: 'That tag no longer exists.' });
    expect(sent()).toEqual(['POST /api/transactions/bulk']);
  });

  test('not reached: it may have saved, so the list is read again before answering', async () => {
    answer = () => {
      throw new TypeError('offline');
    };
    expect(await run(() => edits.bulkEdit(ask))).toEqual({ ok: false, error: null });
    expect(sent()).toEqual(['POST /api/transactions/bulk', 'GET /api/transactions']);
  });

  test('an answer that can’t be read, failed or not, is read as one that may have saved', async () => {
    answer = () => new Response('<html>timeout</html>', { status: 504 });
    expect(await run(() => edits.bulkEdit(ask))).toEqual({ ok: false, error: null, unread: true });
    answer = () => new Response('not json', { status: 200 });
    expect(await run(() => edits.bulkEdit(ask))).toEqual({ ok: false, error: null, unread: true });
    expect(sent().filter((s) => s === 'GET /api/transactions')).toHaveLength(2);
  });

  test('when the quiet read isn’t kept, the list is read again with its spinner', async () => {
    listOk = false;
    answer = () => Response.json({ results: [{ transaction_id: 'a', status: 'saved' }], undo: 'sealed' });
    await run(() => edits.bulkEdit(ask));
    expect(reloads).toBe(1);
  });
});

describe('undoBulk', () => {
  test('sends the Undo back as it came, reads the list again, answers each row', async () => {
    answer = () => Response.json({ results: [{ transaction_id: 'a', status: 'restored' }] });
    const got = await run(() => edits.undoBulk('sealed'));
    expect(calls[0]).toEqual({ url: '/api/transactions/bulk', method: 'PUT', body: { undo: 'sealed' } });
    expect(sent()).toEqual(['PUT /api/transactions/bulk', 'GET /api/transactions']);
    expect(got).toEqual({ ok: true, results: [{ transaction_id: 'a', status: 'restored' }] });
  });

  test('refused in Nya’s words, not reached, or unreadable', async () => {
    answer = () => Response.json({ error: 'That Undo can’t be read.' }, { status: 400 });
    expect(await run(() => edits.undoBulk('x'))).toEqual({ ok: false, error: 'That Undo can’t be read.' });
    expect(sent()).toEqual(['PUT /api/transactions/bulk']);
    answer = () => {
      throw new TypeError('offline');
    };
    expect(await run(() => edits.undoBulk('x'))).toEqual({ ok: false, error: null });
    answer = () => new Response('', { status: 502 });
    expect(await run(() => edits.undoBulk('x'))).toEqual({ ok: false, error: null, unread: true });
  });
});

describe('the review queue’s approve, untilSaved', () => {
  const row = { transaction_id: 'a', needs_review: true } as unknown as Txn;
  const waits = () => txnsNow?.[0]?.needs_review === true;
  function asked(res: () => Response) {
    answer = () => {
      events.push('asked');
      return res();
    };
  }
  beforeEach(() => {
    act(() => setRows([row]));
    events = [];
  });

  test('refused: the row never shows approved, and the queue says why', async () => {
    asked(() => Response.json({ error: 'Approving is paused.' }, { status: 503 }));
    expect(await run(() => review.approve([row], { untilSaved: true }))).toBeNull();
    expect(events).toEqual(['asked']);
    expect(waits()).toBe(true);
    expect(review.error).toBe('Approving is paused.');
  });

  test('saved: shown approved once the answer is in', async () => {
    asked(() => Response.json({ approved_at: '2026-12-09T10:00:00.000Z', previous: [{ transaction_id: 'a', previous: null }] }));
    const ticket = await run(() => review.approve([row], { untilSaved: true }));
    expect(ticket?.items.map((i) => i.transaction_id)).toEqual(['a']);
    expect(events).toEqual(['asked', 'shown']);
    expect(waits()).toBe(false);
  });

  test('without it, as before: shown approved at once', async () => {
    asked(() => Response.json({ approved_at: '2026-12-09T10:00:00.000Z', previous: [{ transaction_id: 'a', previous: null }] }));
    await run(() => review.approve([row]));
    expect(events).toEqual(['shown', 'asked']);
    expect(waits()).toBe(false);
  });
});
