import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, FakeEvent, type FakeElement } from './mini-dom';
import { mockForFile } from './scoped-mock';

// The account menu with Clerk on (components/ClerkAccount.tsx), used as a
// person would (react-dom/client over test/mini-dom.ts). A real account gets
// Clerk's button, with its account window and Nya's Data & privacy page. A
// shared demo account never does: Clerk's menu shows the email and its
// window every visitor's device with its address. It gets Nya's own menu
// (Settings, Sharing, Sign out), and so does an account the server couldn't
// answer for, with a caution saying why. Clerk is stubbed, and so is the
// server's answer (app/api/demo/me).

// What Clerk was asked to draw: its button (and for whom), and the pages
// added to its window, with what each holds.
const drawn: { userButton: number; pages: { label: string; url: string }[]; bodies: unknown[] } = { userButton: 0, pages: [], bodies: [] };
let drawnFor: (string | undefined)[] = [];
const calls: string[] = [];
// Clerk's listeners (addListener): each one added and not yet taken off.
const listeners = new Set<(resources: { session: unknown }) => void>();
type User = { id: string; fullName: string | null; imageUrl: string; primaryEmailAddress: { emailAddress: string } | null };
let signedIn: { isLoaded: boolean; user: User | null } = { isLoaded: true, user: null };
await mockForFile('@clerk/nextjs', () => ({
  useClerk: () => ({
    addListener: (listener: (resources: { session: unknown }) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    signOut: async () => {
      calls.push('signOut');
    },
    openUserProfile: () => calls.push('openUserProfile'),
  }),
  useUser: () => signedIn,
  UserButton: Object.assign(
    ({ children }: { children: unknown }) => {
      drawn.userButton++;
      drawnFor.push(signedIn.user?.id);
      return children;
    },
    {
      MenuItems: () => null,
      Action: () => null,
      UserProfilePage: ({ label, url, children }: { label: string; url: string; children: unknown }) => {
        drawn.pages.push({ label, url });
        drawn.bodies.push(children);
        return null;
      },
    }
  ),
}));

const dom = installDom();
// The server's answer to app/api/demo/me: set per test. Each ask is kept,
// with a way to answer it later.
const realFetch = globalThis.fetch;
type Ask = { url: string; init?: RequestInit; answer: (res: Response | Error) => void };
let asks: Ask[] = [];
let respond: ((url: string) => Response | Error) | null = null;
globalThis.fetch = ((url: string, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const answer = (res: Response | Error) => (res instanceof Error ? reject(res) : resolve(res));
    asks.push({ url, init, answer });
    if (respond) answer(respond(url));
  })) as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: ClerkAccount, ACCOUNT_UNSURE, deleteAccountPart } = await import('@/components/ClerkAccount');
const { DATA_PAGE } = await import('@/components/ProfileWindow');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALEX: User = { id: 'user_alex', fullName: 'Alex Rivera', imageUrl: 'https://img.clerk.test/alex.png', primaryEmailAddress: { emailAddress: 'alex.demo@example.com' } };
const FUE: User = { id: 'user_fue', fullName: 'Fue', imageUrl: 'https://img.clerk.test/fue.png', primaryEmailAddress: { emailAddress: 'fue@example.com' } };
const isDemo = (id: string) => id === ALEX.id;
/** The server's answer, for whoever is signed in now. */
const server = () => {
  const user = signedIn.user?.id;
  return user ? Response.json({ user, demo: isDemo(user) }) : Response.json({ error: 'Not signed in.' }, { status: 401 });
};
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));

beforeEach(() => {
  drawn.userButton = 0;
  drawn.pages = [];
  drawn.bodies = [];
  drawnFor = [];
  calls.length = 0;
  listeners.clear();
  asks = [];
  respond = server;
  signedIn = { isLoaded: true, user: null };
});

function mount() {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  const props = {
    clearDevice: () => calls.push('clearDevice'),
    onOpenSettings: () => calls.push('settings'),
    onOpenSharing: () => calls.push('sharing'),
  };
  const render = () => act(() => root.render(<ClerkAccount {...props} />));
  render();
  const find = (test: (e: FakeElement) => boolean) => host.findAll(test);
  const trigger = () => find((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-haspopup') === 'menu')[0];
  return {
    host,
    rerender: render,
    trigger,
    items: () => find((e) => e.getAttribute('role') === 'menuitem'),
    skeleton: () => find((e) => (e.getAttribute('class') ?? '').split(' ').includes('user-button-skeleton')).length,
    unmount: () => act(() => root.unmount()),
  };
}

const key = (el: FakeElement, k: string) => {
  const e = new FakeEvent('keydown');
  e.key = k;
  act(() => {
    el.dispatchEvent(e);
  });
};

describe('the account menu', () => {
  test('a real account gets Clerk’s button, its window carrying the Data & privacy page, once the server has said it isn’t a demo', async () => {
    signedIn = { isLoaded: true, user: FUE };
    const v = mount();
    await settle();
    expect(asks.map((a) => a.url)).toEqual(['/api/demo/me']);
    // Never waited on for good: the ask gives up in time, and the menu shows.
    expect(asks[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect(drawn.userButton).toBeGreaterThan(0);
    expect(drawn.pages).toContainEqual({ ...DATA_PAGE });
    expect(v.trigger()).toBeUndefined();
    v.unmount();
  });

  test('signing out through Clerk’s own menu clears what this device keeps once Clerk reports the session gone, and not before', async () => {
    signedIn = { isLoaded: true, user: FUE };
    const v = mount();
    await settle();
    // Clerk's menu signs out without passing through the app: what Clerk
    // reports to the listener ClerkAccount added is all it hears.
    expect(listeners.size).toBe(1);
    const report = (session: unknown) =>
      act(() => {
        for (const listener of [...listeners]) listener({ session });
      });
    // A first report without a session clears nothing: there was none to go.
    report(null);
    expect(calls).toEqual([]);
    report({});
    expect(calls).toEqual([]);
    // Not known yet (Clerk still loading) is not gone.
    report(undefined);
    expect(calls).toEqual([]);
    report(null);
    expect(calls).toEqual(['clearDevice']);
    // Once only: a later report still without one clears nothing more.
    report(null);
    expect(calls).toEqual(['clearDevice']);
    v.unmount();
    expect(listeners.size).toBe(0);
  });

  test('deleting the account from its Data & privacy page clears what this device keeps first, then signs out', async () => {
    signedIn = { isLoaded: true, user: FUE };
    const v = mount();
    await settle();
    // The page as Clerk would draw it in its window: what ClerkAccount gave it.
    respond = (url) => Response.json(url === '/api/account' && asks.at(-1)?.init?.method === 'DELETE' ? {} : { enabled: true, can_delete: true, user: FUE.id, demo: false });
    const body = drawn.bodies.at(-1) as React.ReactNode;
    // Its code first (components/lazy-part.tsx), as once Home has its figures.
    await deleteAccountPart.load();
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    act(() => root.render(<>{body}</>));
    await settle();
    act(() => type(host.findAll((e: FakeElement) => e.getAttribute('aria-label') === 'Type DELETE to confirm')[0], 'DELETE'));
    act(() => click(host.findAll((e: FakeElement) => e.tagName === 'BUTTON' && e.getAttribute('class') === 'danger-outline')[0]));
    await settle();
    expect(asks.map((a) => `${a.init?.method ?? 'GET'} ${a.url}`)).toEqual(['GET /api/demo/me', 'GET /api/account', 'DELETE /api/account']);
    expect(calls).toEqual(['clearDevice', 'signOut']);
    act(() => root.unmount());
    v.unmount();
  });

  test('if the Data & privacy page stops while it runs, it says so in its place, and Try again starts it afresh', async () => {
    signedIn = { isLoaded: true, user: FUE };
    const v = mount();
    await settle();
    respond = () => Response.json({ enabled: true, can_delete: true, user: FUE.id, demo: false });
    const body = drawn.bodies.at(-1) as React.ReactNode;
    await deleteAccountPart.load();
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    // Its read of the account throws as the page starts.
    const stub = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error('stopped');
    }) as unknown as typeof fetch;
    const error = console.error;
    console.error = () => {};
    try {
      act(() => root.render(<>{body}</>));
    } finally {
      globalThis.fetch = stub;
      console.error = error;
    }
    expect(host.textContent).toBe('This page ran into a problem and stopped.Try againReload the page');
    act(() => click(host.findAll((e: FakeElement) => e.tagName === 'BUTTON' && e.textContent === 'Try again')[0]));
    await settle();
    expect(host.textContent).not.toContain('stopped');
    expect(host.findAll((e: FakeElement) => e.getAttribute('aria-label') === 'Type DELETE to confirm')).toHaveLength(1);
    act(() => root.unmount());
    v.unmount();
  });

  test('if the Data & privacy page’s code can’t be loaded, it says so in its place, and Try again fetches it again', async () => {
    signedIn = { isLoaded: true, user: FUE };
    const v = mount();
    await settle();
    respond = () => Response.json({ enabled: true, can_delete: true, user: FUE.id, demo: false });
    const body = drawn.bodies.at(-1) as React.ReactNode;
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    const tryAgain = () => act(() => click(host.findAll((e: FakeElement) => e.tagName === 'BUTTON' && e.textContent === 'Try again')[0]));
    // Its code can't be fetched, as offline before it was ever kept: none of
    // it is here, whatever an earlier test loaded.
    const { load, loaded } = deleteAccountPart;
    let tries = 0;
    deleteAccountPart.load = () => {
      tries++;
      return Promise.reject(new Error('offline'));
    };
    deleteAccountPart.loaded = () => null;
    try {
      act(() => root.render(<>{body}</>));
      await settle();
      expect(host.textContent).toBe("This page couldn't be loaded. It needs a connection the first time it opens after an update.Try againReload the page");
      expect(tries).toBe(1);
      tryAgain();
      await settle();
      expect(tries).toBe(2);
      expect(host.textContent).toContain("This page couldn't be loaded.");
    } finally {
      deleteAccountPart.load = load;
      deleteAccountPart.loaded = loaded;
    }
    // Online again: Try again brings the page.
    await deleteAccountPart.load();
    tryAgain();
    await settle();
    expect(host.textContent).not.toContain("couldn't be loaded");
    expect(host.findAll((e: FakeElement) => e.getAttribute('aria-label') === 'Type DELETE to confirm')).toHaveLength(1);
    act(() => root.unmount());
    v.unmount();
  });

  test('a demo account never gets Clerk’s button: Nya’s menu, under its picture, with Settings, Sharing and Sign out, and no email', async () => {
    signedIn = { isLoaded: true, user: ALEX };
    const v = mount();
    await settle();
    expect(drawn).toEqual({ userButton: 0, pages: [], bodies: [] });
    const trigger = v.trigger();
    expect(trigger.getAttribute('aria-label')).toBe('Account');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    // Its picture, as Clerk's button draws it; a 44px target (.icon-btn).
    expect(trigger.getAttribute('class')).toBe('icon-btn account-menu-btn');
    expect(trigger.findAll((e) => e.tagName === 'IMG').map((e) => [e.getAttribute('src'), e.getAttribute('alt')])).toEqual([[ALEX.imageUrl, '']]);
    // The first button in the slot, where Dashboard gives focus back to (avatarButton).
    expect(v.host.findAll((e) => e.tagName === 'BUTTON')[0]).toBe(trigger);
    act(() => click(trigger));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(v.items().map((e) => e.textContent)).toEqual(['Settings', 'Sharing', 'Sign out']);
    // A demo account knows what it is: no caution under its items, and
    // nothing describing them.
    expect(v.host.findAll((e) => (e.getAttribute('class') ?? '').startsWith('notice '))).toHaveLength(0);
    expect(v.host.findAll((e) => e.getAttribute('role') === 'menu')[0].getAttribute('aria-describedby')).toBeNull();
    // Nothing of the sign-in: no email, no Manage account, no way to Clerk's window.
    expect(v.host.textContent).not.toContain(ALEX.primaryEmailAddress!.emailAddress);
    expect(v.host.textContent).not.toContain('Manage account');
    expect(v.host.textContent).not.toContain('Alex Rivera');
    act(() => click(v.items()[0]));
    expect(v.items()).toHaveLength(0);
    act(() => click(trigger));
    act(() => click(v.items()[1]));
    expect(calls).toEqual(['settings', 'sharing']);
    expect(calls).not.toContain('openUserProfile');
    v.unmount();
  });

  test('its Sign out clears what this device keeps, then signs out through Clerk', async () => {
    signedIn = { isLoaded: true, user: ALEX };
    const v = mount();
    await settle();
    act(() => click(v.trigger()));
    act(() => click(v.items()[2]));
    await settle();
    expect(calls).toEqual(['clearDevice', 'signOut']);
    v.unmount();
  });

  test('used from the keys: opens on its first item, moves with the arrows, and Escape gives focus back to the button', async () => {
    signedIn = { isLoaded: true, user: ALEX };
    const v = mount();
    await settle();
    const trigger = v.trigger();
    key(trigger, 'ArrowDown');
    const [settings, sharing, signOut] = v.items();
    expect(dom.document.activeElement).toBe(settings);
    key(settings, 'ArrowDown');
    expect(dom.document.activeElement).toBe(sharing);
    key(sharing, 'End');
    expect(dom.document.activeElement).toBe(signOut);
    key(signOut, 'ArrowDown');
    expect(dom.document.activeElement).toBe(settings);
    key(settings, 'Escape');
    expect(v.items()).toHaveLength(0);
    expect(dom.document.activeElement).toBe(trigger);
    // Opened with a click, on its first item too; Tab closes it.
    act(() => click(trigger));
    expect(dom.document.activeElement).toBe(v.items()[0]);
    key(v.items()[0], 'Tab');
    expect(v.items()).toHaveLength(0);
    // A press anywhere else closes it; one inside it doesn't.
    act(() => click(trigger));
    act(() => {
      v.items()[1].dispatchEvent(new FakeEvent('pointerdown'));
    });
    expect(v.items()).toHaveLength(3);
    act(() => {
      dom.document.body.dispatchEvent(new FakeEvent('pointerdown'));
    });
    expect(v.items()).toHaveLength(0);
    v.unmount();
  });

  test('until the server answers, the circle the app loading drew, and neither menu', async () => {
    respond = null;
    signedIn = { isLoaded: true, user: ALEX };
    const v = mount();
    await settle();
    expect(v.skeleton()).toBe(1);
    expect(drawn.userButton).toBe(0);
    expect(v.trigger()).toBeUndefined();
    // And while Clerk loads, without asking.
    signedIn = { isLoaded: false, user: null };
    asks = [];
    const w = mount();
    await settle();
    expect(w.skeleton()).toBe(1);
    expect(asks).toEqual([]);
    v.unmount();
    w.unmount();
  });

  test('when the server can’t answer, or answers for another account, Nya’s menu: never Clerk’s for want of an answer', async () => {
    const failures: [string, () => Response | Error][] = [
      ['an error', () => Response.json({ error: 'Something went wrong.' }, { status: 500 })],
      ['no network', () => new Error('offline')],
      ['not JSON', () => new Response('<html>', { status: 200 })],
      ['another account', () => Response.json({ user: 'user_someone_else', demo: false })],
      ['no answer at all', () => Response.json({})],
    ];
    for (const [why, answer] of failures) {
      drawn.userButton = 0;
      respond = answer;
      signedIn = { isLoaded: true, user: FUE };
      const v = mount();
      await settle();
      expect({ why, userButton: drawn.userButton, menu: !!v.trigger() }).toEqual({ why, userButton: 0, menu: true });
      // Its menu says why there is no Manage account, and to load the page
      // again: a caution under the items, in the same panel, outside the
      // menu's list, so the arrow keys never land on it; and it describes
      // the list, so a screen reader says it as focus enters the items.
      act(() => click(v.trigger()));
      const notices = v.host.findAll((e) => (e.getAttribute('class') ?? '').startsWith('notice '));
      expect({ why, notices: notices.map((e) => e.getAttribute('class')) }).toEqual({ why, notices: ['notice caution'] });
      expect(notices[0].textContent).toContain(ACCOUNT_UNSURE);
      const list = v.host.findAll((e) => e.getAttribute('role') === 'menu')[0];
      expect(list.findAll((e) => (e.getAttribute('class') ?? '').startsWith('notice '))).toHaveLength(0);
      const note = notices[0].parentNode as FakeElement;
      expect(note.parentNode).toBe(list.parentNode);
      expect(note.getAttribute('id')).toBe(`${list.getAttribute('id')}-note`);
      expect(list.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
      expect(v.trigger().getAttribute('aria-controls')).toBe(list.getAttribute('id'));
      expect(v.items().map((e) => e.textContent)).toEqual(['Settings', 'Sharing', 'Sign out']);
      v.unmount();
    }
  });

  test('a change of account in place asks again, and an answer for the one before is never used', async () => {
    // Fue's answer in: Clerk's button. Alex, the demo, signs in in place:
    // not drawn for Alex even once, while Alex's answer is on its way.
    respond = null;
    signedIn = { isLoaded: true, user: FUE };
    const before = mount();
    act(() => asks[0].answer(Response.json({ user: FUE.id, demo: false })));
    await settle();
    expect(drawnFor.length).toBeGreaterThan(0);
    signedIn = { isLoaded: true, user: ALEX };
    before.rerender();
    await settle();
    expect(drawnFor.filter((u) => u === ALEX.id)).toEqual([]);
    expect(before.skeleton()).toBe(1);
    before.unmount();
    asks = [];
    drawn.userButton = 0;
    drawnFor = [];

    signedIn = { isLoaded: true, user: FUE };
    const v = mount();
    // Fue's answer is still on its way when Alex, the demo, signs in in place.
    signedIn = { isLoaded: true, user: ALEX };
    v.rerender();
    expect(asks.map((a) => a.url)).toEqual(['/api/demo/me', '/api/demo/me']);
    // The late answer, for Fue, doesn't give Alex Clerk's button.
    act(() => asks[0].answer(Response.json({ user: FUE.id, demo: false })));
    await settle();
    expect(drawn.userButton).toBe(0);
    expect(v.skeleton()).toBe(1);
    act(() => asks[1].answer(Response.json({ user: ALEX.id, demo: true })));
    await settle();
    expect(drawn.userButton).toBe(0);
    expect(drawnFor).toEqual([]);
    expect(v.trigger()).toBeDefined();
    // And back to a real account: asked again, the circle meanwhile, then Clerk's.
    signedIn = { isLoaded: true, user: FUE };
    v.rerender();
    expect(v.skeleton()).toBe(1);
    expect(v.trigger()).toBeUndefined();
    act(() => asks[2].answer(Response.json({ user: FUE.id, demo: false })));
    await settle();
    expect(drawn.userButton).toBeGreaterThan(0);
    expect(v.trigger()).toBeUndefined();
    v.unmount();
  });
});
