import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDom, trackRoots, click, type FakeElement } from './mini-dom';
import { mockClerkClient } from './clerk-client-mock';

// After a restore, its undo, an emptying or a demo reset, all of the account's
// data is new while the page stays open (Dashboard's restoreChanged). What
// read once and kept what it read must read again, and what saves a whole
// object back must not save the old one over the new: Dashboard counts each
// such change in `dataGen`, which the hooks take as an argument and the parts
// holding a saved object take as their key. Used as a person would
// (react-dom/client over test/mini-dom.ts); the Dashboard itself needs Clerk
// and Plaid Link to render, so its wiring is read from the source. ApiTokens
// asks for a fresh sign-in through Clerk's hook, passed straight through here
// (test/clerk-client-mock.ts).

const dom = installDom();
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});
await mockClerkClient();

const React = await import('react');
const { act, useState } = React;
// React's client reads what the document supports once, when it loads.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { useRules } = await import('@/components/rules-state');
const { useSharedExpenses } = await import('@/components/shared-expenses-state');
// The planner as the dashboard draws it: a sheet whose code comes on first open.
const { DebtPayoff } = await import('@/components/LazySheets');
const { default: ApiTokens } = await import('@/components/ApiTokens');
const { default: ReceiptsCard } = await import('@/components/ReceiptsCard');
const { emptyRuleSet } = await import('@/lib/rules');
type RulesState = import('@/components/rules-state').RulesState;
type DebtInstitutionInput = import('@/lib/payoff').DebtInstitutionInput;

type Call = { url: string; method: string; body: unknown };
/** Answers each request from `answer` and keeps what was asked. */
function fakeFetch(answer: (url: string, method: string, n: number) => unknown) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const n = calls.filter((c) => c.url === url && c.method === method).length;
    return new Response(JSON.stringify(answer(url, method, n)), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { calls, gets: (url: string) => calls.filter((c) => c.method === 'GET' && c.url.split('?')[0] === url).length };
}

const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
async function mount(node: React.ReactNode) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(node));
  await settle();
  return {
    rerender: async (next: React.ReactNode) => {
      await act(async () => root.render(next));
      await settle();
    },
    unmount: () => act(async () => root.unmount()),
  };
}
const button = (words: string) => dom.document.body.findAll((e: FakeElement) => e.tagName === 'BUTTON' && e.textContent.trim() === words)[0] ?? null;
const press = async (words: string) => {
  const el = button(words);
  if (!el) throw new Error(`no ${words} button`);
  await act(async () => click(el));
  await settle();
};

describe('after all the data is replaced', () => {
  test('the rules are read again, and the new answer is the one kept', async () => {
    const net = fakeFetch((_url, _method, n) => ({ rules: emptyRuleSet(), problems: n === 1 ? { old: 'Files under a deleted category.' } : {} }));
    let seen: RulesState | null = null;
    function Rules({ gen }: { gen: number }) {
      seen = useRules(gen);
      return null;
    }
    const view = await mount(<Rules gen={0} />);
    expect(net.gets('/api/rules')).toBe(1);
    expect(seen!.problems).toEqual({ old: 'Files under a deleted category.' });

    await view.rerender(<Rules gen={1} />);
    expect(net.gets('/api/rules')).toBe(2);
    expect(seen!.problems).toEqual({});
    await view.unmount();
  });

  test('shared expenses are read again while shown, and once shown again when not', async () => {
    const net = fakeFetch(() => ({ people: [] }));
    function Shared({ enabled, gen }: { enabled: boolean; gen: number }) {
      useSharedExpenses({ enabled, generation: gen, onTotalsChanged: () => {} });
      return null;
    }
    const view = await mount(<Shared enabled gen={0} />);
    expect(net.gets('/api/shared-expenses')).toBe(1);
    // Settings open over Activity: the tab is still Activity, so it stays on.
    await view.rerender(<Shared enabled gen={1} />);
    expect(net.gets('/api/shared-expenses')).toBe(2);
    // Another tab: nothing is read until Activity is shown again.
    await view.rerender(<Shared enabled={false} gen={2} />);
    expect(net.gets('/api/shared-expenses')).toBe(2);
    await view.rerender(<Shared enabled gen={2} />);
    expect(net.gets('/api/shared-expenses')).toBe(3);
    await view.unmount();
  });

  // DebtPayoff reads the saved plan once and saves the whole plan on each
  // change. Keyed as the dashboard keys it (checked from the source below),
  // a change after a restore saves over the restored plan, not the old one.
  test('the payoff planner, opened before, reads the restored plan when opened again, and a change saves over it', async () => {
    const before = { typed: { sapphire: { apr: '19.99' } }, leftOut: {}, withoutAccrued: {}, sharedSplit: {}, extra: {}, strategy: 'avalanche', currency: null };
    const restored = { ...before, typed: { sapphire: { apr: '12.5' } } };
    const net = fakeFetch((_url, method, n) => (method === 'PUT' ? { ok: true } : { plan: n === 1 ? before : restored }));
    const cards: DebtInstitutionInput[] = [
      {
        institution_name: 'Chase',
        liabilities: 'on',
        accounts: [
          {
            account_id: 'sapphire',
            name: 'Sapphire',
            mask: '4321',
            type: 'credit',
            subtype: 'credit card',
            balance: 4210.55,
            currency: 'USD',
            liability: { kind: 'credit', apr: 21.24, apr_label: 'Purchase APR', minimum_payment: 120 },
          },
        ],
      },
    ];
    // As Dashboard holds it: mounted once opened, kept closed, keyed by dataGen.
    let set: (s: { gen: number; open: boolean }) => void = () => {};
    function Host() {
      const [s, setS] = useState({ gen: 0, open: true });
      set = setS;
      return <DebtPayoff key={s.gen} open={s.open} onClose={() => {}} institutions={cards} />;
    }
    const view = await mount(<Host />);
    expect(net.gets('/api/debt-payoff')).toBe(1);
    await act(async () => set({ gen: 0, open: false }));
    // The restore ran while it was closed: nothing is read until it opens.
    await act(async () => set({ gen: 1, open: false }));
    await settle();
    expect(net.gets('/api/debt-payoff')).toBe(1);
    await act(async () => set({ gen: 1, open: true }));
    await settle();
    expect(net.gets('/api/debt-payoff')).toBe(2);

    await press('Snowball');
    await press('Save plan');
    const put = net.calls.filter((c) => c.method === 'PUT');
    expect(put.length).toBe(1);
    expect(put[0].body).toEqual({ plan: { ...restored, strategy: 'snowball' } });
    await view.unmount();
  });

  // Only the changes: the tokens survive a restore, and a token just made is
  // shown once, so ApiTokens itself isn't started over.
  test('the API changes are read again, the token list is not', async () => {
    const net = fakeFetch((url) => (url.startsWith('/api/api-tokens') ? { tokens: [], writes: true } : { changes: [], next: null }));
    const view = await mount(<ApiTokens changesKey={0} />);
    expect(net.gets('/api/api-tokens')).toBe(1);
    expect(net.gets('/api/api-changes')).toBe(1);
    await view.rerender(<ApiTokens changesKey={1} />);
    expect(net.gets('/api/api-changes')).toBe(2);
    expect(net.gets('/api/api-tokens')).toBe(1);
    await view.unmount();
  });

  test('the receipts are read again, the card kept on screen until they are', async () => {
    const answer = (n: number) => ({
      mode: { connected: true, uploads: true, quota_bytes: null },
      usage: { bytes: 0, files: 0, quota_bytes: null, max_files: 1000, zip_at: null },
      limits: { per_transaction: 10, file_bytes: 1, thumb_bytes: 1, part_bytes: 1 },
      files: [],
      unreadable: [],
      unrecognised: [],
      deleting: n,
    });
    let asked = 0;
    let release: () => void = () => {};
    globalThis.fetch = (async (_input: string | URL | Request) => {
      asked++;
      const n = asked;
      // The second read waits until let go.
      if (n === 2) await new Promise<void>((r) => (release = r));
      return new Response(JSON.stringify(answer(n)), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const card = () => dom.document.body.findAll((e: FakeElement) => (e.getAttribute('class') ?? '').split(' ').includes('receipts-card'))[0] ?? null;
    const view = await mount(<ReceiptsCard rows={null} onChanged={() => {}} refreshKey={0} />);
    expect(asked).toBe(1);
    expect(card()).not.toBeNull();

    await view.rerender(<ReceiptsCard rows={null} onChanged={() => {}} refreshKey={1} />);
    expect(asked).toBe(2);
    expect(card()).not.toBeNull();
    await act(async () => release());
    await settle();
    expect(card()).not.toBeNull();
    await view.unmount();
  });

  // Read from the source, as test/connect-buttons-view.test.tsx does.
  test('the dashboard counts each replacement and hands the count to all that keeps what it read', () => {
    const dashboard = readFileSync(join(import.meta.dir, '..', 'components', 'Dashboard.tsx'), 'utf8').replaceAll('\r\n', '\n');
    const start = dashboard.indexOf('const restoreChanged = useCallback(');
    const restore = dashboard.slice(start, dashboard.indexOf('\n  }, [', start));
    for (const step of [
      'void loadNetWorth(true);',
      'loadTransactions(true);',
      'budgetsStore.load();',
      'goalsStore.load();',
      'plannedItemsStore.load();',
      'setDataGen((g) => g + 1);',
      'forgetInvestmentActivity();',
      'setPayoffPlan(null);',
      'setPlanNotes([]);',
      'setPlanSegment(null);',
    ])
      expect(restore).toContain(step);
    // A chosen month is kept: RestoreCard calls this after small answers too.
    expect(restore).not.toContain('resetViewMonth');
    // Both ways all of it is replaced call it.
    expect(dashboard).toContain('<DemoDataCard onChanged={restoreChanged} />');
    expect(dashboard.match(/<RestoreCard [^>]*onChanged=\{restoreChanged\}/g)?.length).toBe(2);

    // Read again by argument.
    expect(dashboard).toContain('const rules = useRules(dataGen);');
    expect(dashboard).toMatch(/useSharedExpenses\(\{ [^}]*generation: dataGen/);
    expect(dashboard).toContain('<ApiTokens changesKey={dataGen} />');
    // Not keyed: it draws nothing until its list is read.
    expect(dashboard).toContain('<ReceiptsCard rows={txns} onChanged={txnEdits.refresh} refreshKey={dataGen} />');
    // Started over by key.
    expect(dashboard).toContain('<DebtPayoff key={dataGen} ');
    expect(dashboard).toMatch(/<HistoryImportSheet\s+key=\{dataGen\}/);
    // The tabs (a tab left open while a restore ran), not the empty state,
    // whose own Bring back card calls restoreChanged and must keep its words.
    expect(dashboard.match(/<Fragment key=\{dataGen\}>/g)?.length).toBe(1);
    const tabs = dashboard.slice(dashboard.indexOf('<Fragment key={dataGen}>'), dashboard.indexOf('</Fragment>'));
    expect(tabs).toContain("{tab === 'plan' && (");
    expect(tabs).not.toContain('<RestoreCard');
  });
});
