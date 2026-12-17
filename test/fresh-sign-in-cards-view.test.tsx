import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, type FakeElement } from './mini-dom';
import { mockClerkClient, reverified } from './clerk-client-mock';

// A fresh sign-in on the cards that hand your data over (lib/fresh-sign-in.ts):
// making an API token (components/ApiTokens.tsx), downloading your data
// (components/DownloadMyData.tsx) and the receipts' ZIP files
// (components/ReceiptsCard.tsx). Each request goes through Clerk's
// useReverification, which asks the person to confirm it's them when the
// server says so and then sends it again: passed through and counted here
// (test/clerk-client-mock.ts), so a request sent around it fails. Used as a
// person would (react-dom/client over test/mini-dom.ts), with the routes'
// answers stood in for. The cards are imported directly, never through
// SettingsCardsLoader's lazy parts.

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
const { default: ApiTokens } = await import('@/components/ApiTokens');
const { default: DownloadMyData } = await import('@/components/DownloadMyData');
const { default: ReceiptsCard } = await import('@/components/ReceiptsCard');

beforeEach(() => {
  reverified.calls = 0;
});

/** Answers each request from `answer` (by path and method) and keeps what was
 *  sent. */
function fakeFetch(answer: (path: string, method: string) => Response) {
  const calls: { path: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).split('?')[0];
    const method = init?.method ?? 'GET';
    calls.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    return answer(path, method);
  }) as typeof fetch;
  return { posted: (path: string) => calls.filter((c) => c.method === 'POST' && c.path === path).map((c) => c.body) };
}
const notHere = () => Response.json({ error: 'not here' }, { status: 404 });

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
async function mount(node: React.ReactNode) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(node));
  await settle();
  return async () => {
    await act(async () => root.unmount());
    dom.document.body.removeChild(host);
  };
}
const all = (pick: (e: FakeElement) => boolean) => dom.document.body.findAll(pick);
const press = async (words: string) => {
  const found = all((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words);
  expect(found).toHaveLength(1);
  await act(async () => click(found[0]));
  await settle();
};
const shown = () => dom.document.body.textContent;

const TOO_MANY = 'You can download your data 5 times an hour. Try again in 12 minutes.';

describe('a fresh sign-in, through Clerk’s hook', () => {
  test('making an API token', async () => {
    const token = `nya_0123456789abcdef_${'A'.repeat(43)}_8a1c2f4e-5b6d-4c7e-9f80-1a2b3c4d5e6f`;
    const info = { id: '0123456789abcdef', label: 'Claude', hint: 'nya_0123', created_at: '2026-10-01T12:00:00.000Z', last_used_at: null };
    const net = fakeFetch((path, method) => {
      if (path === '/api/api-tokens') return method === 'POST' ? Response.json({ token, info }) : Response.json({ tokens: [] });
      if (path === '/api/api-changes') return Response.json({ changes: [], next: null });
      return notHere();
    });
    const unmount = await mount(<ApiTokens />);
    expect(reverified.calls).toBe(0);
    const name = all((e) => e.tagName === 'INPUT' && e.getAttribute('placeholder') === 'Claude, Raycast, my dashboard');
    expect(name).toHaveLength(1);
    await act(async () => type(name[0], 'Claude'));
    await press('Make a token');

    expect(reverified.calls).toBe(1);
    // The name alone: no password.
    expect(net.posted('/api/api-tokens')).toEqual([{ label: 'Claude' }]);
    expect(shown()).toContain('Made “Claude”. Copy it now');
    await unmount();
  });

  test('downloading your data', async () => {
    const net = fakeFetch((path, method) => (path === '/api/my-data' && method === 'POST' ? Response.json({ error: TOO_MANY }, { status: 429 }) : notHere()));
    const unmount = await mount(<DownloadMyData />);
    expect(reverified.calls).toBe(0);
    await press('Download');

    expect(reverified.calls).toBe(1);
    // The format alone: no password.
    expect(net.posted('/api/my-data')).toEqual([{ format: 'json' }]);
    // What the hook handed back is what the card shows.
    expect(shown()).toContain(TOO_MANY);
    await unmount();
  });

  test('downloading the receipts as ZIP files', async () => {
    const list = {
      mode: { connected: true, uploads: true, quota_bytes: null },
      usage: { bytes: 2048, files: 1, quota_bytes: null, max_files: 1000, zip_at: null },
      limits: { per_transaction: 10, file_bytes: 1, thumb_bytes: 1, part_bytes: 1 },
      files: [
        {
          id: 'file-1',
          kind: 'pdf',
          bytes: 2048,
          thumb: false,
          name: 'Receipt',
          created_at: '2026-10-01T12:00:00.000Z',
          place: { on: 'transaction', transaction_id: 'txn-1' },
          as_placed: null,
        },
      ],
      unreadable: [],
      unrecognised: [],
      deleting: 0,
    };
    const plan = { volumes: [{ volume: 1, files: 1, bytes: 2048, from: '2026-10-01', to: '2026-10-01' }], left_out: [], unreadable: 0, plan: 'signed-plan' };
    const net = fakeFetch((path, method) => {
      if (path === '/api/attachments' && method === 'GET') return Response.json(list);
      if (path === '/api/attachments/download') return method === 'POST' ? Response.json({ error: TOO_MANY }, { status: 429 }) : Response.json(plan);
      return notHere();
    });
    const unmount = await mount(<ReceiptsCard rows={null} onChanged={() => {}} />);
    // With a file kept, the ZIP files are offered.
    await press('Get the download ready');
    expect(reverified.calls).toBe(0);
    await press('Download');

    expect(reverified.calls).toBe(1);
    // The volume and its plan alone: no password.
    expect(net.posted('/api/attachments/download')).toEqual([{ volume: 1, plan: 'signed-plan' }]);
    expect(shown()).toContain(TOO_MANY);
    await unmount();
  });
});
