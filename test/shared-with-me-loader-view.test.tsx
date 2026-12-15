import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type FakeElement } from './mini-dom';

// What others share with me before its code is in
// (components/SharedWithMeLoader.tsx), used as a person would
// (react-dom/client over test/mini-dom.ts). While the code is on its way, a
// device whose last good read had something shared holds the section's place
// with its skeleton, as the cards hold it until their read answers
// (test/shared-with-me-loading-view.test.tsx); any other device draws nothing.
// If the code can't be loaded, or the cards stop while they run, that is
// said only where shares were remembered, critical, as the cards say it when
// none of what is shared can be shown. The read is held, so the cards never
// answer here. This file loads the part (sharedWithMePart), which no other
// file asks to be unloaded (test/lazy-parts.test.tsx). A failed load swaps
// the part's own load for one that fails, and puts it back after.

const dom = installDom();

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { SharedWithMe, sharedWithMePart } = await import('@/components/SharedWithMeLoader');
const { rememberShares } = await import('@/components/shared-seen');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const g = globalThis as { fetch: typeof fetch; IntersectionObserver?: unknown };
const realFetch = g.fetch;
g.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
afterAll(() => {
  g.fetch = realFetch;
  dom.uninstall();
});

const SEEN = 'user_loader_seen';
const NEW = 'user_loader_new';
rememberShares(SEEN, true);

/** Both devices' stand-ins, drawn in one go. */
function mount() {
  const host = (viewer: string) => {
    const el = dom.document.createElement('div');
    dom.document.body.appendChild(el);
    return { el, root: createRoot(el as unknown as HTMLElement), viewer };
  };
  const both = [host(SEEN), host(NEW)];
  act(() => {
    for (const h of both) h.root.render(<SharedWithMe viewer={h.viewer} refreshKey="k" />);
  });
  const [seen, none] = both.map((h) => h.el as unknown as FakeElement);
  return {
    seen,
    none,
    unmount: () =>
      act(() => {
        for (const h of both) h.root.unmount();
      }),
  };
}
const busy = (el: FakeElement) => el.findAll((e) => e.getAttribute('aria-busy') === 'true').length;
const statuses = (el: FakeElement) => el.findAll((e) => e.getAttribute('role') === 'status').map((e) => e.textContent);
/** The critical notices announced in a device's place (components/TotalCaveats.tsx Notice). */
const critical = (el: FakeElement) => el.findAll((e) => e.getAttribute('class') === 'notice critical' && e.getAttribute('role') === 'alert');

/** Waits for the part's code to come from the disk: the import the
 *  stand-in started, however long it takes. */
async function arrival() {
  await act(async () => void (await sharedWithMePart.load()));
  expect(sharedWithMePart.loaded()).not.toBeNull();
}

describe('Shared with me while its code is on its way', () => {
  test('on a device whose last read had shares, its place is held; on any other, nothing is drawn, before the code arrives and after', async () => {
    expect(sharedWithMePart.loaded()).toBeNull();
    const v = mount();
    // The code isn't in yet: this is the stand-in.
    expect(sharedWithMePart.loaded()).toBeNull();
    expect(busy(v.seen)).toBe(1);
    expect(statuses(v.seen)).toEqual(['Loading what is shared with you']);
    expect(v.seen.findAll((e) => e.getAttribute('class') === 'incoming-spot')).toHaveLength(1);
    expect(v.none.childNodes).toHaveLength(0);
    await arrival();
    // The cards themselves, their read held: the same place, still held.
    expect(busy(v.seen)).toBe(1);
    expect(statuses(v.seen)).toEqual(['Loading what is shared with you']);
    expect(busy(v.none)).toBe(0);
    expect(v.none.textContent).toBe('');
    v.unmount();
  });

  test('if the cards stop while they run, only a device whose last read had shares is told, and Try again starts them afresh', async () => {
    await sharedWithMePart.load();
    // Watching for the section on screen throws as the cards start.
    const watcher = g.IntersectionObserver;
    g.IntersectionObserver = class {
      constructor() {
        throw new Error('stopped');
      }
    };
    const error = console.error;
    console.error = () => {};
    const v = (() => {
      try {
        return mount();
      } finally {
        if (watcher === undefined) delete g.IntersectionObserver;
        else g.IntersectionObserver = watcher;
        console.error = error;
      }
    })();
    // The cards' own words when none of what is shared can be shown, as
    // critical as theirs (SharedWithMeView), then why.
    expect(v.seen.textContent).toBe('Critical: What is shared with you couldn’t be shown just now. Shared with me ran into a problem and stopped.Try againReload the page');
    expect(critical(v.seen)).toHaveLength(1);
    expect(v.none.textContent).toBe('');
    act(() => click(v.seen.findAll((e) => e.tagName === 'BUTTON' && e.textContent === 'Try again')[0]));
    expect(busy(v.seen)).toBe(1);
    expect(v.seen.textContent).not.toContain('stopped');
    v.unmount();
  });
});

describe("Shared with me when its code can't be loaded", () => {
  test('only a device whose last read had shares is told, as critically as the cards tell it, and Try again fetches it again', async () => {
    const tryAgain = (el: FakeElement) => act(() => click(el.findAll((e) => e.tagName === 'BUTTON' && e.textContent === 'Try again')[0]));
    // Its code can't be fetched, as offline before it was ever kept: none of
    // it is here, whatever the tests above loaded.
    const { load, loaded } = sharedWithMePart;
    let tries = 0;
    sharedWithMePart.load = () => {
      tries++;
      return Promise.reject(new Error('offline'));
    };
    sharedWithMePart.loaded = () => null;
    let v: ReturnType<typeof mount>;
    try {
      v = mount();
      await act(async () => {});
      // The cards' own words when none of what is shared can be shown, as
      // critical as theirs (SharedWithMeView), then why.
      expect(v.seen.textContent).toBe('Critical: What is shared with you couldn’t be shown just now. Shared with me needs a connection the first time it opens after an update.Try againReload the page');
      expect(critical(v.seen)).toHaveLength(1);
      expect(v.none.childNodes).toHaveLength(0);
      expect(tries).toBe(2);
      tryAgain(v.seen);
      await act(async () => {});
      expect(tries).toBe(3);
      expect(critical(v.seen)).toHaveLength(1);
    } finally {
      sharedWithMePart.load = load;
      sharedWithMePart.loaded = loaded;
    }
    // Online again: Try again brings the cards, which hold the place until
    // their read answers.
    await sharedWithMePart.load();
    tryAgain(v.seen);
    expect(critical(v.seen)).toHaveLength(0);
    expect(busy(v.seen)).toBe(1);
    expect(v.none.childNodes).toHaveLength(0);
    v.unmount();
  });
});
