import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { BACK_MARK, GIVE_UP_MS, createBackStack, type BackLayer } from '@/lib/back-stack';
import { FakeHistory } from './fake-history';

// The system's Back over what is open (lib/back-stack.ts), on a history made
// for it (test/fake-history.ts): what each Back does, and that no way of
// closing leaves an entry to press Back through, or takes the page's own.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

/** Lets `ms` pass, with what each step of it sets off. */
async function pass(ms = 40) {
  for (let i = 0; i <= ms; i += 5) {
    for (let k = 0; k < 4; k++) await Promise.resolve();
    jest.advanceTimersByTime(5);
  }
  for (let k = 0; k < 4; k++) await Promise.resolve();
}

type Win = Parameters<typeof createBackStack>[0];

/** A page with a stack, drawn. */
async function page(h = new FakeHistory()) {
  const stack = createBackStack(h.window() as Win);
  stack.begin();
  await pass();
  /** Something with levels open over the page; it may refuse to go back. */
  const open = (levels = 1, over: Partial<BackLayer> = {}) => {
    const it = {
      level: levels,
      refuses: false,
      asked: 0,
      layer: null as unknown as BackLayer,
      shut: () => {
        it.level = 0;
        close();
      },
      deeper: () => {
        it.level += 1;
        it.layer.steps = Math.min(it.level, 2);
        stack.changed();
      },
      up: () => {
        it.level -= 1;
        it.layer.steps = Math.min(it.level, 2);
        if (it.level === 0) close();
        else stack.changed();
      },
    };
    it.layer = {
      steps: Math.min(levels, 2),
      back: () => {
        it.asked += 1;
        if (!it.refuses) it.up();
      },
      ...over,
    };
    const close = stack.add(it.layer);
    return it;
  };
  return { h, stack, open, at: () => h.index - 1 };
}

describe('Back, over one sheet', () => {
  test('closes it and stays on the page; the next Back leaves', async () => {
    const { h, open, at } = await page();
    const sheet = open();
    await pass();
    expect(at()).toBe(1);
    h.back();
    await pass();
    expect([sheet.level, at()]).toEqual([0, 0]);
    h.back();
    expect(h.left).toBe(true);
  });

  test('closed any other way (X, backdrop, Escape, Done), its entry goes with it', async () => {
    const { h, open, at } = await page();
    for (let i = 0; i < 3; i++) {
      const sheet = open();
      await pass();
      sheet.shut();
      await pass();
      expect([at(), sheet.asked]).toEqual([0, 0]);
    }
    h.back();
    expect(h.left).toBe(true);
  });

  test('takes one level at a time, past the two a sheet says it has', async () => {
    const { h, open, at } = await page();
    const sheet = open();
    await pass();
    sheet.deeper();
    sheet.deeper();
    sheet.deeper();
    await pass();
    for (const level of [3, 2, 1, 0]) {
      expect(h.left).toBe(false);
      h.back();
      await pass();
      expect(sheet.level).toBe(level);
    }
    expect(at()).toBe(0);
  });

  test('one Back closes it after its own arrow went back a level', async () => {
    const { h, open, at } = await page();
    const sheet = open(2);
    await pass();
    sheet.up();
    await pass();
    h.back();
    await pass();
    expect([sheet.level, at()]).toEqual([0, 0]);
  });

  test('pressed twice at once, takes two levels and never the page', async () => {
    const { h, open, at } = await page();
    const sheet = open(2);
    await pass();
    h.back();
    h.back();
    await pass();
    expect([sheet.level, at(), h.left]).toEqual([0, 0, false]);
  });
});

describe('a sheet that will not close (saving)', () => {
  test('stays through every Back, on the same entry, and none is added after a Back', async () => {
    const { h, open, at } = await page();
    const sheet = open();
    await pass();
    sheet.refuses = true;
    h.calls = [];
    for (let i = 1; i <= 4; i++) {
      h.back();
      await pass();
      expect([sheet.level, sheet.asked, at()]).toEqual([1, i, 1]);
    }
    // Forward onto the entry it left: Chrome's next Back would skip the page
    // over an entry pushed with no tap since.
    expect(h.calls.filter((c) => c === 'push')).toEqual([]);
    expect(h.calls.filter((c) => c === 'go 1')).toHaveLength(4);
    sheet.refuses = false;
    h.back();
    await pass();
    expect([sheet.level, at()]).toEqual([0, 0]);
  });
});

describe('more than one thing open', () => {
  test('a sheet opened over another closes first', async () => {
    const { h, open, at } = await page();
    const under = open();
    const over = open();
    await pass();
    expect(at()).toBe(2);
    h.back();
    await pass();
    expect([over.level, under.level, at()]).toEqual([0, 1, 1]);
    h.back();
    await pass();
    expect([under.level, at()]).toEqual([0, 0]);
  });

  test('Settings stays behind a sheet, whichever opened last', async () => {
    const { h, open } = await page();
    const sheet = open();
    const settings = open(2, { under: true });
    await pass();
    h.back();
    await pass();
    expect([sheet.level, settings.level]).toEqual([0, 2]);
  });

  test('a sheet that opens another as it closes hands its entry on', async () => {
    const { h, open, at } = await page();
    const first = open();
    await pass();
    h.calls = [];
    first.shut();
    const second = open();
    await pass();
    expect([h.calls, at()]).toEqual([[], 1]);
    h.back();
    await pass();
    expect([second.level, at()]).toEqual([0, 0]);
  });

  test('one that opens it a moment later, or while the first move is on its way, too', async () => {
    for (const later of [0, 2, 60]) {
      const { h, open, at } = await page();
      const first = open(2);
      await pass();
      first.shut();
      for (let k = 0; k < 4; k++) await Promise.resolve();
      jest.advanceTimersByTime(later);
      const second = open();
      await pass(80);
      expect(at()).toBe(1);
      h.back();
      await pass();
      expect([second.level, at(), h.left]).toEqual([0, 0, false]);
    }
  });
});

describe('entries whose sheet has gone', () => {
  test('Forward after Back opens nothing and comes straight back', async () => {
    const { h, open, at } = await page();
    open();
    await pass();
    h.back();
    await pass();
    h.forward();
    await pass();
    expect(at()).toBe(0);
    h.back();
    expect(h.left).toBe(true);
  });

  test('a reload with a sheet open goes down to the page once it is drawn, never before', async () => {
    const h = new FakeHistory('/?tab=plan', { [BACK_MARK]: 0 });
    h.pushState({ [BACK_MARK]: 1 }, '');
    h.pushState({ [BACK_MARK]: 2 }, '');
    const stack = createBackStack(h.window() as Win);
    await pass(500);
    expect(h.index).toBe(3);
    stack.begin();
    await pass();
    expect(h.index).toBe(1);
  });

  test('a reload in Settings keeps its entries, and Back steps out of it', async () => {
    const h = new FakeHistory('/?tab=plan', { [BACK_MARK]: 0 });
    h.pushState({ [BACK_MARK]: 1 }, '', '/?tab=plan&settings=data');
    h.pushState({ [BACK_MARK]: 2 }, '');
    const stack = createBackStack(h.window() as Win);
    const back = jest.fn();
    // Settings, from the address, in the commit that says the page is drawn.
    stack.add({ back, steps: 2, under: true });
    stack.begin();
    await pass();
    expect(h.index).toBe(3);
    h.back();
    expect(back).toHaveBeenCalledTimes(1);
  });

  test('a page that never says it is drawn has them left a second after it loads', async () => {
    const h = new FakeHistory('/reports', { [BACK_MARK]: 0 });
    h.pushState({ [BACK_MARK]: 1 }, '');
    createBackStack(h.window() as Win);
    for (const l of h.load) l();
    await pass(900);
    expect(h.index).toBe(2);
    await pass(200);
    expect(h.index).toBe(1);
  });

  test('a move the browser drops is given up on, tried again, and not for ever', async () => {
    const { h, open, at } = await page();
    const sheet = open();
    await pass();
    h.stuck = true;
    sheet.shut();
    await pass(GIVE_UP_MS * 8);
    expect(h.calls.filter((c) => c === 'go -1')).toHaveLength(5);
    // The next Back lands on the page's own entry, and all is as it was.
    h.stuck = false;
    h.back();
    await pass();
    expect(at()).toBe(0);
    const next = open();
    await pass();
    h.back();
    await pass();
    expect([next.level, at()]).toEqual([0, 0]);
  });

  test('stay while a frame (Plaid Link) has focus, and go once it has not', async () => {
    const { h, open, at } = await page();
    const sheet = open();
    await pass();
    h.document.activeElement = { tagName: 'IFRAME' };
    sheet.shut();
    await pass(GIVE_UP_MS * 3);
    expect(at()).toBe(1);
    h.document.activeElement = null;
    await pass(GIVE_UP_MS + 50);
    expect(at()).toBe(0);
  });
});

describe('the address', () => {
  test('is the page\'s own entry\'s once Settings is closed', async () => {
    const { h, stack, open } = await page();
    stack.setAddress('/?tab=plan');
    expect(h.url).toBe('/?tab=plan');
    const settings = open(1, { under: true });
    stack.setAddress('/?tab=plan&settings=list');
    await pass();
    expect([h.entries[1].url, h.url]).toEqual(['/?tab=plan', '/?tab=plan&settings=list']);
    settings.shut();
    stack.setAddress('/?tab=plan');
    await pass();
    expect([h.index, h.url]).toEqual([1, '/?tab=plan']);
  });

  test('is not written on an entry about to be left', async () => {
    const { h, stack, open } = await page();
    const sheet = open();
    await pass();
    sheet.shut();
    stack.setAddress('/?tab=accounts');
    await pass();
    expect([h.index, h.url]).toEqual([1, '/?tab=accounts']);
  });

  test('of another page is never written over by this one\'s', async () => {
    const { h, stack } = await page();
    stack.setAddress('/?tab=plan');
    h.pushState({}, '', '/reports');
    stack.changed();
    await pass();
    expect(h.url).toBe('/reports');
  });
});

describe('beside Next\'s router', () => {
  const TREE = '__PRIVATE_NEXTJS_INTERNALS_TREE';

  test('an entry the router makes another page\'s, signed out with a sheet open, is left there', async () => {
    const { h, open, at } = await page(new FakeHistory('/?tab=plan'));
    const sheet = open();
    await pass();
    h.replaceState({ __NA: true, [TREE]: 'sign-in' }, '', '/sign-in?redirect_url=%2F');
    sheet.shut();
    await pass();
    expect([at(), h.url]).toEqual([1, '/sign-in?redirect_url=%2F']);
    expect((h.state as Record<string, unknown>)[BACK_MARK]).toBeUndefined();
  });

  test('an entry keeps its place when the router writes its own state over it', async () => {
    const { h, open } = await page();
    const sheet = open();
    await pass();
    h.replaceState({ __NA: true, [TREE]: 'new' }, '');
    expect((h.state as Record<string, unknown>)[BACK_MARK]).toBe(1);
    h.back();
    await pass();
    expect(sheet.level).toBe(0);
  });

  /** The router, listening after the stack, which the root layout made
   *  (BackSteps): what it keeps goes with each entry added or replaced, and
   *  `read` is what each popstate gave it. */
  function router(h: FakeHistory, keeps: string) {
    const read: unknown[] = [];
    const tree = () => (h.state as Record<string, unknown> | null)?.[TREE];
    for (const m of ['pushState', 'replaceState'] as const) {
      const was = h[m].bind(h);
      h[m] = (data, unused, url) => was(TREE in ((data as object) ?? {}) ? data : { ...(data as object), __NA: true, [TREE]: tree() }, unused, url);
    }
    h.popstate.push((e) => read.push((e.state as Record<string, unknown>)[TREE]));
    h.replaceState({ [TREE]: keeps }, '');
    return read;
  }

  test('after a refresh, an entry landed on has what the router keeps now, before the router reads it', async () => {
    const h = new FakeHistory('/');
    const { open } = await page(h);
    const read = router(h, 'old');
    open(2);
    await pass();
    h.replaceState({ [TREE]: 'new' }, '');
    h.back();
    await pass();
    h.back();
    await pass();
    expect(read).toEqual(['new', 'new']);
  });

  test('never what it keeps for another page', async () => {
    const h = new FakeHistory('/');
    const { open } = await page(h);
    const read = router(h, 'dashboard');
    open().shut();
    const first = open();
    await pass();
    first.shut();
    await pass();
    // On to another page, whose first sheet marks its entry too.
    h.pushState({ [BACK_MARK]: 0, [TREE]: 'reports' }, '', '/reports');
    read.length = 0;
    h.back();
    expect(read).toEqual(['dashboard']);
  });

  test('if it hears of a Back first and draws the page again, the Back still counts', async () => {
    const { h, stack, open, at } = await page();
    h.popstate.unshift(() => stack.setAddress('/?tab=plan'));
    const sheet = open();
    await pass();
    h.back();
    await pass();
    expect([sheet.level, at()]).toEqual([0, 0]);
  });

  test('Back over nothing open is the router\'s alone', async () => {
    const { h, at } = await page();
    h.pushState({ __NA: true }, '', '/reports');
    h.calls = [];
    h.back();
    await pass();
    expect([h.calls, at()]).toEqual([[], 0]);
  });
});

test('the scroll position is the page\'s to keep only while something is open', async () => {
  const { h, open } = await page();
  const sheet = open();
  await pass();
  expect(h.scrollRestoration).toBe('manual');
  sheet.shut();
  await pass(400);
  expect(h.scrollRestoration).toBe('auto');
});

test('a Back the browser drew itself (iOS\'s swipe) says so for a moment', async () => {
  const { h, stack, open } = await page();
  open(2);
  await pass();
  h.back();
  expect(stack.drawn()).toBe(false);
  h.back({ hasUAVisualTransition: true });
  expect(stack.drawn()).toBe(true);
  await pass(150);
  expect(stack.drawn()).toBe(false);
});
