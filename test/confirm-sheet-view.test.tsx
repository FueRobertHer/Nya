import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, FakeEvent, type FakeElement } from './mini-dom';

// A confirmation asked from a card (components/ConfirmSheet.tsx): the way out
// first and the action last in the footer, Cancel with focus on open, the
// action `.btn.danger` only when asked, a failure kept in the footer and
// named by the action, and nothing closes it while the action runs. Used as a
// person would (react-dom/client over test/mini-dom.ts).

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act, useState } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: ConfirmSheet } = await import('@/components/ConfirmSheet');

const body = () => dom.document.body;
const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
const dialog = () => body().findAll((e) => e.getAttribute('role') === 'dialog')[0] ?? null;
const footer = () => dialog()?.findAll((e) => classOf(e).includes('sheet-footer'))[0] ?? null;
const buttons = () => (footer()?.findAll((e) => e.tagName === 'BUTTON') ?? []).map((b) => [b.textContent, b.getAttribute('class')]);
const button = (words: string) => footer()?.findAll((e) => e.tagName === 'BUTTON' && e.textContent === words)[0] ?? null;
/** Escape, as the browser sends it to the window, where the sheet listens. */
const escape = () => (dom.document.defaultView as unknown as FakeElement).dispatchEvent(Object.assign(new FakeEvent('keydown'), { key: 'Escape' }));
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};

type Props = Partial<{ danger: boolean; busy: boolean; error: string | null; errorLevel: 'critical' | 'caution' }>;
const calls: string[] = [];

/** A card's button that opens the sheet, as a card holds it. */
function Card(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn secondary" onClick={() => setOpen(true)}>
        Remove
      </button>
      <ConfirmSheet
        open={open}
        title="Remove this rate"
        action="Remove"
        busyAction="Removing…"
        busy={false}
        onConfirm={() => calls.push('confirm')}
        onCancel={() => {
          calls.push('cancel');
          setOpen(false);
        }}
        {...props}
      >
        <p>Remove your rate for EUR? Amounts in EUR then use the ECB rate.</p>
      </ConfirmSheet>
    </>
  );
}

async function mount(props: Props = {}) {
  calls.length = 0;
  const host = dom.document.createElement('div');
  body().appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(<Card {...props} />));
  await settle();
  const opener = host.findAll((e) => e.tagName === 'BUTTON')[0];
  await act(async () => click(opener));
  await settle();
  return {
    rerender: async (next: Props) => {
      await act(async () => root.render(<Card {...props} {...next} />));
      await settle();
    },
    unmount: () => act(async () => root.unmount()),
  };
}

describe('ConfirmSheet', () => {
  test('says what it does; Cancel first, with focus, and the action last', async () => {
    const v = await mount();
    expect(dialog()?.getAttribute('aria-label')).toBe('Remove this rate');
    expect(dialog()!.textContent).toContain('Remove your rate for EUR?');
    expect(buttons()).toEqual([
      ['Cancel', 'btn secondary'],
      ['Remove', 'btn'],
    ]);
    expect(dom.document.activeElement).toBe(button('Cancel'));
    await act(async () => click(button('Remove')!));
    expect(calls).toEqual(['confirm']);
    await act(async () => click(button('Cancel')!));
    expect(calls).toEqual(['confirm', 'cancel']);
    await v.unmount();
  });

  test('`.btn.danger` only when the action removes what the same control can’t put back', async () => {
    const v = await mount({ danger: true });
    expect(buttons()).toEqual([
      ['Cancel', 'btn secondary'],
      ['Remove', 'btn danger'],
    ]);
    await v.unmount();
  });

  test('a failure stays in the footer, above the buttons, at its level, and the action names it', async () => {
    const v = await mount({ error: 'The rate couldn’t be removed just now.' });
    const note = footer()!.findAll((e) => classOf(e).includes('sheet-footer-note'))[0];
    expect(footer()!.childNodes[0]).toBe(note);
    const notice = note.findAll((e) => classOf(e).includes('notice'))[0];
    expect(classOf(notice)).toEqual(['notice', 'critical']);
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain('The rate couldn’t be removed just now.');
    expect(button('Remove')!.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    await v.rerender({ errorLevel: 'caution' });
    expect(classOf(footer()!.findAll((e) => classOf(e).includes('notice'))[0])).toEqual(['notice', 'caution']);
    await v.rerender({ error: null });
    expect(footer()!.findAll((e) => classOf(e).includes('sheet-footer-note'))).toHaveLength(0);
    expect(button('Remove')!.getAttribute('aria-describedby')).toBeNull();
    await v.unmount();
  });

  test('while it runs: both buttons wait, the action says so, and Escape doesn’t close it', async () => {
    const v = await mount();
    await v.rerender({ busy: true });
    expect(buttons()).toEqual([
      ['Cancel', 'btn secondary'],
      ['Removing…', 'btn'],
    ]);
    for (const b of footer()!.findAll((e) => e.tagName === 'BUTTON')) expect(b.hasAttribute('disabled')).toBe(true);
    await act(async () => void escape());
    expect(calls).toEqual([]);
    expect(dialog()?.getAttribute('data-open')).toBe('true');
    await v.rerender({ busy: false });
    // The fake window hands a key to its listeners twice; what counts is
    // that Escape is the way out once nothing runs.
    await act(async () => void escape());
    expect(new Set(calls)).toEqual(new Set(['cancel']));
    await settle();
    expect(dialog()?.getAttribute('data-open') ?? 'false').toBe('false');
    await v.unmount();
  });
});
