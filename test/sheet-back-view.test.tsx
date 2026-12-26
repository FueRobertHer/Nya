import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, FakeElement, FakeEvent } from './mini-dom';
import { FakeHistory } from './fake-history';

// The system's Back over real sheets (components/back-step.ts in
// components/Sheet.tsx): it does as Escape does, with what that refuses.
// Rendered as a person would use them (react-dom/client over
// test/mini-dom.ts) on a history made for it (test/fake-history.ts).
// lib/back-stack.ts itself is in test/back-stack.test.ts.

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act, StrictMode, useState } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { Sheet } = await import('@/components/Sheet');
const { default: ConfirmSheet } = await import('@/components/ConfirmSheet');

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

let h: FakeHistory;
beforeEach(() => {
  h = new FakeHistory('/?tab=plan');
  const win = dom.document.defaultView as unknown as FakeElement & Record<string, unknown>;
  Object.assign(win, { history: h, location: h.window().location });
  h.popstate.push((e) => void win.dispatchEvent(Object.assign(new FakeEvent('popstate', false), e)));
});

/** One transaction-like sheet with a level, a field, a save that can be
 *  held, and a confirmation it hands over to. */
function Page() {
  const [on, setOn] = useState<'none' | 'sheet' | 'confirm'>('none');
  const [level, setLevel] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (!busy) setOn('none');
  };
  return (
    <>
      <button type="button" onClick={() => setOn('sheet')}>
        Open
      </button>
      <button type="button" onClick={() => setBusy(!busy)}>
        Hold
      </button>
      <Sheet open={on === 'sheet'} title={level ? 'Split' : 'Coffee'} onClose={close} onBack={level ? () => !busy && setLevel(false) : undefined}>
        <input aria-label="Note" />
        <button type="button" onClick={() => setLevel(true)}>
          Split
        </button>
        <button type="button" onClick={() => setOn('confirm')}>
          Delete
        </button>
      </Sheet>
      <ConfirmSheet open={on === 'confirm'} title="Delete it?" action="Yes" busyAction="Deleting" busy={busy} onConfirm={() => setBusy(true)} onCancel={close}>
        <p>For good.</p>
      </ConfirmSheet>
    </>
  );
}

async function mount(strict = false) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() =>
    root.render(
      strict ? (
        <StrictMode>
          <Page />
        </StrictMode>
      ) : (
        <Page />
      )
    )
  );
  await settle();
  const press = async (label: string) => {
    const el = host.findAll((e) => e.tagName === 'BUTTON' && (e.textContent.trim() === label || e.getAttribute('aria-label') === label))[0];
    act(() => void el.dispatchEvent(new FakeEvent('click')));
    await settle();
  };
  const back = async () => {
    act(() => h.back());
    await settle();
  };
  /** The open sheet's title, or null. */
  const open = () => host.findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('data-open') === 'true')[0]?.getAttribute('aria-label') ?? null;
  return { host, press, back, open };
}

const at = () => h.index - 1;

for (const strict of [false, true])
  describe(`Back over a sheet${strict ? ', in StrictMode' : ''}`, () => {
    test('goes back a level, then closes it, then leaves the page', async () => {
      const v = await mount(strict);
      await v.press('Open');
      await v.press('Split');
      expect([v.open(), at()]).toEqual(['Split', 2]);
      await v.back();
      expect(v.open()).toBe('Coffee');
      await v.back();
      expect([v.open(), at()]).toEqual([null, 0]);
      await v.back();
      expect(h.left).toBe(true);
    });

    test('its close button leaves no entry behind', async () => {
      const v = await mount(strict);
      await v.press('Open');
      expect(at()).toBe(1);
      await v.press('Close');
      expect([v.open(), at()]).toEqual([null, 0]);
    });

    test('a save under way refuses it, as it does the close button, and keeps what was typed', async () => {
      const v = await mount(strict);
      await v.press('Open');
      const note = v.host.findAll((e) => e.getAttribute('aria-label') === 'Note')[0] as FakeElement & { value: string };
      note.value = 'half a word';
      await v.press('Hold');
      await v.back();
      await v.back();
      expect([v.open(), at(), h.left]).toEqual(['Coffee', 1, false]);
      expect((v.host.findAll((e) => e.getAttribute('aria-label') === 'Note')[0] as typeof note).value).toBe('half a word');
      await v.press('Hold');
      await v.back();
      expect([v.open(), at()]).toEqual([null, 0]);
    });

    test('a confirmation that opens as a sheet closes takes one Back, and refuses it while it works', async () => {
      const v = await mount(strict);
      await v.press('Open');
      await v.press('Delete');
      expect([v.open(), at()]).toEqual(['Delete it?', 1]);
      await v.press('Hold');
      await v.back();
      expect([v.open(), at()]).toEqual(['Delete it?', 1]);
      await v.press('Hold');
      await v.back();
      expect([v.open(), at()]).toEqual([null, 0]);
    });
  });

test('a Back the browser drew itself takes the sheet off the page at once, with no second slide', async () => {
  const v = await mount();
  const drawn = () => v.host.findAll((e) => e.getAttribute('role') === 'dialog').length;
  await v.press('Open');
  await act(async () => h.back());
  expect(drawn()).toBe(1);
  await settle(400);
  expect(drawn()).toBe(0);
  await v.press('Open');
  await act(async () => h.back({ hasUAVisualTransition: true }));
  expect(drawn()).toBe(0);
});
