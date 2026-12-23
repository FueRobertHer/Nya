import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { installDom, trackRoots } from './mini-dom';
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
const { ALEX, AS_IS } = await import('@/app/welcome/alex');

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
    expect(said.match(/[\u2013\u2014!]/g)).toBeNull();
    expect(said.match(/retire early|bank-level|military|invitation only|can(?:'|’)t (?:read|see) your data|audited/gi)).toBeNull();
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
      else expect([label, new URL(href).host]).toEqual([label, label === 'See the demo' ? 'demo.nya.observer' : 'app.nya.example']);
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
    expect(said).toContain('$1.18 million covers the $3,430 a month Alex spends, taxes aside, from around age 41');
  });
});

describe('the drawings, at rest', () => {
  beforeEach(() => {
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
  });

  test('say what they show in words', async () => {
    const said = words(await html());
    expect(said).toContain('$1.37 million covers $4,000 a month, drawing 3.5% a year. You’re 11% there, and about 22 years away.');
    expect(said).toContain('$1.07 million, around age 40 A year sooner than Alex’s plan now.');
    expect(said).toContain('1,157 of 1,182 starts lasted to 95. The worst began in September 1929. It ran out at 68.');
    expect(await html()).toContain('aria-label="$150,000 today, 11% of enough, filled in about 22 years"');
  });

  // They come with what makes them move. Until then a visitor can't leave one
  // saying something the drawing beside it doesn't.
  test('their controls are off, and set to what is drawn', async () => {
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
    const color = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)![1];
    const pairs = [['ink', 'paper'], ['soft', 'paper'], ['ink', 'card'], ['soft', 'card'], ['on-gold', 'gold'], ['on-ink', 'ink'], ['on-ink', 'ink-over']];
    expect(pairs.filter(([a, b]) => contrast(color(a), color(b)) < 4.5)).toEqual([]);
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
        expect((viewport.themeColor as { color: string }[]).map((c) => c.color)).toEqual(['#f4f5f8', '#f4f5f8', '#f4f5f8']);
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
