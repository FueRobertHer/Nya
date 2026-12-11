import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type FakeElement } from './mini-dom';

// Bring back a download offers Download my data first, before an undo or a
// forget (components/RestoreCard.tsx), inside its own card: the form alone
// (components/DownloadMyData.tsx, `embedded`), with no card and no heading of
// its own, so the page keeps one "Download my data" heading, the Settings
// card's. Used as a person would (react-dom/client over test/mini-dom.ts),
// with the shared password, so Clerk's hook isn't needed. Both components are
// imported directly, never through SettingsCardsLoader's lazy parts.

const dom = installDom();
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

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
          <DownloadMyData clerk={false} />
          <RestoreCard clerk={false} />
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
