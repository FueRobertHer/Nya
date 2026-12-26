import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { installDom, trackRoots } from './mini-dom';

// The wide layout (components/wide.ts, docs/design/design-system.md "Wide
// screens"): from 1024px the tabs go down the side and Home is two columns.
// Below it nothing changes. The columns are CSS, which the suite can't lay
// out; this holds what the CSS and the components have to agree on, and what
// the components do when the window crosses the line.

const read = (...path: string[]) => readFileSync(join(import.meta.dir, '..', ...path), 'utf8').replace(/\r\n/g, '\n');

const dom = installDom();
let wide = false;
const listeners = new Set<() => void>();
const asked = new Set<string>();
const hadMatchMedia = window.matchMedia;
window.matchMedia = ((query: string) => {
  asked.add(query);
  return {
    get matches() {
      return wide;
    },
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  };
}) as unknown as typeof window.matchMedia;
afterAll(() => {
  window.matchMedia = hadMatchMedia;
  dom.uninstall();
});

const { act } = await import('react');
// React's client reads what the document supports once, when it loads.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { WIDE } = await import('@/components/wide');
const { DrawnWidth } = await import('@/components/drawn-width');
const { default: NetWorthChart } = await import('@/components/NetWorthChart');

const points = [100, 104, 103, 109].map((value, i) => ({ date: `2026-09-2${i}`, value }));
const chart = (width: number, node = <NetWorthChart hero points={points} />) => <DrawnWidth.Provider value={width}>{node}</DrawnWidth.Provider>;
const size = (html: string) => /viewBox="0 0 (\d+ \d+)"[^>]*class="chart-svg|class="chart-svg[^>]*viewBox="0 0 (\d+ \d+)"/.exec(html)?.slice(1).find(Boolean);

async function mounted(node: React.ReactNode) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(node));
  return {
    size: () => {
      const svg = host.findAll((e) => (e.getAttribute('class') ?? '').startsWith('chart-svg'))[0];
      return svg.getAttribute('viewBox')?.replace('0 0 ', '');
    },
    to: (next: boolean) =>
      act(async () => {
        wide = next;
        for (const f of [...listeners]) f();
      }),
    unmount: () => act(async () => root.unmount()),
  };
}

describe('the wide layout', () => {
  test('the stylesheet and the components change at the same width', () => {
    expect(read('app', 'globals.css')).toContain(`@media ${WIDE} {`);
  });

  test("in light the navy runs behind Home's second column, so a damaged closure's warning there has a surface of its own", () => {
    const css = read('app', 'globals.css');
    expect(read('components', 'AccountLifecycle.tsx')).toContain('className="stale-note lifecycle-repair"');
    expect(css.slice(css.indexOf(`@media ${WIDE} {`))).toMatch(/\.home-side > \.lifecycle-repair \{[^}]*background: var\(--warn-tint\);/);
  });

  test("Home's chart is taller while the window is wide, and as it was once it isn't", async () => {
    const view = await mounted(chart(660));
    expect(view.size()).toBe('660 140');
    await view.to(true);
    expect(view.size()).toBe('660 238');
    await view.to(false);
    expect(view.size()).toBe('660 140');
    await view.unmount();
    expect(listeners.size).toBe(0);
    expect([...asked]).toContain(WIDE);
  });

  test('its height stays between 220 and 300, as its placeholder does', async () => {
    wide = true;
    for (const [width, tall] of [
      [560, 220],
      [900, 300],
    ]) {
      const view = await mounted(chart(width));
      expect(view.size()).toBe(`${width} ${tall}`);
      await view.unmount();
    }
    wide = false;
    const plot = read('app', 'globals.css').match(/\.home-page \.home-skeleton-plot \{([^}]*)\}/)![1];
    for (const d of ['min-height: 220px', 'max-height: 300px', 'aspect-ratio: 100 / 36']) expect(plot).toContain(d);
  });

  test("only Home's: Investments' chart and a card's keep their height", async () => {
    wide = true;
    const investments = await mounted(chart(660, <NetWorthChart hero outside={{ info: [] }} points={points} />));
    expect(investments.size()).toBe('660 140');
    await investments.unmount();
    const card = await mounted(chart(340, <NetWorthChart points={points} />));
    expect(card.size()).toBe('340 150');
    await card.unmount();
    wide = false;
  });

  test('the server draws the narrow one, which is what the page hydrates from', () => {
    wide = true;
    expect(size(renderToStaticMarkup(chart(660)))).toBe('660 140');
    wide = false;
  });
});
