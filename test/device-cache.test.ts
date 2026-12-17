import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cacheKeyFor, LOCAL_CACHE_KEY, reloadKeyAfter } from '@/components/device-cache';

describe('the on-device dashboard snapshot', () => {
  test('is kept per signed-in account, so a shared device never shows one person the other', () => {
    expect(cacheKeyFor('user_a')).not.toBe(cacheKeyFor('user_b'));
    expect(cacheKeyFor('user_a')).not.toBe(LOCAL_CACHE_KEY);
    expect(cacheKeyFor(undefined)).toBe(LOCAL_CACHE_KEY); // no viewer: the plain key, the old shared password's
  });
});

describe('what the parts beside the balances read again on', () => {
  test('a first load as old as the saved snapshot reads nothing again', () => {
    expect(reloadKeyAfter(null, '2026-10-29T10:00:00Z', '2026-10-29T10:00:00Z')).toBeNull();
  });

  test('a first load newer than the snapshot, or with none saved, reads them again', () => {
    expect(reloadKeyAfter(null, '2026-10-29T11:00:00Z', '2026-10-29T10:00:00Z')).toBe('2026-10-29T11:00:00Z');
    expect(reloadKeyAfter(null, '2026-10-29T11:00:00Z', undefined)).toBe('2026-10-29T11:00:00Z');
  });

  test('later loads read them again when the balances moved, and not otherwise', () => {
    const first = reloadKeyAfter(null, '2026-10-29T11:00:00Z', undefined);
    expect(reloadKeyAfter(first, '2026-10-29T11:00:00Z', undefined)).toBe(first);
    expect(reloadKeyAfter(first, '2026-10-29T12:00:00Z', undefined)).toBe('2026-10-29T12:00:00Z');
    // Once a load has given it a time, a later one back at the snapshot's is a change too.
    expect(reloadKeyAfter('2026-10-29T12:00:00Z', '2026-10-29T10:00:00Z', '2026-10-29T10:00:00Z')).toBe('2026-10-29T10:00:00Z');
  });
});

describe('the dashboard reads them on that key', () => {
  // Dashboard isn't mounted in a test: its source says what reads on what.
  const dashboard = readFileSync(join(import.meta.dir, '..', 'components/Dashboard.tsx'), 'utf8');

  test('the notes, the connections and what is shared with you', () => {
    expect(dashboard).toContain('useTimelineNotes(reloadKey)');
    expect(dashboard).toContain('useConnectors(reloadKey)');
    expect(dashboard.match(/<SharedWithMe refreshKey=\{reloadKey\}/g)).toHaveLength(2);
    // On one line: its onChanged is an arrow, so not up to the first >.
    expect(dashboard).toMatch(/<AccountLinks [^\n]*refreshKey=\{reloadKey\}/);
  });

  test("but Restore keeps the balances' own time, where null means nothing loaded yet", () => {
    expect(dashboard.match(/<RestoreCard [^>]*refreshKey=\{asOf\}/g)).toHaveLength(2);
    expect(dashboard).not.toMatch(/<RestoreCard [^>]*refreshKey=\{reloadKey\}/);
  });

  // The source between `from` and the first `to` after it, both found.
  const between = (from: string, to: string) => {
    const start = dashboard.indexOf(from);
    const end = dashboard.indexOf(to, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return dashboard.slice(start, end + to.length);
  };

  test("the old unkeyed snapshot, which is no one account's, goes when an account opens the dashboard", () => {
    // In the effect that paints from the snapshot as the dashboard opens, before it reads its own key.
    const opening = between('// Paint immediately from the last-known snapshot, then revalidate.', 'const raw = localStorage.getItem(cacheKey);');
    expect(opening).toContain('if (viewer) localStorage.removeItem(LOCAL_CACHE_KEY);');
  });

  test('a sign-out through the account menu clears the snapshot first, and no load still in flight saves it again', () => {
    const clearDevice = between('const clearDevice = useCallback(() => {', '}, []);');
    // One callback, clearDevice's own, not the next one's body too.
    expect(clearDevice.match(/useCallback\(/g)).toHaveLength(1);
    expect(clearDevice).toContain('signedOut = true');
    expect(clearDevice).toContain('localStorage.removeItem(cacheKey)');
    expect(dashboard).toContain('<ClerkAccount clearDevice={clearDevice}');
  });

  test('a session ended elsewhere clears the snapshot, then sends the page to sign in, on every request the dashboard makes', () => {
    const watcher = between('watchSignOut(call, {', 'window.fetch = Object.assign(watched, original)');
    const onSignedOut = watcher.slice(watcher.indexOf('onSignedOut: () => {'));
    expect(watcher.indexOf('onSignedOut: () => {')).toBeGreaterThan(-1);
    expect(onSignedOut).toContain('signedOut = true');
    const cleared = onSignedOut.indexOf('localStorage.removeItem(cacheKey)');
    const sent = onSignedOut.indexOf("window.location.href = '/sign-in';");
    expect(cleared).toBeGreaterThan(-1);
    expect(sent).toBeGreaterThan(cleared);
  });
});
