// What the browser loads stays off the server: no module a client component
// reaches, by a static import, an import() or a worker, is the storage seam,
// the encryption, a server-only package or a Node builtin. Each would ship to
// every phone that opens the app (the Redis client and the seam alone are
// hundreds of kilobytes), and a module that declares a store does so when it
// loads, so the bundler can't leave it out. A pure helper beside a store goes
// in its own module (lib/rules.ts and lib/rules-store.ts, lib/tags.ts and
// lib/tags-store.ts, lib/manual-types.ts).

import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const SERVER_ONLY = ['lib/storage.ts', 'lib/repo.ts', 'lib/crypto.ts'];
// The Redis client, Plaid's server SDK and its HTTP client, what only a
// server can ask Clerk or Next, and Node's builtins, with or without node:.
const SERVER_PACKAGES = [/^node:/, /^@upstash\/redis/, /^plaid$/, /^axios$/, /^@clerk\/nextjs\/server/, /^next\/(headers|server)$/];
const BUILTINS = new Set(builtinModules);

const transpilers = { ts: new Bun.Transpiler({ loader: 'ts' }), tsx: new Bun.Transpiler({ loader: 'tsx' }) };
const rel = (p: string) => relative(ROOT, p).replaceAll('\\', '/');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

function resolveLocal(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(ROOT, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const p of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

/** What a module loads at run time: its imports (type-only ones are gone once
 *  transpiled, as in the bundle) and the workers it starts. */
function importsOf(file: string): string[] {
  // A style sheet, an image or JSON brings no code with it.
  if (!/\.tsx?$/.test(file)) return [];
  const code = readFileSync(file, 'utf8');
  const specs = transpilers[file.endsWith('.tsx') ? 'tsx' : 'ts'].scanImports(code).map((i) => i.path);
  for (const m of code.matchAll(/new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) specs.push(m[1]);
  return specs;
}

const clientRoots = ['app', 'components', 'lib']
  .flatMap((d) => sourceFiles(join(ROOT, d)))
  .filter((f) => /^\s*['"]use client['"]/.test(readFileSync(f, 'utf8')));

describe('client imports', () => {
  test('there are client components to walk from', () => {
    expect(clientRoots.length).toBeGreaterThan(10);
  });

  test('no client component reaches the storage seam, the encryption, Redis or a Node builtin', () => {
    // Each module reached, with the module that first imported it, so a
    // failure names the chain.
    const via = new Map<string, string | null>(clientRoots.map((f) => [f, null]));
    const queue = [...clientRoots];
    const found: string[] = [];
    const chain = (f: string): string => {
      const parts = [rel(f)];
      for (let p = via.get(f); p; p = via.get(p)) parts.unshift(rel(p));
      return parts.join(' -> ');
    };
    while (queue.length) {
      const file = queue.shift()!;
      for (const spec of importsOf(file)) {
        if (SERVER_PACKAGES.some((re) => re.test(spec)) || BUILTINS.has(spec.split('/')[0])) {
          found.push(`${chain(file)} -> ${spec}`);
          continue;
        }
        const target = resolveLocal(file, spec);
        if (!target || via.has(target)) continue;
        via.set(target, file);
        if (SERVER_ONLY.includes(rel(target))) found.push(chain(target));
        else queue.push(target);
      }
    }
    expect(found).toEqual([]);
  });
});

// The public pages are drawn on the server and send the browser only the
// client code they reach. Two client modules they have no use for stay out:
// ConnectionStatus, with the connection card's code behind it (about 93 KB
// before gzip), and HideAmounts, with lib/format (about 9 to 13 KB). Their
// notice comes from components/Notice.tsx, which needs only
// components/level-icons.tsx; ConnectionStatus and TotalCaveats re-export
// both, but bring those modules with them. One page is left out:
// /open-download still reaches HideAmounts through DownloadOptions and
// AccountLifecycle.
/** Every module `page` reaches, each with the one that first imported it, and
 *  every package. */
function reachedFrom(page: string): { via: Map<string, string | null>; packages: Set<string> } {
  const start = join(ROOT, 'app', page, 'page.tsx');
  const via = new Map<string, string | null>([[start, null]]);
  const packages = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const file = queue.shift()!;
    for (const spec of importsOf(file)) {
      const target = resolveLocal(file, spec);
      if (!target) packages.add(spec);
      if (!target || via.has(target)) continue;
      via.set(target, file);
      queue.push(target);
    }
  }
  return { via, packages };
}

describe('the public pages stay light', () => {
  const PUBLIC_PAGES = ['privacy', 'security', 'developers', 'unsubscribe', 'welcome'];
  const HEAVY = ['components/ConnectionStatus.tsx', 'components/HideAmounts.tsx'];

  test.each(PUBLIC_PAGES)('/%s reaches neither ConnectionStatus nor HideAmounts', (page) => {
    const { via } = reachedFrom(page);
    const chains = [...via.keys()]
      .filter((f) => HEAVY.includes(rel(f)))
      .map((f) => {
        const parts: string[] = [];
        for (let p: string | null | undefined = f; p; p = via.get(p)) parts.unshift(rel(p));
        return parts.join(' -> ');
      });
    expect(chains).toEqual([]);
  });
});

// The home page is drawn without Clerk (app/layout.tsx), and the app needs it.
// Next's own navigation would keep that layout around the app, so every link
// there is a plain <a>.
describe('the home page leaves by whole page loads', () => {
  test('/welcome reaches neither next/link nor the router', () => {
    const { via, packages } = reachedFrom('welcome');
    expect(packages.has('next/navigation')).toBe(true); // notFound: the walk sees packages
    expect(packages.has('next/link')).toBe(false);
    const routed = [...via.keys()].filter((f) => /\.tsx?$/.test(f) && /\buseRouter\b/.test(transpilers[f.endsWith('.tsx') ? 'tsx' : 'ts'].transformSync(readFileSync(f, 'utf8'))));
    expect(routed.map(rel)).toEqual([]);
  });
});
