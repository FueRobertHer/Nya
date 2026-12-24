import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { Brand } from '@/components/Brand';
import { PageHeader } from '@/components/PageHeader';

// The header logo: one inline SVG, its bars and its letters each colored by
// the theme (.brand-mark, .brand-letters), with the name beside it as text.

const read = (path: string) => readFileSync(join(import.meta.dir, '..', path));

describe('the logo', () => {
  test('one inline SVG the theme colors, hidden from screen readers, no image', () => {
    const html = renderToStaticMarkup(<Brand />);
    expect(html).not.toContain('<img');
    expect(html.match(/<svg/g)).toHaveLength(1);
    expect(html).toContain('<svg class="brand-logo" viewBox="0 0 2382.4 644.4" aria-hidden="true"');
    expect([...html.matchAll(/<path class="([^"]+)"/g)].map((m) => m[1])).toEqual(['brand-mark', 'brand-letters']);
    expect(html).not.toMatch(/fill="/);
  });

  test('the name is read as the heading unless the page has its own', () => {
    expect(renderToStaticMarkup(<Brand />)).toContain('<h1 class="visually-hidden">Nya</h1>');
    const html = renderToStaticMarkup(<Brand heading={false} />);
    expect(html).not.toContain('<h1');
    expect(html).toContain('<p class="visually-hidden">Nya</p>');
  });

  test('a page outside the tabs draws it too, its name in the link', () => {
    const html = renderToStaticMarkup(<PageHeader />);
    expect(html).toContain('<svg class="brand-logo"');
    expect(html).toContain('<span class="visually-hidden">Nya</span></a>');
  });
});

describe('the icons', () => {
  test('each PNG is the size its use declares', () => {
    const size = (path: string) => [read(path).readUInt32BE(16), read(path).readUInt32BE(20)];
    const { icons } = JSON.parse(read('public/manifest.json').toString()) as { icons: { src: string; sizes: string }[] };
    expect(icons).toHaveLength(2);
    for (const { src, sizes } of icons) expect(size(`public${src}`).join('x')).toBe(sizes);
    expect(size('app/apple-icon.png')).toEqual([180, 180]);
  });

  test('the browser tab’s is the logo gold on light’s navy, as the header draws it', () => {
    const css = read('app/globals.css').toString();
    const token = (name: string) => [...css.matchAll(new RegExp(`--${name}: (#[0-9a-f]{6})`, 'g'))].map((m) => m[1]);
    const [ground, bars] = [...read('app/icon.svg').toString().matchAll(/fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]);
    expect(token('band')).toContain(ground);
    const band = [...css.matchAll(/ \.band \{\s+color-scheme: dark;[^}]*--brand-mark: (#[0-9a-f]{6})/g)].map((m) => m[1]);
    expect(band).toEqual([bars, bars]);
  });
});
