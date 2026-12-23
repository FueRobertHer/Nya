import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { installDom, trackRoots } from './mini-dom';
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
mock.module('next/font/google', () => ({ Red_Hat_Text: () => ({ variable: 'text' }), Red_Hat_Display: () => ({ variable: 'display' }) }));
await mockForFile('@clerk/nextjs', () => ({ ClerkProvider: ({ children }: { children: ReactNode }) => <div data-clerk="">{children}</div> }));
await mockForFile('@/components/ServiceWorkerRegistration', () => ({ ServiceWorkerRegistration: () => <i data-worker="" /> }));

const { default: RootLayout, generateMetadata, generateViewport } = await import('@/app/layout');
const { default: HomePage, metadata } = await import('@/app/welcome/page');
const { ForgetApp, forgetApp } = await import('@/app/welcome/ForgetApp');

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
    const signIn = async () => /<a class="btn" href="([^"]+)">Sign in<\/a>/.exec(renderToStaticMarkup(await HomePage()))?.[1];
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
    expect(await signIn()).toBe('https://app.nya.example/sign-in');
    asked = { 'x-nya-home': 'app', host: 'app.nya.example' };
    expect(await signIn()).toBe('/sign-in');
    delete process.env.SITE_URL;
    expect(await signIn()).toBe('/sign-in');
  });

  test('asks search engines to leave it out, for now', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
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
      const main = (await HomePage()) as { props: { children: { type?: unknown }[] } };
      return main.props.children.some((c) => c && c.type === ForgetApp);
    };
    asked = { 'x-nya-home': 'site', host: 'nya.example' };
    expect(await forgets()).toBe(true);
    asked = { 'x-nya-home': 'app', host: 'app.nya.example' };
    expect(await forgets()).toBe(false);
  });
});
