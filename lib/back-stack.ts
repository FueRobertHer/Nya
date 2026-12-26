// lib/back-stack.ts
//
// What the system's Back (Android's button or gesture, iOS's edge swipe, a
// browser's arrow) does while something is open over the page: a sheet, a
// level inside one, Settings. It takes one step back in what is open, the
// same step as the back arrow or the close button on screen, instead of
// leaving Nya. components/back-step.ts is how a component says it is open.
//
// HOW. Whatever is open is a layer, with how many steps back it knows of (a
// sheet 1, or 2 while it shows a back arrow). Each step has an entry in the
// browser's history above the page's own, all at the page's address, marked
// with its place (1, 2, ..., the page's own 0) in the entry's state. A Back
// lands one entry lower, and that runs the top layer's own way back, once,
// whatever it is. Then the two are made to agree again:
//
// - Something still open with too few entries (a sheet that refused to close
//   while it saves, a third level): forward again onto the entry just left,
//   which is still there. Never a new entry after a Back: Chrome skips the
//   page's own entry on the next Back when a page adds one with no tap since.
// - Nothing open and entries left (closed by its button, the backdrop, Escape
//   or Done; a reload with a sheet open; Forward onto an entry whose sheet has
//   gone): back down to the page's own, so no Back is ever spent on nothing.
// - Something open and entries to spare (back a level by the arrow): left
//   until everything closes, since any Back takes one step however many there
//   are.
//
// WHY IT CAN'T WEDGE. Where the page is comes from the mark on the entry it is
// on, not from counting presses, so a press that comes at the same time as a
// move of ours, or a reload, is only a different place to start agreeing from.
// Only one move is ever under way, and one that never lands (the browser let
// it go) is given up on after GIVE_UP_MS and looked at again.
//
// THE ADDRESS is written here too (setAddress), since replacing it by hand
// could write it on an entry about to be left, not on the page's own.
//
// CLOSING, THEN GOING TO ANOTHER PAGE in the same moment: our move down can
// cancel a navigation a script starts as it does, so go once the move has
// landed. A link someone presses afterwards is fine.
//
// NEXT copies what its router keeps into each entry added this way (docs:
// Linking and Navigating, Native History API), so it takes a Back between them
// for the same page and asks the server for nothing. After a router.refresh
// (a theme chosen in Settings) only the entry the page is on has what the
// router keeps now. The others would send it to the server, and two Backs in a
// row then make it load the whole page again, with whatever was typed lost. So
// an entry landed on takes what the one just left had. That has to come before
// the router's own popstate, so the root layout makes the stack
// (components/back-step.ts BackSteps): what a layout's children do in effects
// comes before what the router around them does.

/** One thing open over the page. */
export type BackLayer = {
  /** Its one step back, as its back arrow or else its close button does it,
   *  and with what that refuses (a save under way). */
  back: () => void;
  /** How many steps back it knows of, 1 at least. */
  steps: number;
  /** Behind any sheet, whenever it opened (Settings). */
  under?: boolean;
};

export type BackStack = {
  /** The page is drawn, with whatever it opened on: until then the entries
   *  are left be, since a reload in Settings is still to open it. */
  begin: () => void;
  /** Opens a layer; returns what closes it. */
  add: (layer: BackLayer) => () => void;
  /** Look again: a layer's steps changed. */
  changed: () => void;
  /** The page's address from now on (a path and a query), replaced. */
  setAddress: (href: string) => void;
  /** Whether the browser has just drawn a Back itself (iOS's edge swipe
   *  slides the page away), so nothing should slide a second time. */
  drawn: () => boolean;
};

/** The entry's place, in its history state. */
export const BACK_MARK = 'nyaBack';
/** How long after a page has loaded it counts as drawn, if nothing on it says. */
const DRAWN_BY_MS = 1000;
/** How long a move of ours may take to land. */
export const GIVE_UP_MS = 1000;
/** Where Next's router keeps its tree, in an entry's state. */
const ROUTER_TREE = '__PRIVATE_NEXTJS_INTERNALS_TREE';
/** How many moves in a row may fail to land before the entries are left be. */
const TRIES = 5;
/** How long after a Back the entry it left is gone back to, not replaced by a
 *  new one, for what opens as another thing closes. */
const RETURN_MS = 1000;
/** How long after a Back the browser drew itself a sheet closes at once. */
const DRAWN_MS = 100;
/** When the browser may look after the scroll position again, once a move has
 *  landed (it puts the old one back just after). */
const SCROLL_MS = 300;

type Win = Pick<Window, 'history' | 'location' | 'document' | 'addEventListener'>;

export function createBackStack(win: Win): BackStack {
  const { history } = win;
  // The open layers, the front one last.
  const layers: BackLayer[] = [];
  const marked = (): number | null => {
    const n = (history.state as Record<string, unknown> | null)?.[BACK_MARK];
    return typeof n === 'number' ? n : null;
  };
  // Where the page is: its own entry (0), or how many above it.
  let at = marked() ?? 0;
  let address: string | null = null;
  let queued = false;
  let ready = false;
  let waiting = false;
  // The move under way, and how many before it never landed.
  let going: { to: number; timer: ReturnType<typeof setTimeout> } | null = null;
  let failed = 0;
  let lastBack = -Infinity;
  let lastDrawn = -Infinity;

  const here = () => `${win.location.pathname}${win.location.search}${win.location.hash}`;
  const state = () => ({ [BACK_MARK]: at });
  /** The address still to be written, if it is this page's. */
  const unwritten = () => (address !== null && address !== here() && address.split(/[?#]/)[0] === win.location.pathname ? address : null);
  /** Whether a window in a frame has focus (Plaid Link). */
  const framed = () => win.document.activeElement?.tagName === 'IFRAME';

  /** The page's own entry is marked too (0) before one goes above it, so
   *  a landing on it is never taken for a move to another page. */
  const markOwn = () => {
    if (at === 0 && marked() !== 0) history.replaceState(state(), '');
  };

  const go = (by: number) => {
    markOwn();
    going = {
      to: at + by,
      timer: setTimeout(() => {
        going = null;
        failed += 1;
        at = marked() ?? 0;
        settle();
      }, GIVE_UP_MS),
    };
    history.go(by);
  };

  /** Makes the entries agree with what is open, then the address. */
  const settle = () => {
    queued = false;
    if (going || !ready) return;
    const mark = marked();
    // An entry someone else added: the router moved to another page.
    if (mark === null) at = 0;
    // Just landed on another of ours, and the router drew the page again
    // before we were told: popstate, on its way, sees to it.
    else if (mark !== at) return;
    const need = layers.reduce((n, l) => n + l.steps, 0);
    if (need === 0 && at > 0 && failed < TRIES) {
      // Not from under Plaid Link: its frame's own entries may be on top.
      if (!framed()) return go(-at);
      if (!waiting) {
        waiting = true;
        setTimeout(() => {
          waiting = false;
          queue();
        }, GIVE_UP_MS);
      }
    }
    if (need > at) {
      if (Date.now() - lastBack < RETURN_MS && failed === 0) {
        lastBack = -Infinity;
        return go(1);
      }
      if (at === 0) history.scrollRestoration = 'manual';
      markOwn();
      // The page's own entry keeps the address it had; those above take the
      // one it has now.
      while (at < need) {
        at += 1;
        history.pushState(state(), '', unwritten() ?? undefined);
      }
    }
    const href = unwritten();
    if (href !== null) history.replaceState(state(), '', href);
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    // After every part of this commit has said what it opened and closed, so
    // a sheet that opens as another closes changes nothing here.
    queueMicrotask(() => queued && settle());
  };

  // What the router keeps for the page the browser is on, if the entry is one
  // of ours.
  let tree: { path: string; now: unknown } | null = null;
  const note = () => {
    const now = (history.state as Record<string, unknown> | null)?.[ROUTER_TREE];
    tree = marked() === null || now === undefined ? null : { path: win.location.pathname, now };
  };
  note();
  // An entry keeps its place whoever replaces it: the router writes its own
  // state over it, now and again (router.refresh, a page drawn again), and
  // a place lost would make the next Back do nothing. Next wraps both the same
  // way to keep what it needs. Not one made another page's: signed out from
  // another tab, a refresh turns the entry into the sign-in page's, and with
  // its place kept, the sheet's closing would step back off that address.
  const replaceState = history.replaceState.bind(history);
  const pushState = history.pushState.bind(history);
  history.replaceState = (data, unused, url) => {
    const mark = url && new URL(url, win.location.href).pathname !== win.location.pathname ? null : marked();
    replaceState(mark === null ? data : { [BACK_MARK]: mark, ...data }, unused, url);
    note();
  };
  history.pushState = (data, unused, url) => {
    pushState(data, unused, url);
    note();
  };
  win.addEventListener('popstate', (e) => {
    const state = e.state as Record<string, unknown> | null;
    if (tree && state && marked() !== null && ROUTER_TREE in state && tree.path === win.location.pathname) state[ROUTER_TREE] = tree.now;
    else note();
    const from = at;
    at = marked() ?? 0;
    failed = 0;
    if (at === 0) {
      setTimeout(() => {
        if (at === 0 && !going) history.scrollRestoration = 'auto';
      }, SCROLL_MS);
    }
    if (going) {
      // Ours, or a press that came with it: which one can't be told, so it
      // closes nothing.
      clearTimeout(going.timer);
      going = null;
    } else if (at < from && layers.length > 0) {
      lastBack = Date.now();
      if ((e as { hasUAVisualTransition?: boolean }).hasUAVisualTransition) lastDrawn = Date.now();
      layers[layers.length - 1].back();
    }
    queue();
  });
  // A reload with a sheet open starts on an entry whose sheet is gone: left
  // once the page is drawn, unless something is open by then (Settings, which
  // the address keeps). Not in the commit that says so: the router keeps its
  // own state on an entry only once its effects have run, after the page's.
  const begin = (ms = 0) => {
    if (!ready)
      setTimeout(() => {
        ready = true;
        settle();
      }, ms);
  };
  if (win.document.readyState === 'complete') begin(DRAWN_BY_MS);
  else win.addEventListener('load', () => begin(DRAWN_BY_MS));

  return {
    begin: () => begin(),
    add(layer) {
      if (layer.under) layers.unshift(layer);
      else layers.push(layer);
      queue();
      return () => {
        const i = layers.indexOf(layer);
        if (i >= 0) layers.splice(i, 1);
        queue();
      };
    },
    changed: queue,
    setAddress(href) {
      address = href;
      settle();
    },
    drawn: () => Date.now() - lastDrawn < DRAWN_MS,
  };
}

const stacks = new WeakMap<object, BackStack>();

/** Replaces the page's address (a path and a query), adding no entry. */
export function replaceAddress(href: string): void {
  const stack = backStack();
  if (stack) stack.setAddress(href);
  else window.history.replaceState(null, '', href);
}

/** The page's one stack; null where there is no browser history (a server
 *  render, a test's small document). */
export function backStack(): BackStack | null {
  if (typeof window === 'undefined' || typeof window.history?.pushState !== 'function') return null;
  let stack = stacks.get(window.history);
  if (!stack) stacks.set(window.history, (stack = createBackStack(window)));
  return stack;
}
