// A browser's history for a test (lib/back-stack.ts): entries with a state and
// an address, moves that land later than they are asked for, as a browser's
// do, and popstate told to listeners in the order they were added. Nothing
// else of a page.

type Entry = { state: unknown; url: string };
type Listener = (e: { state: unknown; hasUAVisualTransition?: boolean }) => void;

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** How long a move takes to land, in ms. */
export const LANDS_MS = 5;

export class FakeHistory {
  /** What came before the page, then its own entry. */
  entries: Entry[];
  index = 1;
  scrollRestoration = 'auto';
  /** Every pushState, replaceState and go asked of it. */
  calls: string[] = [];
  /** Moves asked for while true never land. */
  stuck = false;
  popstate: Listener[] = [];
  load: (() => void)[] = [];
  document = { activeElement: null as { tagName: string } | null, readyState: 'loading' };

  constructor(url = '/', state: unknown = null) {
    this.entries = [
      { state: null, url: '/before' },
      { state, url },
    ];
  }
  get length() {
    return this.entries.length;
  }
  get state() {
    return this.entries[this.index].state;
  }
  get url() {
    return this.entries[this.index].url;
  }
  /** Whether a Back has left the page for the one before it. */
  get left() {
    return this.index === 0;
  }
  pushState(state: unknown, _unused: string, url?: string | URL | null) {
    this.calls.push('push');
    this.entries = [...this.entries.slice(0, this.index + 1), { state: clone(state), url: url ? String(url) : this.url }];
    this.index += 1;
  }
  replaceState(state: unknown, _unused: string, url?: string | URL | null) {
    this.calls.push('replace');
    this.entries[this.index] = { state: clone(state), url: url ? String(url) : this.url };
  }
  go(by: number) {
    this.calls.push(`go ${by}`);
    if (!this.stuck) setTimeout(() => this.land(this.index + by), LANDS_MS);
  }
  /** The system's Back or Forward, landing at once. */
  back(how: { hasUAVisualTransition?: boolean } = {}) {
    this.land(this.index - 1, how);
  }
  forward() {
    this.land(this.index + 1);
  }
  private land(to: number, how = {}) {
    if (to < 0 || to >= this.entries.length) return;
    this.index = to;
    // Another page: this one is told nothing.
    if (to === 0) return;
    for (const l of [...this.popstate]) l({ state: this.state, ...how });
  }

  /** The window a stack is made on. */
  window() {
    const h = this;
    const part = (get: (u: URL) => string) => ({ get: () => get(new URL(h.url, 'https://nya.test')), enumerable: true });
    return {
      history: this,
      document: this.document,
      location: Object.defineProperties({}, { pathname: part((u) => u.pathname), search: part((u) => u.search), hash: part((u) => u.hash), href: part((u) => u.href) }),
      addEventListener: (type: string, fn: never) => void (type === 'popstate' ? this.popstate.push(fn) : type === 'load' ? this.load.push(fn) : undefined),
    } as unknown as Window;
  }
}
