import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, type FakeElement } from './mini-dom';
import { mockClerkClient, reverified } from './clerk-client-mock';

// Bring back a download offers Download my data first, before an undo or a
// forget (components/RestoreCard.tsx), inside its own card: the form alone
// (components/DownloadMyData.tsx, `embedded`), with no card and no heading of
// its own, so the page keeps one "Download my data" heading, the Settings
// card's. Used as a person would (react-dom/client over test/mini-dom.ts),
// with Clerk's hook for a fresh sign-in passed straight through
// (test/clerk-client-mock.ts), which counts each request sent through it: the
// card's undo, emptying and start each go through it. Both components are
// imported directly, never through SettingsCardsLoader's lazy parts.

const dom = installDom();
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});
await mockClerkClient();

const React = await import('react');
const { act } = React;
// React's client reads what the document supports once, when it loads.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: RestoreCard } = await import('@/components/RestoreCard');
const { default: DownloadMyData } = await import('@/components/DownloadMyData');

/** A restore not finished yet, all of it written: undo is offered at any time. */
const UNDO = {
  enabled: true,
  demo: false,
  record: {
    version: 1,
    id: 'user-restore:7f0c2a1e-4b3d-4c5e-8f6a-9b0c1d2e3f4a',
    status: 'writing',
    started_at: '2026-10-07T09:00:00.000Z',
    finished_at: null,
    undo_until: null,
    last_batch_at: null,
    source: { exported_at: '2026-10-06T12:00:00.000Z', version: 2, bytes: 20_000, protected: false },
    plan: { digest: 'a'.repeat(64), batches: 1 },
    done: 1,
    brought: { 'store:tags': 1 },
    left_out: {},
    without: {},
    history: null,
    earlier: [],
  },
  record_unreadable: false,
  accounts_unreadable: { entries: [], unrecognised: [], ends: false, unnamed: false, broken_links: false },
  undo_days: 7,
  waiting: [],
};

/** No restore recorded, and an account a restore brought back that can't be
 *  read and nothing else lists: forgetting it is offered, the download first. */
const FORGET = {
  ...UNDO,
  record: null,
  accounts_unreadable: {
    ...UNDO.accounts_unreadable,
    entries: [
      {
        account_id: 'acc_unk',
        label: null,
        listed: null,
        unlisted: { why: 'unknown', others: [], listable: false, rows: { count: 2, first: '2026-01-03', last: '2026-01-04', unreadable: false, unrecognised: false } },
      },
    ],
  },
};

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const cls = (e: FakeElement) => e.getAttribute('class') ?? '';
const all = (test: (e: FakeElement) => boolean) => dom.document.body.findAll(test);
const button = (words: string) => all((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words);

describe('Download my data, offered inside Bring back a download', () => {
  test.each([
    ['before an undo', UNDO],
    ['before forgetting an account', FORGET],
  ])('%s, is the form alone: no card and no heading of its own, beside the Settings card that has both', async (_where, state) => {
    globalThis.fetch = (async (input: string | URL | Request) => {
      if (String(input).split('?')[0] === '/api/user-restore') return Response.json(state);
      return Response.json({ error: 'not here' }, { status: 404 });
    }) as typeof fetch;
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    await act(async () =>
      root.render(
        <>
          <DownloadMyData />
          <RestoreCard />
        </>
      )
    );
    await settle();

    const card = all((e) => cls(e).split(' ').includes('restore-card'))[0];
    expect(card).toBeDefined();
    // Not drawn until asked for.
    expect(card.findAll((e) => cls(e).split(' ').includes('download-card'))).toHaveLength(0);
    const offer = button('Download my data first');
    expect(offer).toHaveLength(1);
    await act(async () => click(offer[0]));
    await settle();

    const inside = card.findAll((e) => cls(e).split(' ').includes('download-card'));
    expect(inside).toHaveLength(1);
    expect(cls(inside[0]).split(' ')).not.toContain('card');
    expect(inside[0].findAll((e) => /^H[1-6]$/.test(e.tagName))).toHaveLength(0);
    // The whole form is there: the formats, the passphrase, and Download.
    expect(inside[0].findAll((e) => e.tagName === 'FIELDSET' && cls(e) === 'radio-rows')).toHaveLength(1);
    expect(inside[0].findAll((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'checkbox')).toHaveLength(1);
    expect(inside[0].findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === 'Download')).toHaveLength(1);

    // One "Download my data" heading on the page: the Settings card's.
    const headings = all((e) => /^H[1-6]$/.test(e.tagName));
    expect(headings.map((h) => [h.tagName, h.textContent])).toEqual([['H2', 'Download my data']]);
    // Each form's formats are a group of their own.
    // (React sets a radio's name as a property, not an attribute.)
    const radios = all((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'radio');
    expect(radios).toHaveLength(8);
    const names = new Set(radios.map((e) => (e as unknown as { name: string }).name));
    expect(names.size).toBe(2);
    expect([...names].every((n) => typeof n === 'string' && n.length > 0)).toBe(true);

    await act(async () => root.unmount());
    dom.document.body.removeChild(host);
  });
});

/** The card's requests, each kept: its reads answered with `state`, what it
 *  sends to change the account with `write`. */
function answering(state: unknown, write: () => Response = () => Response.json({ ok: true })) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    if (url.split('?')[0] !== '/api/user-restore') return Response.json({ error: 'not here' }, { status: 404 });
    return method === 'GET' ? Response.json(state) : write();
  }) as typeof fetch;
  return { writes: () => calls.filter((c) => c.method !== 'GET') };
}

async function mountCard() {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(<RestoreCard />));
  await settle();
  return async () => {
    await act(async () => root.unmount());
    dom.document.body.removeChild(host);
  };
}

/** The field inside the label that says `words`. */
const field = (words: string) => all((e) => e.tagName === 'LABEL' && e.textContent.includes(words))[0]?.findAll((e) => e.tagName === 'INPUT')[0];

/** The smallest download that brings something back: one budget. */
const DOWNLOAD = JSON.stringify({
  format: 'nya-export',
  version: 2,
  exported_at: '2026-10-06T12:00:00.000Z',
  documentation: 'A download from Nya.',
  not_included: [],
  notes: [],
  problems: [],
  budgets: [{ category: 'Food', monthly_amount: 400, category_id: null, group: null, rollover: null }],
});

describe('Bring back a download asks for a fresh sign-in before it changes the account', () => {
  // Each counts the requests sent through Clerk's hook from the mount on: the
  // card's own reads go around it, so the count is the change alone.
  test('an undo, its body the restore and the confirm alone', async () => {
    const net = answering(UNDO);
    reverified.calls = 0;
    const unmount = await mountCard();
    expect(reverified.calls).toBe(0);

    const box = field('Empty this account again')!;
    await act(async () => {
      box.checked = true;
      click(box);
    });
    const go = button('Undo the restore');
    expect(go).toHaveLength(1);
    expect(go[0].hasAttribute('disabled')).toBe(false);
    await act(async () => click(go[0]));
    await settle();

    expect(reverified.calls).toBe(1);
    expect(net.writes()).toEqual([{ url: '/api/user-restore', method: 'DELETE', body: { restore_id: UNDO.record.id, confirm: true } }]);
    await unmount();
  });

  test('emptying the account, its body the words typed alone', async () => {
    const net = answering({ ...UNDO, record: null, record_unreadable: true });
    reverified.calls = 0;
    const unmount = await mountCard();
    expect(reverified.calls).toBe(0);

    await act(async () => type(field('Type “empty my account”')!, 'empty my account'));
    const go = button('Empty this account');
    expect(go).toHaveLength(1);
    expect(go[0].hasAttribute('disabled')).toBe(false);
    await act(async () => click(go[0]));
    await settle();

    expect(reverified.calls).toBe(1);
    expect(net.writes()).toEqual([{ url: '/api/user-restore', method: 'POST', body: { action: 'empty', confirm: 'empty my account' } }]);
    await unmount();
  });

  test('a start, with no password among what it sends', async () => {
    const scan = { empty: true, record: false, found: [], unseen: false, settings: [], banks: [], credentials: { plaid: 0, connectors: 0 }, message: null };
    const net = answering({ ...UNDO, record: null, scan }, () => Response.json({ error: 'Not started here.' }, { status: 400 }));
    reverified.calls = 0;
    const unmount = await mountCard();
    expect(reverified.calls).toBe(0);

    // The download chosen, as a browser hands it over.
    expect(button('Choose a download')).toHaveLength(1);
    const input = all((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'file')[0];
    const key = Object.keys(input).find((k) => k.startsWith('__reactProps$'))!;
    const file = new File([DOWNLOAD], 'nya-data-2026-10-06.json', { type: 'application/json' });
    await act(async () => (input as unknown as Record<string, { onChange: (e: unknown) => void }>)[key].onChange({ target: { files: [file], value: '' } }));
    // Read, planned and checked in the page before anything is asked: up to 3
    // seconds of real time, not a count of turns, so a slow machine still gets there.
    const end = performance.now() + 3000;
    while (button('Bring it back').length === 0 && performance.now() < end) await settle();
    const go = button('Bring it back');
    expect(go).toHaveLength(1);
    expect(go[0].hasAttribute('disabled')).toBe(false);
    expect(reverified.calls).toBe(0);
    await act(async () => click(go[0]));
    await settle();

    expect(reverified.calls).toBe(1);
    const writes = net.writes();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ url: '/api/user-restore', method: 'POST', body: { action: 'start', brought: { budgets: 1 } } });
    expect(writes[0].body).not.toHaveProperty('password');
    // Refused: the preview again, saying why.
    expect(dom.document.body.textContent).toContain('Not started here.');
    expect(button('Bring it back')).toHaveLength(1);
    await unmount();
  });
});
