import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDom, trackRoots, click, FakeEvent, type FakeElement } from './mini-dom';
import { CLERK_APPEARANCE, STATUS_BAR_STYLE, colorScheme, themeChoice, themeColors } from '@/lib/theme';

// The theme (rollout phase 7): System, Dark or Light for this device, kept in
// a cookie the root layout reads (lib/theme.ts, app/layout.tsx), chosen on
// Settings > Preferences' Theme card (components/ThemeCard.tsx,
// components/theme.ts), used as a person would (react-dom/client over
// test/mini-dom.ts).

describe('what the layout sends for a choice (lib/theme.ts)', () => {
  test('a cookie holds light, dark or nothing; anything else is the system', () => {
    expect(themeChoice('light')).toBe('light');
    expect(themeChoice('dark')).toBe('dark');
    for (const v of [undefined, null, '', 'Light', 'system', 'blue']) expect(themeChoice(v)).toBeNull();
  });

  test("the chrome color: the top of each theme's page (dark's canvas, light's navy band) by the system's setting, then dark's where it states none; or the choice's for all", () => {
    expect(themeColors(null)).toEqual([
      { media: '(prefers-color-scheme: light)', color: '#1a2f63' },
      { media: '(prefers-color-scheme: dark)', color: '#0b1019' },
      { color: '#0b1019' },
    ]);
    expect(themeColors('light').map((t) => t.color)).toEqual(['#1a2f63', '#1a2f63', '#1a2f63']);
    expect(themeColors('dark').map((t) => t.color)).toEqual(['#0b1019', '#0b1019', '#0b1019']);
  });

  test("color-scheme follows a choice, or is both; iOS's status text is white in either, over light's navy band too", () => {
    expect(colorScheme(null)).toBe('dark light');
    expect(colorScheme('light')).toBe('light');
    expect(STATUS_BAR_STYLE).toBe('black-translucent');
    // The navy stays under it as the page scrolls.
    const css = readFileSync(join(import.meta.dir, '..', 'app', 'globals.css'), 'utf8');
    const strip = css.match(/\n\s*body::before \{([^}]*)\}/)![1];
    for (const d of ['position: fixed', 'height: env(safe-area-inset-top, 0px)', 'var(--band)']) expect(strip).toContain(d);
  });

  test("Clerk's colors are the tokens, so it follows whichever theme is on", () => {
    for (const [k, v] of Object.entries(CLERK_APPEARANCE.variables)) {
      if (k.startsWith('color')) expect(v).toMatch(/^var\(--[a-z0-9-]+\)$/);
    }
  });

  test("Clerk's primary button takes the primary's fill and its label; its links keep the accent, and what sits on the accent has its own label (ink in dark)", () => {
    expect(CLERK_APPEARANCE.variables.colorPrimary).toBe('var(--accent)');
    expect(CLERK_APPEARANCE.variables.colorPrimaryForeground).toBe('var(--on-accent)');
    expect(CLERK_APPEARANCE.elements.formButtonPrimary).toMatchObject({ backgroundColor: 'var(--accent-fill)', color: 'var(--on-accent-fill)' });
  });

  // Look and feel step 2c: Clerk's corners and its account menu as Nya's own.
  test("Clerk's corners are --r-sm, and its menu's rows, its own and Nya's, are .menu-item's", () => {
    const css = readFileSync(join(import.meta.dir, '..', 'app', 'globals.css'), 'utf8');
    expect(CLERK_APPEARANCE.variables.borderRadius).toBe(css.match(/--r-sm:\s*([^;]+);/)![1].trim());
    const menuItem = css.match(/^\.menu-item \{([^}]*)\}/m)![1];
    const prop = (name: string) => menuItem.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm'))![1].trim();
    for (const row of [CLERK_APPEARANCE.elements.userButtonPopoverActionButton, CLERK_APPEARANCE.elements.userButtonPopoverCustomItemButton]) {
      expect(row).toEqual({ minHeight: prop('min-height'), padding: prop('padding'), fontSize: prop('font-size') });
    }
  });
});

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { ThemeCard } = await import('@/components/ThemeCard');
const { THEME_CHOICES, themeLabel } = await import('@/components/theme');

// What the browser holds: the cookies written, and the metas the layout sent.
const written: string[] = [];
Object.defineProperty(dom.document, 'cookie', {
  configurable: true,
  get: () => '',
  set: (v: string) => written.push(v),
});
const meta = (attrs: Record<string, string>) => {
  const m = dom.document.createElement('meta');
  for (const [k, v] of Object.entries(attrs)) m.setAttribute(k, v);
  dom.document.head.appendChild(m);
  return m;
};
const lightColor = meta({ name: 'theme-color', media: '(prefers-color-scheme: light)', content: '#1a2f63' });
const darkColor = meta({ name: 'theme-color', media: '(prefers-color-scheme: dark)', content: '#0b1019' });
const anyColor = meta({ name: 'theme-color', content: '#0b1019' });
const scheme = meta({ name: 'color-scheme', content: 'dark light' });

// Each choice applied, the dashboard is told (it refreshes the page's server parts).
let changed = 0;

function mount() {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<ThemeCard onChanged={() => changed++} />));
  const radios = () => host.querySelectorAll('button') as FakeElement[];
  const checked = () => radios().find((b) => b.getAttribute('aria-checked') === 'true')?.textContent;
  return { host, radios, checked, unmount: () => act(() => root.unmount()) };
}

const key = (el: FakeElement, k: string) => {
  const e = new FakeEvent('keydown');
  e.key = k;
  act(() => {
    el.dispatchEvent(e);
  });
};

describe('the Theme card', () => {
  test('three choices in a named radio group, on System while no theme is chosen', () => {
    const v = mount();
    const group = v.host.querySelectorAll('div[role="radiogroup"]')[0];
    expect(group.getAttribute('aria-labelledby')).toBe('theme-title');
    expect(v.radios().map((b) => b.textContent)).toEqual(['System', 'Dark', 'Light']);
    expect(v.radios().map((b) => b.getAttribute('role'))).toEqual(['radio', 'radio', 'radio']);
    expect(v.checked()).toBe('System');
    // One stop for Tab, on the checked one.
    expect(v.radios().map((b) => b.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    expect(v.host.textContent).toContain('kept on this device');
    v.unmount();
  });

  test('a card’s heading, and a line under the choices that says what the one chosen does', () => {
    const v = mount();
    const heading = v.host.findAll((e) => e.getAttribute('id') === 'theme-title')[0];
    expect(heading.tagName).toBe('H2');
    const help = () => v.host.findAll((e) => e.getAttribute('id') === 'theme-help')[0].textContent;
    expect(help()).toBe('System follows this device’s light or dark setting. The choice is kept on this device.');
    act(() => click(v.radios()[1]));
    expect(help()).toBe('Always uses dark mode. The choice is kept on this device.');
    act(() => click(v.radios()[2]));
    expect(help()).toBe('Always uses light mode. The choice is kept on this device.');
    act(() => click(v.radios()[0]));
    expect(help()).toBe('System follows this device’s light or dark setting. The choice is kept on this device.');
    v.unmount();
  });

  test('its names are the ones the Settings list says for Preferences', () => {
    expect(THEME_CHOICES.map((c) => c.label)).toEqual(['System', 'Dark', 'Light']);
    expect([themeLabel(null), themeLabel('dark'), themeLabel('light')]).toEqual(['System', 'Dark', 'Light']);
    // The card takes them from there, never its own copy.
    const card = readFileSync(join(import.meta.dir, '..', 'components', 'ThemeCard.tsx'), 'utf8');
    expect(card).toContain("import { THEME_CHOICES as CHOICES, setTheme, useTheme } from './theme';");
    expect(card).not.toContain("label: 'System'");
  });

  test('Light: kept in the cookie for a year, drawn at once, and the chrome told', () => {
    const v = mount();
    written.length = 0;
    changed = 0;
    act(() => click(v.radios()[2]));
    expect(written).toEqual([`nya-theme=light; Path=/; Max-Age=${365 * 24 * 60 * 60}; SameSite=Lax`]);
    expect(dom.document.documentElement.dataset.theme).toBe('light');
    expect(v.checked()).toBe('Light');
    expect(changed).toBe(1);
    expect(lightColor.getAttribute('content')).toBe('#1a2f63');
    expect(darkColor.getAttribute('content')).toBe('#1a2f63');
    expect(anyColor.getAttribute('content')).toBe('#1a2f63');
    expect(scheme.getAttribute('content')).toBe('light');
    v.unmount();
  });

  test('System again: the cookie goes, the root follows the system, the chrome too', () => {
    const v = mount();
    expect(v.checked()).toBe('Light');
    written.length = 0;
    act(() => click(v.radios()[0]));
    expect(written).toEqual(['nya-theme=; Path=/; Max-Age=0; SameSite=Lax']);
    expect(dom.document.documentElement.dataset.theme).toBeUndefined();
    expect(v.checked()).toBe('System');
    expect(lightColor.getAttribute('content')).toBe('#1a2f63');
    expect(darkColor.getAttribute('content')).toBe('#0b1019');
    expect(anyColor.getAttribute('content')).toBe('#0b1019');
    expect(scheme.getAttribute('content')).toBe('dark light');
    v.unmount();
  });

  test('the arrows choose, either way round, and Home and End', () => {
    const v = mount();
    const group = v.host.querySelectorAll('div[role="radiogroup"]')[0];
    changed = 0;
    key(group, 'ArrowRight');
    expect(v.checked()).toBe('Dark');
    expect(changed).toBe(1);
    expect(dom.document.documentElement.dataset.theme).toBe('dark');
    expect(darkColor.getAttribute('content')).toBe('#0b1019');
    expect(lightColor.getAttribute('content')).toBe('#0b1019');
    key(group, 'ArrowDown');
    expect(v.checked()).toBe('Light');
    key(group, 'ArrowRight');
    expect(v.checked()).toBe('System');
    key(group, 'ArrowLeft');
    expect(v.checked()).toBe('Light');
    key(group, 'Home');
    expect(v.checked()).toBe('System');
    key(group, 'End');
    expect(v.checked()).toBe('Light');
    v.unmount();
  });

  test('a page the layout drew in a theme opens the card on it', () => {
    dom.document.documentElement.dataset.theme = 'dark';
    const v = mount();
    expect(v.checked()).toBe('Dark');
    v.unmount();
  });
});
