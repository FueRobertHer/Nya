import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FakeElement, FakeEvent, click, installDom, trackRoots, type, type FakeNode } from './mini-dom';
import { ROOT, contrast, read } from './design-guard-metrics';
import { mockForFile } from './scoped-mock';

// The home page (app/welcome) and the root layout around it (app/layout.tsx),
// drawn as the server draws them. proxy.ts marks a request for the page in
// x-nya-home (test/clerk-proxy.test.ts holds who that is): the page answers no
// other, and the layout leaves out Clerk, the service worker and what would
// install it as the app.

const dom = installDom();
afterAll(() => dom.uninstall());
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { act } = await import('react');
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let asked: Record<string, string> = {};
let theme: string | undefined;
const realHeaders = await import('next/headers');
await mockForFile('next/headers', () => ({
  ...realHeaders,
  headers: async () => new Headers(asked),
  cookies: async () => ({ get: (name: string) => (name === 'nya-theme' && theme ? { value: theme } : undefined) }),
}));
const realServer = await import('next/server');
await mockForFile('next/server', () => ({ ...realServer, connection: async () => {} }));
// Next's compiler makes the fonts: outside it the module is empty, so there is
// nothing to put back, and no other file loads it.
mock.module('next/font/google', () => ({ Red_Hat_Text: () => ({ variable: 'text' }), Red_Hat_Display: () => ({ variable: 'display' }), Besley: () => ({ variable: 'besley' }) }));
await mockForFile('@clerk/nextjs', () => ({ ClerkProvider: ({ children }: { children: ReactNode }) => <div data-clerk="">{children}</div> }));
await mockForFile('@/components/ServiceWorkerRegistration', () => ({ ServiceWorkerRegistration: () => <i data-worker="" /> }));

const { default: RootLayout, generateMetadata, generateViewport } = await import('@/app/layout');
const { default: HomePage, metadata } = await import('@/app/welcome/page');
const { ForgetApp, forgetApp } = await import('@/app/welcome/ForgetApp');
const { ALEX, AS_IS, CHANGES, FIGURES, STOPS_AT } = await import('@/app/welcome/alex');
const { Lasted } = await import('@/app/welcome/Lasted');
const { Paths } = await import('@/app/welcome/Paths');
const { Plan } = await import('@/app/welcome/Plan');
const { Scrub } = await import('@/app/welcome/Scrub');
const { Share } = await import('@/app/welcome/Share');
const { STARTS } = await import('@/app/welcome/starts');
const { Yours } = await import('@/app/welcome/Yours');

const saved = { SITE_URL: process.env.SITE_URL, APP_URL: process.env.APP_URL };
beforeEach(() => {
  asked = {};
  theme = undefined;
  process.env.SITE_URL = 'https://nya.example';
  process.env.APP_URL = 'https://app.nya.example';
});
afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const html = async () => renderToStaticMarkup(await HomePage());
/** What a page says, its tags gone. */
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&').replace(/[ \u00a0\n]+/g, ' ');
/** Its links, by what each says. */
const links = (markup: string) => [...markup.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map((m): [string, string] => [words(m[2]).trim(), m[1]]);

describe('the page', () => {
  test('answers only a request marked as its own: any other is a 404', async () => {
    for (const mark of [undefined, '', 'yes']) {
      asked = mark === undefined ? {} : { 'x-nya-home': mark };
      let digest = '';
      await HomePage().catch((err: { digest?: string }) => (digest = err.digest ?? ''));
      expect([mark, digest]).toEqual([mark, 'NEXT_HTTP_ERROR_FALLBACK;404']);
    }
  });

  test('its way in is the app’s own sign-in, from either address', async () => {
    // "Sign in" once, and "Try it free" in the bar, the first screen, the
    // price and the close.
    const ways = async () => links(await html()).filter(([label]) => /^(?:Sign in|Try it free)$/.test(label)).map(([, href]) => href);
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
    expect(await ways()).toEqual(Array(5).fill('https://app.nya.example/sign-in'));
    asked = { 'x-nya-home': 'app', host: 'app.nya.example' };
    expect(await ways()).toEqual(Array(5).fill('/sign-in'));
    delete process.env.SITE_URL;
    expect(await ways()).toEqual(Array(5).fill('/sign-in'));
  });

  test('asks search engines to leave it out, for now', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

// docs/home-page.md: what the page says, and what it never does.
describe('what the page says', () => {
  let page = '';
  let said = '';
  beforeEach(async () => {
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
    page = await html();
    said = [words(page), ...[...page.matchAll(/(?:alt|aria-label|aria-valuetext)="([^"]*)"/g)].map((m) => m[1]), String(metadata.title), metadata.description].join(' ');
  });

  test('without a dash, an exclamation mark or a claim it doesn’t make', () => {
    expect(said).toContain('How much is enough?');
    expect(said.match(/[\u2013\u2014!()]/g)).toBeNull();
    expect(said.match(/retire early|bank-level|military|invitation only|can(?:'|’)t (?:read|see) your data|audited|(?:zero|no)\s+tracking/gi)).toBeNull();
  });

  test('“financial independence” once, where it says what enough means', () => {
    expect(said.match(/financial independence/gi)).toHaveLength(1);
    expect(page).toContain('The amount invested that could cover what you spend from then on. Some people call that financial independence.');
  });

  test('one title, and headings short enough to take in at a glance', () => {
    expect([...page.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map((m) => m[1])).toEqual(['How much is enough?']);
    const headings = [...page.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => words(m[1]));
    expect(headings.length).toBeGreaterThan(8);
    expect(headings.filter((h) => h.split(' ').length > 8)).toEqual([]);
  });

  test('the logo is the app’s, and says its name once', () => {
    expect(page.match(/<svg class="brand-logo"/g)).toHaveLength(1);
    expect(page).toMatch(/ href="#top"><svg class="brand-logo".*?<\/svg><span class="visually-hidden">Nya<\/span><\/a>/);
  });

  test('Security and Privacy are linked once each, and every link goes somewhere', () => {
    const all = links(page);
    expect(all.filter(([, href]) => /\/(?:security|privacy)$/.test(href))).toEqual([
      ['Security', 'https://app.nya.example/security'],
      ['Privacy', 'https://app.nya.example/privacy'],
    ]);
    for (const [label, href] of all) {
      if (href.startsWith('#')) expect([label, page.includes(`id="${href.slice(1)}"`)]).toEqual([label, true]);
      else expect([label, new URL(href).host]).toEqual([label, label === 'Try the demo' ? 'demo.nya.observer' : 'app.nya.example']);
    }
  });

  test('every screen says what it shows, no screen is shown twice, and none asks another site for anything', () => {
    const images = [...page.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
    const src = images.map((i) => /src="([^"]+)"/.exec(i)?.[1] ?? '');
    expect(new Set(src).size).toBe(6);
    expect(images).toHaveLength(6);
    for (const image of images) expect(image).toMatch(/alt="[^"]{40,}"/);
    expect(src.filter((s) => /^https?:/.test(s))).toEqual([]);
  });

  test('Alex’s figures are the same in the drawings and on the screens', () => {
    const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
    const working = /alt="(How Nya worked out[^"]*)"/.exec(page)![1];
    for (const n of [AS_IS.enough, ALEX.spending, ALEX.invested, ALEX.saving]) expect(working).toContain(usd(n));
    expect(said).toContain('$1.20 million covers the $3,500 a month Alex spends, taxes aside, from around age 41');
  });
});

describe('the drawings, at rest', () => {
  beforeEach(() => {
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
  });

  test('say what they show in words', async () => {
    const said = words(await html());
    expect(said).toContain('$1.37 million covers $4,000 a month, drawing 3.5% a year. You’re 11% there, and about 22 years away.');
    expect(said).toContain('$1.10 million, around age 40 A year sooner than Alex’s plan now.');
    expect(said).toContain('1,157 of 1,182 starts lasted to 95. The worst began in September 1929. It ran out at 68.');
    expect(await html()).toContain('aria-label="$150,000 today, 11% of enough, filled in about 22 years"');
  });

  // The browser turns them on. Until then, or with no script at all, a visitor
  // can't leave one saying something the drawing beside it doesn't.
  test('their controls come off, and set to what is drawn', async () => {
    const page = await html();
    const inputs = [...page.matchAll(/<input [^>]*>/g)].map((m) => m[0]);
    expect(inputs).toHaveLength(3 + 4 + 4 + 12);
    expect(inputs.filter((i) => i.includes('type="range"')).map((i) => [/value="(\d+)"/.exec(i)?.[1], i.includes('disabled')])).toEqual([['4000', true], ['150000', true], ['2000', true]]);
    // The rest are off through the group each is in.
    expect(page.replace(/<fieldset[^>]* disabled=""[^>]*>.*?<\/fieldset>/gs, '').match(/type="(?:checkbox|radio)"/g)).toBeNull();
    expect(inputs.filter((i) => i.includes('type="checkbox"')).map((i) => i.includes('checked=""'))).toEqual([true, false, false, false]);
    expect(inputs.filter((i) => i.includes('name="stop"') && i.includes('checked=""')).map((i) => /value="(\d+)"/.exec(i)?.[1])).toEqual(['41']);
    expect(inputs.filter((i) => i.includes('type="radio"') && !i.includes('name="stop"') && i.includes('checked=""')).map((i) => /value="(\w+)"/.exec(i)?.[1])).toEqual(['transactions', 'balance', 'none', 'none']);
  });

  // A style sheet's names have no types here (globals.d.ts), so a misspelt one
  // would only show as a part drawn wrong.
  test('the first screen: solid for the past, dots ahead, and gold at full strength all along the path', async () => {
    const page = await html();
    const css = read('app/welcome/home.module.css');
    expect(page).toMatch(/<path class="[^"]*track[^"]*" d="[^"]*"\/?><\/path><path class="[^"]*track[^"]* [^"]*ahead/);
    expect(/\.ahead \{([^}]*)\}/.exec(css)![1]).toContain('stroke-dasharray: 0.1 11');
    const [, x1, y1, x2, y2] = /<linearGradient id="hero-fade" gradientUnits="userSpaceOnUse" x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/.exec(page)!.map(Number);
    expect(page).toContain('fill="url(#hero-fade)"');
    // How far into the fade a point is: 0 or less is full strength.
    const into = (x: number, y: number) => ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / Math.hypot(x2 - x1, y2 - y1);
    const ahead = /class="[^"]*ahead[^"]*" d="([^"]*)"/.exec(page)![1];
    const points = [...ahead.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]).filter(([x]) => x <= 1000);
    expect(points.length).toBeGreaterThan(5);
    for (const [x, y] of points) expect(into(x, y)).toBeLessThanOrEqual(0.2);
    // And under it, a fade: weaker with each stop, and gone by its end,
    // further from the line.
    const stops = [...page.matchAll(/<stop class="[^"]*glow[^"]*" offset="([\d.]+)" stop-opacity="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(stops[0]).toEqual([0, 1]);
    expect(stops.at(-1)).toEqual([1, 0]);
    for (let i = 1; i < stops.length; i++) {
      expect(stops[i][0]).toBeGreaterThan(stops[i - 1][0]);
      expect(stops[i][1]).toBeLessThan(stops[i - 1][1]);
    }
    expect(x2).toBeGreaterThan(x1);
    expect(y2).toBeGreaterThan(y1);
  });

  test('every class it names is in its style sheet, and none is left over', () => {
    const files = readdirSync(join(ROOT, 'app/welcome')).filter((f) => f.endsWith('.tsx'));
    const used = new Set(files.flatMap((f) => [...read(`app/welcome/${f}`).matchAll(/\bs\.(\w+)/g)].map((m) => m[1])));
    const css = read('app/welcome/home.module.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const named = new Set([...css.matchAll(/([^{}]+)\{/g)].filter((m) => !m[1].trim().startsWith('@')).flatMap((m) => [...m[1].matchAll(/\.([a-zA-Z]\w*)/g)].map((c) => c[1])));
    expect([...used].filter((c) => !named.has(c))).toEqual([]);
    expect([...named].filter((c) => !used.has(c))).toEqual([]);
  });

  test('its words read on every ground they are set on', () => {
    const css = read('app/welcome/home.module.css');
    const colors = (block: string) => new Map([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
    const page = colors(/\n\.home \{[^}]*\}/.exec(css)![0]);
    const opening = new Map([...page, ...colors(/\n  \.open \{[^}]*\}/.exec(css)![0])]);
    // The lightest of the opening's glow, the hardest ground for its pale words.
    opening.set('glow', /\.hero \{\s*background: radial-gradient\([^#]*(#[0-9a-f]{6})/.exec(css)![1]);
    const short = (on: Map<string, string>, pairs: string[][], least = 4.5) => pairs.filter(([a, b]) => contrast(on.get(a)!, on.get(b)!) < least);
    const acts = [['on-act', 'act'], ['on-act', 'act-over']];
    expect(short(page, [['ink', 'paper'], ['soft', 'paper'], ['ink', 'card'], ['soft', 'card'], ['on-gold', 'gold'], ['on-ink', 'ink'], ['on-ink', 'ink-over'], ...acts])).toEqual([]);
    expect(short(opening, [['ink', 'paper'], ['soft', 'paper'], ['ink', 'glow'], ['soft', 'glow'], ['on-ink', 'ink'], ...acts])).toEqual([]);
    // What marks a control, and the logo. The opening's button is under 3:1 on
    // the glow: its label, checked above, is what marks it.
    expect(short(page, [['act', 'paper'], ['act', 'card'], ['ink', 'gold']], 3)).toEqual([]);
    expect(short(opening, [['gold', 'glow'], ['gold', 'paper']], 3)).toEqual([]);
  });
});

describe('the drawings, as a visitor changes them', () => {
  const NAMES = ['matchMedia', 'IntersectionObserver'] as const;
  const g = globalThis as Record<string, unknown>;
  const win = () => window as unknown as Record<string, unknown>;
  let still = true;
  let nears: { near: () => void; gone: boolean }[] = [];
  beforeEach(() => {
    still = true;
    nears = [];
    win().matchMedia = () => ({ matches: still });
    g.IntersectionObserver = class {
      gone = false;
      constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
        nears.push(this as never);
        Object.assign(this, { near: () => seen([{ isIntersecting: true }]) });
      }
      observe() {}
      disconnect() {
        this.gone = true;
      }
    };
  });
  afterEach(() => {
    for (const name of NAMES) {
      delete win()[name];
      delete g[name];
    }
  });

  const spaced = (n: FakeNode): string => (n instanceof FakeElement ? ` ${n.childNodes.map(spaced).join('')} ` : n.textContent);
  async function draw(part: ReactNode) {
    const box = document.createElement('div') as unknown as FakeElement;
    document.body.appendChild(box as unknown as HTMLElement);
    const root = createRoot(box as unknown as HTMLElement);
    await act(async () => root.render(part));
    const all = (tag: string, within = box) => within.querySelectorAll('').filter((e) => e.tagName.toLowerCase() === tag);
    return {
      all,
      /** Its text, a space after each element's. */
      said: () => spaced(box).replace(/[ \u00a0]+/g, ' ').trim(),
      one: (tag: string, name: string, value: string) => all(tag).find((e) => e.getAttribute(name) === value)!,
      act: (does: () => void) => act(async () => does()),
    };
  }
  const pointer = (el: FakeElement, kind: string, at: { clientX: number; clientY: number }) => el.dispatchEvent(Object.assign(new FakeEvent(kind), at));

  test('the sliders: what is enough, how far, and the band', async () => {
    const page = await draw(<Yours />);
    const set = (id: string, value: number) => page.act(() => type(page.one('input', 'id', id), String(value)));
    const band = () => page.all('div').find((e) => e.getAttribute('role') === 'img')!.getAttribute('aria-label');
    expect(page.all('input').map((i) => i.disabled)).toEqual([false, false, false]);
    expect(page.said()).toContain('$1.37 million covers $4,000 a month, drawing 3.5% a year. You’re 11% there, and about 22 years away.');
    await set('spend', 2_500);
    expect(page.said()).toContain('$857,000 covers $2,500 a month, drawing 3.5% a year. You’re 18% there, and about 15 years away.');
    expect(page.one('input', 'id', 'spend').getAttribute('aria-valuetext')).toBe('$2,500 a month');
    await set('have', 0);
    expect(page.said()).toContain('You’re starting from zero, and about 21 years away.');
    await set('save', 0);
    expect(page.said()).toContain('You’re starting from zero, and more than 60 years away.');
    expect(band()).toBe('$0 today, 0% of enough');
    await set('have', 855_000);
    expect(page.said()).toContain('You’re 99% there, and about a year away.');
    expect(band()).toBe('$855,000 today, 99% of enough, filled in about 1 year');
    await set('have', 2_000_000);
    expect(page.said()).toContain('You’re already there.');
    expect(band()).toBe('$2,000,000 today, 100% of enough');
  });

  test('the boxes: every set of changes says the amount, the age and how that compares', async () => {
    const page = await draw(<Plan />);
    const seen: string[] = [];
    // Each box in turn, so every set comes up once.
    let made = 1;
    for (let i = 0; i < 1 << CHANGES.length; i++) {
      const life = FIGURES.lives[made];
      expect(page.said()).toContain(`$${(life.enough / 1e6).toFixed(2)} million, around age ${Math.round(life.age)}`);
      expect(page.all('input').map((b) => b.checked)).toEqual(CHANGES.map((_, bit) => ((made >> bit) & 1) === 1));
      seen.push(/That’s enough[^.]*\.|(?:About the same|A year|[A-Z][a-z]+ years)[^.]*(?:plan now|after stopping)\./.exec(page.said())?.[0] ?? `nothing for ${made}`);
      // What is enough leaves out a child's years after Alex stops, and says so.
      expect([made, page.said().includes('leaving out child costs after stopping')]).toEqual([made, made >= 8]);
      // As things are, there is nothing to compare the path with.
      expect([made, page.all('i')]).toEqual([made, expect.objectContaining({ length: made ? 2 : 1 })]);
      const next = (i + 1) ^ ((i + 1) >> 1) ^ 1;
      const box = Math.log2(made ^ next);
      made = next;
      if (Number.isInteger(box) && box < CHANGES.length) await page.act(() => click(page.all('input')[box]));
    }
    expect(seen).toContain('That’s enough for Alex as things are.');
    expect(seen.filter((x) => x.startsWith('That’s'))).toHaveLength(1);
    expect([...new Set(seen)].sort()).toEqual([
      'A year later than Alex’s plan now.',
      'A year later, leaving out child costs after stopping.',
      'A year sooner than Alex’s plan now.',
      'About the same age as Alex’s plan now.',
      'About the same age, leaving out child costs after stopping.',
      'Five years later, leaving out child costs after stopping.',
      'Four years later than Alex’s plan now.',
      'Four years later, leaving out child costs after stopping.',
      'That’s enough for Alex as things are.',
      'Two years later than Alex’s plan now.',
      'Two years later, leaving out child costs after stopping.',
    ]);
  });

  test('a path moves to the new one, or is there at once for someone who asked for less motion', async () => {
    const path = (page: { all: (tag: string) => FakeElement[] }) => page.all('path')[0].getAttribute('d')!;
    const quiet = await draw(<Plan />);
    await quiet.act(() => click(quiet.all('input')[1]));
    const there = path(quiet);
    still = false;
    const page = await draw(<Plan />);
    const before = path(page);
    await page.act(() => click(page.all('input')[1]));
    expect([before === there, path(page) === there]).toEqual([false, false]);
    for (let i = 0; i < 100 && path(page) !== there; i++) await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(path(page) === there).toBe(true);
  });

  test('the ages: off until their lines are here, and then each says what came of it', async () => {
    const page = await draw(
      <Lasted>
        <Paths age={STOPS_AT} starts={STARTS[STOPS_AT]} />
      </Lasted>
    );
    const off = () => page.all('fieldset')[0].hasAttribute('disabled');
    expect([off(), page.all('path').length]).toEqual([true, STARTS[STOPS_AT].length]);
    await act(async () => {
      nears[0].near();
      await import('@/app/welcome/starts');
    });
    expect([off(), nears[0].gone, page.all('path').length]).toEqual([false, true, STARTS[STOPS_AT].length]);
    const said: Record<number, string> = {
      40: '1,082 of 1,170 starts lasted to 95. The worst began in September 1929. It ran out at 61.',
      42: '1,193 of 1,194 starts lasted to 95. Only September 1929 ran out, at 90.',
      43: 'All 1,206 starts lasted to 95. Even the one that began in September 1929.',
      41: '1,157 of 1,182 starts lasted to 95. The worst began in September 1929. It ran out at 68.',
    };
    for (const age of [40, 42, 43, 41]) {
      await page.act(() => click(page.all('input').find((r) => r.value === String(age))!));
      expect(page.said()).toContain(said[age]);
      expect(page.said()).toContain(`Age ${age}`);
      expect(page.all('path')).toHaveLength(STARTS[age].length);
      expect(page.all('i')).toHaveLength(age === 43 ? 0 : 1);
    }
  });

  test('pointing at a line says when it began and what came of it', async () => {
    const page = await draw(
      <Lasted>
        <Paths age={STOPS_AT} starts={STARTS[STOPS_AT]} />
      </Lasted>
    );
    const plot = () => page.all('svg')[0].parentNode as FakeElement;
    const paths = plot().parentNode as FakeElement;
    // A pixel for each thousand up, and ten for each year.
    const at = (year: number, balance: number) => ({ clientX: year * 10, clientY: 5_200 - balance });
    const box = () => ({ left: 0, top: 0, right: 540, bottom: 5_200, width: 540, height: 5_200, x: 0, y: 0 });
    plot().getBoundingClientRect = box as never;
    // Not before the lines are here to look through.
    await page.act(() => pointer(paths, 'pointermove', at(26, 100)));
    expect(page.all('path')).toHaveLength(STARTS[STOPS_AT].length);
    await act(async () => {
      nears[0].near();
      await import('@/app/welcome/starts');
    });
    plot().getBoundingClientRect = box as never;
    const worst = STARTS[STOPS_AT].find((x) => x.year === 1929)!;
    await page.act(() => pointer(paths, 'pointermove', at(27, worst.balances[27])));
    expect(page.said()).toContain('September 1929 ran out at 68');
    expect(page.all('path')).toHaveLength(STARTS[STOPS_AT].length + 1);
    const best = STARTS[STOPS_AT].find((x) => x.out === null && x.balances[1] > 1_400)!;
    await page.act(() => pointer(paths, 'pointermove', at(1, best.balances[1])));
    expect(page.said()).toContain('lasted to 95');
    // Under every line there is nothing to say, and nothing on the way out.
    for (const [kind, where] of [['pointermove', at(1, 0)], ['pointerout', at(1, best.balances[1])], ['pointercancel', at(1, best.balances[1])]] as const) {
      await page.act(() => pointer(paths, 'pointermove', at(1, best.balances[1])));
      expect([kind, page.all('path').length]).toEqual([kind, STARTS[STOPS_AT].length + 1]);
      await page.act(() => pointer(paths, kind, where));
      expect([kind, page.all('path').length]).toEqual([kind, STARTS[STOPS_AT].length]);
    }
  });

  test('a level says what is seen at it, one account at a time', async () => {
    const page = await draw(<Share />);
    const rows = () => page.all('fieldset').map((r) => page.all('p', r)[0].textContent);
    expect(rows()).toEqual(['$5,002.31And 30 days of transactions', '$25,875.07The balance alone', 'NothingNot even that it exists', 'NothingNot even that it exists']);
    const levels = (row: number) => page.all('input', page.all('fieldset')[row]);
    await page.act(() => click(levels(3)[1]));
    await page.act(() => click(levels(0)[0]));
    expect(rows()).toEqual(['NothingNot even that it exists', '$25,875.07The balance alone', 'NothingNot even that it exists', '−$13,560.00The balance alone']);
    expect(levels(3).map((r) => r.checked)).toEqual([false, true, false]);
  });

  test('Alex’s money at any age, by pointer and by key', async () => {
    const page = await draw(<Scrub to={45.4} top={1_700_000} />);
    const slider = page.one('div', 'role', 'slider');
    const says = () => slider.getAttribute('aria-valuetext');
    const press = (key: string) => page.act(() => slider.dispatchEvent(Object.assign(new FakeEvent('keydown'), { key })));
    expect([says(), page.all('p').length]).toEqual(['$212,450, at 31', 0]);
    await press('ArrowRight');
    expect([says(), page.said()]).toEqual(['$292,650, projected at 32', '$292,650 projected at 32']);
    await press('End');
    expect(says()).toMatch(/projected at 45$/);
    await press('ArrowRight');
    expect(slider.getAttribute('aria-valuenow')).toBe('45');
    await press('Home');
    expect(says()).toBe('$0, at 23');
    await press('ArrowLeft');
    expect(slider.getAttribute('aria-valuenow')).toBe('23');
    slider.getBoundingClientRect = (() => ({ left: 100, width: 1_120 })) as never;
    await page.act(() => pointer(slider, 'pointermove', { clientX: 100 + 400, clientY: 0 }));
    expect(says()).toBe('$212,450, at 31');
    // Part of the way through a year, a key goes to the ones beside it.
    for (const [key, to] of [['ArrowRight', '37'], ['ArrowLeft', '35']]) {
      await page.act(() => pointer(slider, 'pointermove', { clientX: 100 + 680, clientY: 0 }));
      expect(slider.getAttribute('aria-valuenow')).toBe('36');
      await press(key);
      expect([key, slider.getAttribute('aria-valuenow')]).toEqual([key, to]);
    }
    // What it says over the drawing goes when the pointer or the focus does.
    for (const [comes, goes] of [['pointermove', 'pointerout'], ['pointerdown', 'pointercancel'], ['focusin', 'focusout']]) {
      await page.act(() => pointer(slider, comes, { clientX: 100 + 400, clientY: 0 }));
      expect([comes, page.all('p').length]).toEqual([comes, 1]);
      await page.act(() => pointer(slider, goes, { clientX: 0, clientY: 0 }));
      expect([goes, page.all('p').length]).toEqual([goes, 0]);
    }
    // A narrow screen cuts the drawing off, and the ages with it.
    Object.assign(slider.parentNode!, { clientWidth: 1_087.4 });
    Object.assign(slider.parentNode!.parentNode!, { clientWidth: 1_000 });
    await press('End');
    expect([slider.getAttribute('aria-valuenow'), slider.getAttribute('aria-valuemax')]).toEqual(['43', '43']);
  });
});

describe('the layout', () => {
  const html = async () => renderToStaticMarkup(await RootLayout({ children: <p>page</p> }));

  test('around the home page: no Clerk, no service worker, always light', async () => {
    for (const place of ['site', 'app']) {
      asked = { 'x-nya-home': place };
      for (const kept of [undefined, 'dark']) {
        theme = kept;
        expect(await html()).toBe('<html lang="en" class="text display" data-theme="light"><head></head><body><p>page</p></body></html>');
        const viewport = await generateViewport();
        expect(viewport.colorScheme).toBe('light');
        // Its chrome is the navy of its top edge, whatever the theme.
        expect(viewport.themeColor).toBe('#1a2f63');
        expect(readFileSync(join(import.meta.dir, '..', 'app/welcome/home.module.css'), 'utf8')).toMatch(new RegExp(`\\.open \\{[^}]*--top: ${viewport.themeColor};`));
      }
      // Nothing to install.
      expect(Object.keys(await generateMetadata()).sort()).toEqual(['description', 'title']);
    }
  });

  test('around every other page: both, and the theme chosen on this device', async () => {
    expect(await html()).toBe('<div data-clerk=""><html lang="en" class="text display"><body><p>page</p><i data-worker=""></i></body></html></div>');
    theme = 'dark';
    expect(await html()).toContain('data-theme="dark"');
    expect((await generateViewport()).colorScheme).toBe('dark');
    expect(await generateMetadata()).toMatchObject({ title: 'Nya', manifest: '/manifest.json', appleWebApp: { capable: true, title: 'Nya' } });
  });
});

describe('what the app left at the site’s address', () => {
  const NAMES = ['navigator', 'caches', 'localStorage', 'sessionStorage', 'document'] as const;
  const real = NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const stand = (name: (typeof NAMES)[number], value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  let gone: string[] = [];
  beforeEach(() => {
    gone = [];
    stand('navigator', { serviceWorker: { getRegistrations: async () => ['a', 'b'].map((id) => ({ unregister: async () => gone.push(`worker ${id}`) })) } });
    stand('caches', { keys: async () => ['nya-v3', 'nya-v3-tidy'], delete: async (name: string) => gone.push(name) });
    stand('localStorage', { clear: () => gone.push('local') });
    stand('sessionStorage', { clear: () => gone.push('session') });
    stand('document', { set cookie(value: string) { gone.push(value); } });
  });
  afterEach(() => {
    for (const [name, was] of real) {
      if (was) Object.defineProperty(globalThis, name, was);
      else delete (globalThis as Record<string, unknown>)[name];
    }
  });
  const THEME = 'nya-theme=; Path=/; Max-Age=0; SameSite=Lax';

  test('goes: the service worker, what it kept, the device’s settings and its theme', async () => {
    await forgetApp();
    expect(gone).toEqual(['worker a', 'worker b', 'nya-v3', 'nya-v3-tidy', 'local', 'session', THEME]);
  });

  test('as soon as the page is up', async () => {
    for (const [name, was] of real) if (name === 'document' && was) Object.defineProperty(globalThis, name, was);
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<ForgetApp />));
    expect(gone).toEqual(['worker a', 'worker b', 'nya-v3', 'nya-v3-tidy', 'local', 'session']);
    act(() => root.unmount());
  });

  test('one the browser refuses leaves the rest to go', async () => {
    stand('navigator', {}); // no service workers: a page not served over https
    stand('localStorage', { clear: () => { throw new Error('SecurityError'); } });
    await forgetApp();
    expect(gone).toEqual(['nya-v3', 'nya-v3-tidy', 'session', THEME]);
  });

  test('only there: at the app’s address the page leaves them alone', async () => {
    const forgets = async () => {
      const page = (await HomePage()) as { props: { children: { type?: unknown }[] } };
      return page.props.children.some((c) => c && c.type === ForgetApp);
    };
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
    expect(await forgets()).toBe(true);
    asked = { 'x-nya-home': 'app', host: 'app.nya.example' };
    expect(await forgets()).toBe(false);
  });
});
