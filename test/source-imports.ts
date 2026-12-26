// Reading the source tree for the boundary tests (test/storage-boundary.test.ts,
// test/sharing-boundary.test.ts): every source file but tests and
// dependencies, and which guarded names each imports, in every form an import
// can take.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export const ROOT = join(import.meta.dir, '..');

/** What is guarded: names by the module that exports them (relative to the
 *  root, no extension), and, when given, a package none may import. */
export type Guarded = { access: Record<string, string[]>; client?: string };

export const rel = (path: string) => relative(ROOT, path).replaceAll('\\', '/');

/** The source with comments blanked (offsets kept) and strings kept, as in
 *  test/reencrypt.test.ts. */
export const code = (src: string) =>
  src.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) =>
    m[0] === '/' ? m.replace(/[^\n]/g, ' ') : m
  );

/** What an import specifier in `file` names: a module relative to the root,
 *  without its extension, or a package. */
function target(file: string, spec: string, client?: string): string {
  if (!spec.startsWith('@/') && !spec.startsWith('.')) return client && spec.startsWith(`${client}/`) ? client : spec;
  const path = spec.startsWith('@/') ? join(ROOT, spec.slice(2)) : resolve(dirname(file), spec);
  return rel(path)
    .replace(/\.(?:[cm]?[jt]sx?)$/, '')
    .replace(/\/index$/, '');
}

/** The names an import or export clause takes, "*" for the whole module (a
 *  namespace, a default, or export *). */
function takenBy(clause: string): string[] {
  const out: string[] = [];
  const braces = /\{([^}]*)\}/.exec(clause);
  for (const part of braces?.[1].split(',') ?? []) {
    const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
    if (name) out.push(name);
  }
  if (clause.replace(/\{[^}]*\}/, '').replace(/^\s*type\s/, ' ').replace(/[\s,]/g, '') !== '') out.push('*');
  return out;
}

const scanners = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
  js: new Bun.Transpiler({ loader: 'js' }),
  jsx: new Bun.Transpiler({ loader: 'jsx' }),
};
const scannerFor = (file: string) => {
  const ext = /\.([cm]?)([jt]sx?)$/.exec(file)?.[2] ?? 'ts';
  return scanners[ext as keyof typeof scanners];
};

/**
 * How a file reaches what is guarded, one line per way; empty if it does not.
 * Every import form is read: static, re-exports, side effects, dynamic and
 * require, under any path spelling. Bun's own scanner counts the imports too,
 * so an import of a guarded module in a form the patterns here cannot read is
 * reported rather than missed.
 */
export function accessIn(file: string, source: string, { access, client }: Guarded): string[] {
  const src = code(source);
  const found: string[] = [];
  const read = new Map<string, number>();
  const check = (spec: string, taken: string[]) => {
    const to = target(file, spec, client);
    read.set(to, (read.get(to) ?? 0) + 1);
    if (to === client) found.push(`imports ${spec}`);
    const guarded = access[to] ?? [];
    for (const name of taken) {
      if (name === '*' && guarded.length > 0) found.push(`all of ${spec}`);
      else if (guarded.includes(name)) found.push(`${name} from ${spec}`);
    }
  };
  for (const m of src.matchAll(/\b(?:import|export)\s+([^;'"`]*?)\s*\bfrom\s*(['"])([^'"\n]+)\2/g)) check(m[3], takenBy(m[1]));
  for (const m of src.matchAll(/\bimport\s*(['"])([^'"\n]+)\1/g)) check(m[2], []);
  for (const m of src.matchAll(/(?:\{([^{}]*)\}\s*=\s*)?(?:await\s+)?\b(?:import|require)\s*\(\s*(['"`])([^'"`\n$]+)\2\s*\)/g)) {
    // const { a, b: c } = await import('...'), or the whole module.
    check(m[3], m[1] ? m[1].split(',').map((p) => p.trim().split(/\s*:\s*/)[0]).filter(Boolean) : ['*']);
  }
  const counted = new Map<string, number>();
  for (const i of scannerFor(file).scanImports(source)) {
    const to = target(file, i.path, client);
    counted.set(to, (counted.get(to) ?? 0) + 1);
  }
  for (const [to, n] of counted) {
    if ((to === client || Object.hasOwn(access, to)) && n > (read.get(to) ?? 0)) found.push(`an import of ${to} this test cannot read`);
  }
  return found;
}

// Every source file, JavaScript included, wherever it sits: a new top-level
// directory or a root file is read too. Not the tests in test/, which use the
// test doubles; any other directory called test (an app/api/test/ route) is code.
export const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.') || path === import.meta.dir) continue;
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.[cm]?[jt]sx?$/.test(name)) files.push(path);
  }
};
walk(ROOT);
export const sources = files.map((path) => ({ file: rel(path), path, source: readFileSync(path, 'utf8') }));
