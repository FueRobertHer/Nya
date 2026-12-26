import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDom, trackRoots, FakeElement, FakeEvent } from './mini-dom';

// Dragging a sheet down to close it (components/sheet-drag.ts, in
// components/Sheet.tsx): by its handle or header, on a phone, by touch.
// Rendered with react-dom/client over test/mini-dom.ts, the finger a run of
// pointer events. How far and how fast counts is test/swipe.test.ts's.

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act, useState } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { Sheet } = await import('@/components/Sheet');

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const HEIGHT = 500;
/** An element's `closest`, for a list of tags and roles, which mini-dom has none of. */
function closest(this: FakeElement, list: string): FakeElement | null {
  const wanted = list.split(', ');
  for (let e: FakeElement | null = this; e instanceof FakeElement; e = e.parentNode as FakeElement | null) if (wanted.includes(e.tagName.toLowerCase()) || wanted.includes(`[role="${e.getAttribute('role')}"]`)) return e;
  return null;
}
let wide = false;
beforeEach(() => {
  wide = false;
  Object.assign(dom.document.defaultView as unknown as object, { matchMedia: (query: string) => ({ matches: query === '(min-width: 720px)' && wide }) });
});

async function mount({ refuses = false } = {}) {
  const asked = { close: 0, back: 0 };
  let shut = () => {};
  function Page() {
    const [open, setOpen] = useState(true);
    shut = () => setOpen(false);
    return (
      <Sheet
        open={open}
        title="Coffee"
        onBack={() => void (asked.back += 1)}
        onClose={() => {
          asked.close += 1;
          if (!refuses) setOpen(false);
        }}
      >
        <p>Body</p>
      </Sheet>
    );
  }
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  act(() => createRoot(host as unknown as HTMLElement).render(<Page />));
  await settle();
  const by = (cls: string) => host.findAll((e) => (e.getAttribute('class') ?? '').split(' ').includes(cls))[0] as FakeElement & { style: Record<string, string>; offsetHeight: number };
  const sheet = by('sheet');
  sheet.offsetHeight = HEIGHT;
  for (const c of ['sheet-handle', 'sheet-header']) Object.assign(by(c), { setPointerCapture: () => {} });
  let t = 1000;
  /** One pointer event at `y`, `ms` after the last. */
  const point = (type: string, el: FakeElement, y: number, { x = 100, ms = 200, ...more }: Record<string, unknown> & { x?: number; ms?: number } = {}) => {
    t += ms;
    const e = Object.assign(new FakeEvent(`pointer${type}`), { clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'touch', ...more });
    Object.defineProperty(e, 'timeStamp', { value: t });
    Object.assign(el, { closest });
    act(() => void el.dispatchEvent(e));
  };
  const drawn = () => [sheet.style.transform || '', by('sheet-backdrop').style.opacity || '', sheet.style.transition || ''];
  return { by, point, drawn, asked, shut: () => act(() => shut()), open: () => by('sheet')?.getAttribute('data-open') };
}
const AT_REST = ['', '', ''];

describe('dragging a sheet down', () => {
  for (const part of ['sheet-handle', 'sheet-header'])
    test(`by its ${part.slice(6)}, follows the finger, and past a share of its height closes as its close button does`, async () => {
      const v = await mount();
      v.point('down', v.by(part), 100);
      v.point('move', v.by(part), 235);
      expect(v.drawn()).toEqual(['translateY(125px)', '0.75', 'none']);
      v.point('up', v.by(part), 235);
      // Its own styles gone, so the sheet's transition takes it from there.
      expect([v.drawn(), v.asked]).toEqual([AT_REST, { close: 1, back: 0 }]);
      await settle();
      expect(v.open()).toBe('false');
    });

  test('let go too soon, springs back and closes nothing', async () => {
    const v = await mount();
    v.point('down', v.by('sheet-header'), 100);
    v.point('move', v.by('sheet-header'), 160);
    v.point('up', v.by('sheet-header'), 160);
    expect([v.drawn(), v.asked.close, v.open()]).toEqual([AT_REST, 0, 'true']);
  });

  test('refused (a save under way), springs back', async () => {
    const v = await mount({ refuses: true });
    v.point('down', v.by('sheet-header'), 100);
    v.point('move', v.by('sheet-header'), 400);
    v.point('up', v.by('sheet-header'), 400);
    await settle();
    expect([v.drawn(), v.asked.close, v.open()]).toEqual([AT_REST, 1, 'true']);
  });

  test('never up, and never sideways', async () => {
    const v = await mount();
    v.point('down', v.by('sheet-header'), 300);
    v.point('move', v.by('sheet-header'), 200);
    expect(v.drawn()[0]).toBe('translateY(0px)');
    v.point('up', v.by('sheet-header'), 200);
    v.point('down', v.by('sheet-header'), 100);
    v.point('move', v.by('sheet-header'), 110, { x: 180 });
    v.point('move', v.by('sheet-header'), 400, { x: 180 });
    expect(v.drawn()).toEqual(AT_REST);
    v.point('up', v.by('sheet-header'), 400, { x: 180 });
    expect(v.asked.close).toBe(0);
  });

  test('not from a button in the header, its icon included', async () => {
    const v = await mount();
    for (const button of v.by('sheet-header').findAll((e) => e.tagName === 'BUTTON' || e.tagName.toLowerCase() === 'svg')) {
      v.point('down', button, 100);
      v.point('move', button, 400);
      v.point('up', button, 400);
    }
    expect([v.drawn(), v.asked.close]).toEqual([AT_REST, 0]);
  });

  test('not from its body, with a mouse, or as a panel at the side', async () => {
    const v = await mount();
    const pull = (part: string, more = {}) => {
      v.point('down', v.by(part), 100, more);
      v.point('move', v.by(part), 400, more);
      expect(v.drawn()).toEqual(AT_REST);
      v.point('up', v.by(part), 400, more);
    };
    pull('sheet-body');
    pull('sheet-header', { pointerType: 'mouse' });
    wide = true;
    pull('sheet-header');
    expect(v.asked.close).toBe(0);
  });

  test('a second finger, or the browser taking the touch, ends it', async () => {
    const v = await mount();
    for (const [type, more] of [
      ['down', { pointerId: 2, isPrimary: false }],
      ['cancel', {}],
    ] as const) {
      v.point('down', v.by('sheet-header'), 100);
      v.point('move', v.by('sheet-header'), 300);
      expect(v.drawn()[0]).toBe('translateY(190px)');
      v.point(type, v.by('sheet-header'), 300, more);
      expect(v.drawn()).toEqual(AT_REST);
      v.point('up', v.by('sheet-header'), 400);
    }
    expect(v.asked.close).toBe(0);
  });

  test('closed under the finger, it lets go of it', async () => {
    const v = await mount();
    v.point('down', v.by('sheet-header'), 100);
    v.point('move', v.by('sheet-header'), 300);
    v.shut();
    expect(v.drawn()).toEqual(AT_REST);
    v.point('up', v.by('sheet-header'), 300);
    expect(v.asked.close).toBe(0);
  });
});

test('its two parts take no scroll on a phone, only a pinch, and the wide panel leaves touch alone', () => {
  const css = readFileSync(join(import.meta.dir, '..', 'app/globals.css'), 'utf8').replace(/\r\n/g, '\n');
  expect(css).toContain('.sheet-handle,\n.sheet-header {\n  touch-action: pinch-zoom;\n}');
  const wideRules = css.slice(css.indexOf('/* ...and a panel from the right on wider screens. */'));
  expect(wideRules.slice(0, wideRules.indexOf('\n}\n'))).toContain('touch-action: auto;');
  // The breakpoint is the hook's.
  expect(wideRules).toStartWith('/* ...and a panel from the right on wider screens. */\n@media (min-width: 720px) {');
});
