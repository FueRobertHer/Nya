// The dashboard's header on a phone. Should its buttons (Hide amounts,
// Refresh, the account menu) not fit beside the brand, a row of buttons that
// can neither shrink nor wrap pushes the page wider than the screen, and it
// scrolls sideways. The suite cannot lay a page out, so this holds the rules
// that let the header fit (seen in Chromium at 320 and 390 px when they were
// written) and the markup they rely on.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const css = readFileSync(join(ROOT, 'app', 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const dashboard = readFileSync(join(ROOT, 'components', 'Dashboard.tsx'), 'utf8').replace(/\r\n/g, '\n');

/** The declarations of every rule outside an at-rule whose selector is
 *  exactly `selector`, in order, so a later one wins as in the browser. */
function declared(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  let depth = 0;
  let head = '';
  let body = '';
  for (const ch of css) {
    if (ch === '{') {
      depth++;
      if (depth === 1) body = '';
      else body += ch;
    } else if (ch === '}') {
      depth--;
      if (depth > 0) body += ch;
      else {
        if (head.trim() === selector) {
          for (const d of body.split(';')) {
            const at = d.indexOf(':');
            if (at > 0) out.set(d.slice(0, at).trim(), d.slice(at + 1).trim());
          }
        }
        head = '';
      }
    } else if (depth === 0) head += ch;
    else body += ch;
  }
  return out;
}

describe("the dashboard's header", () => {
  test('its buttons wrap onto another line rather than push the page wider than the screen', () => {
    const actions = declared('.top-actions');
    expect(actions.get('display')).toBe('flex');
    expect(actions.get('flex-wrap')).toBe('wrap');
    expect(actions.get('justify-content')).toBe('flex-end');
    // A row that may not shrink can't wrap either.
    expect(actions.get('flex-shrink') ?? '1').not.toBe('0');
  });

  test('the brand takes what the buttons leave, so they keep one line wherever they fit', () => {
    expect(declared('.top-row > :first-child').get('flex')).toBe('1 1 0');
  });

  test('the markup is the one the rules are written for: the brand first, then the buttons, with the tabs between them only on a wide window', () => {
    const row = dashboard.slice(dashboard.indexOf('<div className="top-row band">'));
    expect(row).toMatch(/^<div className="top-row band">\s*<Brand \/>\s*\{wide && tabs\}\s*<div className="top-actions">/);
    // At the page's foot otherwise, and never both.
    expect(dashboard.match(/&& tabs\}/g)).toHaveLength(2);
    expect(dashboard).toContain('{!wide && tabs}');
  });
});

// Clerk's account window draws its own buttons (classes cl-...) with no width
// of their own: the app's base button rule, full width with its padding and
// fill, squeezed the name beside "Update profile" to a few letters. Seen in
// Chromium with a row laid out as Clerk's.
describe("the app's base button rule", () => {
  test("leaves Clerk's buttons alone and stays below every class rule", () => {
    expect(declared('button').size).toBe(0);
    const base = declared(':where(button:not([class*="cl-"]))');
    expect(base.get('width')).toBe('100%');
    expect(base.get('background')).toBe('var(--accent-fill)');
    expect(css).toContain('button:is(:disabled, [aria-disabled="true"]):where(:not([class*="cl-"]))');
  });

  // A primary keeps its fill on hover (design-system.md, States): the rule
  // that lifts the dimming must outweigh the one that dims every button,
  // (0,4,1), or it does nothing.
  test('a primary keeps its fill on hover', () => {
    const dims = 'button:hover:not(:disabled):not([aria-disabled="true"]):not([class*="cl-"])';
    const keeps = ':is(.btn:not(.secondary, .ghost), button:not([class])):hover:not(:disabled):not([aria-disabled="true"]):not([class*="cl-"])';
    expect(css.replace(/\r\n/g, '\n')).toContain(`${dims} {\n    opacity: 0.9;`);
    expect(css.replace(/\r\n/g, '\n')).toContain(`${keeps} {\n    opacity: 1;`);
    expect(css.indexOf(keeps)).toBeGreaterThan(css.indexOf(dims));
  });
});
