// lib/restore.ts
//
// Writes an archive from lib/export.ts back into Redis, under THIS process's key
// prefix. Driven by scripts/restore.ts, never by an HTTP route: a Vercel function
// accepts about 4.5 MB of request body, and one Item's transaction blob alone can
// be 8 MiB. Running locally also means nothing on the internet can overwrite the
// database.
//
// THE ORDER IS THE SAFETY:
//
// 1. VERIFY EVERYTHING BEFORE WRITING ANYTHING. The whole file is checked
//    (format, era, footer, hash, count, every record's shape) first, so a bad
//    archive is refused while the target is untouched.
// 2. REFUSE A POPULATED TARGET unless told to overwrite, and the caller takes a
//    fresh export of it before anything is deleted (scripts/restore.ts does).
// 3. REPLACE, DON'T MERGE. Overwrite deletes every key under the prefix first
//    (except the running environment's own keys, PRESERVED_PREFIXES, and the
//    refetched exchange rates), so the result is exactly the archive: no stray
//    Item from after the backup, no leftover hash field. That also makes a
//    re-run after a crash safe.
// 4. READ IT ALL BACK. The target is exported again and compared record for
//    record with the archive; only an exact match is reported as a restore.
//
// THE KEYS (docs/operations.md, "Per-container data keys"). A data archive of
// format 2 keeps no key store: it is restored with a key archive
// (lib/key-archive.ts), which planRestore() checks it against before anything
// is written. A format-1 archive carries its keys inside and restores alone.
// Either way:
//   - the tombstones of the key archive (or of a format-1 archive) and those
//     already in the target are taken together, and every container they
//     name (a deleted account) is left out: its registry entry, its owners'
//     entries, every key in it, the sharing connections its account was in,
//     and its id in the feature switches' audiences (flags:values; their
//     record of changes, flags:log, is restored as it is, as an account's
//     deletion leaves it). A tombstoned key is never written back, and the
//     map says the container's key was destroyed;
//   - every value's header is read, and a key the key archive neither holds
//     nor marks destroyed refuses the restore (use a newer key archive);
//   - a container whose map entry names a key the key archive lacks, with
//     nothing under it, is restored without its map entry, so it writes
//     under the shared key until the migration pass gives it one;
//   - the keys of containers the data archive doesn't have (made after it was
//     taken) are left out of the live store.

import { createHash } from 'node:crypto';
import { envPrefix, kEnv } from './storage';
import { splitScoped } from './containers';
import {
  byCodePoint,
  isExcluded,
  isKeyStore,
  isRefetched,
  READABLE_FORMATS,
  SCHEMA_ERA,
  exportLines,
  type ExportClient,
  type ExportHeader,
  type ExportRecord,
} from './export';
import { besideKey, readLiveKeyStore, BESIDE_KEYS, type KeyArchiveContent, type VerifiedKeyArchive } from './key-archive';
import { keyIdsByContainer } from './archive-scan';
import { keysHashKey, tombstonesKey, type Tombstone } from './crypto';

/** A refusal: the archive or the target is not safe to restore. Distinct from
 *  an ordinary Error so the CLI can say "refused" rather than "crashed". */
export class RestoreRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestoreRefused';
  }
}

export type VerifiedArchive = {
  header: ExportHeader;
  records: ExportRecord[];
};

/** Stay well under Upstash's per-request limit when writing a large hash. */
const HSET_CHUNK_CHARS = 512 * 1024;

/**
 * The shortest expiry a restored key is given. The archive records seconds
 * remaining at export time; a key restored with only a few left could expire
 * between being written and being read back, and fail a restore that worked.
 * A TTL only ever marks disposable data, so a short extension costs nothing.
 */
const MIN_RESTORED_TTL = 60;

/** Never deleted by an overwrite: they belong to the running environment, not to
 *  the data being restored. The rate-limit counters by address (demo sign-ins,
 *  and API tokens and weekly-summary links that don't work); the daily
 *  snapshot's records and lock; the nightly jobs' run log (lib/backup.ts
 *  startRun), which says what ran here, the restore's own nights included; and
 *  the data move's record, lock and retirement (restoring over them would let a
 *  later move misjudge what it copied). Judged inside containers too. */
const PRESERVED_PREFIXES = ['ratelimit:', 'snapshot:', 'backups:runs', 'move:'];

/** Preserved too: the refetched public data (lib/export.ts REFETCHED_PREFIXES,
 *  the ECB's exchange rates), which describes the world, not the data being
 *  restored, so the running copy's is kept whatever the archive holds. */
function isPreserved(relative: string): boolean {
  const { key } = splitScoped(relative);
  return PRESERVED_PREFIXES.some((p) => key.startsWith(p)) || isRefetched(relative);
}

function refuse(message: string): never {
  throw new RestoreRefused(message);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseLine(line: string, n: number): unknown {
  try {
    return JSON.parse(line);
  } catch {
    refuse(`Line ${n} is not valid JSON.`);
  }
}

function checkRecord(raw: unknown, n: number): ExportRecord {
  if (!isPlainObject(raw)) refuse(`Line ${n} is not a record.`);
  const { key, type, ttl, value } = raw;

  if (typeof key !== 'string' || key.length === 0) refuse(`Line ${n} has no key.`);
  if (isExcluded(key)) {
    refuse(`Line ${n} holds ${key}, which exports never include.`);
  }
  if (ttl !== null && !(Number.isInteger(ttl) && (ttl as number) > 0)) {
    refuse(`Line ${n} (${key}) has an invalid ttl.`);
  }

  if (type === 'string') {
    if (typeof value !== 'string') refuse(`Line ${n} (${key}) is a string with a non-string value.`);
    return { key, type, ttl: ttl as number | null, value };
  }
  if (type === 'hash') {
    if (!isPlainObject(value)) refuse(`Line ${n} (${key}) is a hash with no fields object.`);
    const entries = Object.entries(value);
    // Redis cannot hold an empty hash, and HSET with no fields is an error.
    if (entries.length === 0) refuse(`Line ${n} (${key}) is an empty hash.`);
    if (entries.some(([, v]) => typeof v !== 'string')) {
      refuse(`Line ${n} (${key}) has a non-string hash value.`);
    }
    return { key, type, ttl: ttl as number | null, value: value as Record<string, string> };
  }
  refuse(`Line ${n} (${key}) has unknown type ${JSON.stringify(type)}.`);
}

/**
 * Check an archive completely, or throw RestoreRefused naming the first
 * problem. Pure: touches no storage, so it is safe to run against anything.
 */
export function verifyArchive(text: string): VerifiedArchive {
  // Every line, footer included, ends in "\n"; anything after the final one is a
  // truncated line or something appended. Named specifically: a converted line
  // ending would otherwise surface as a baffling checksum mismatch.
  if (text.includes('\r\n')) {
    refuse('The file has Windows (CRLF) line endings, so it was converted after export. Use the original download.');
  }
  if (!text.endsWith('\n')) refuse('The file does not end with a complete line; it may be cut short.');
  const lines = text.slice(0, -1).split('\n');
  if (lines.length < 2) refuse('The file has no footer; it is incomplete.');

  const header = parseLine(lines[0], 1);
  if (!isPlainObject(header) || !('nya_export' in header)) {
    refuse(isPlainObject(header) && 'nya_keys' in header ? 'Line 1 is a key archive header: pass the data archive first, and this file with --keys.' : 'Line 1 is not a Nya export header.');
  }
  if (!(READABLE_FORMATS as readonly unknown[]).includes(header.nya_export)) {
    refuse(`Archive format ${JSON.stringify(header.nya_export)} is not one this code can read.`);
  }
  // An archive from another key layout would restore keys nothing reads.
  if (header.schema_era !== SCHEMA_ERA) {
    refuse(
      `Archive was taken under key layout ${JSON.stringify(header.schema_era)}; this code uses ${JSON.stringify(SCHEMA_ERA)}.` +
        (header.schema_era === 'unscoped'
          ? ' Restore it with a release from before containers, then move the data into a container with `bun run move-data` (see "Moving the data into containers" in docs/operations.md).'
          : '')
    );
  }

  const footer = parseLine(lines[lines.length - 1], lines.length);
  if (!isPlainObject(footer) || footer.end !== true) refuse('The last line is not a footer; the file is incomplete.');

  const hash = createHash('sha256');
  hash.update(lines[0] + '\n');
  const records: ExportRecord[] = [];
  const seen = new Set<string>();
  // Refetched public data an archive of the release before carries (the ECB's
  // rates): counted and hashed as the file holds it, never restored.
  let refetched = 0;
  for (let i = 1; i < lines.length - 1; i++) {
    const n = i + 1;
    const parsed = parseLine(lines[i], n);
    if (isPlainObject(parsed) && parsed.end === true) refuse(`Line ${n} is a footer before the end of the file.`);
    const record = checkRecord(parsed, n);
    // Format 2 keeps the key store in key archives, never here.
    if (header.nya_export !== 1 && isKeyStore(record.key)) refuse(`Line ${n} holds ${record.key}, which a data archive of this format never includes: it belongs in a key archive.`);
    if (seen.has(record.key)) refuse(`Line ${n} repeats ${record.key}.`);
    seen.add(record.key);
    // The raw line, exactly as read: re-serializing could reorder hash fields.
    hash.update(lines[i] + '\n');
    if (isRefetched(record.key)) refetched++;
    else records.push(record);
  }

  if (footer.keys !== records.length + refetched) {
    refuse(`Footer says ${JSON.stringify(footer.keys)} keys but the file holds ${records.length + refetched}.`);
  }
  if (footer.sha256 !== hash.digest('hex')) refuse('Checksum mismatch: the file was damaged or edited.');
  if (!Array.isArray(footer.unsupported) || footer.unsupported.length > 0) {
    refuse('The export could not carry some keys (see the footer), so restoring it would lose them.');
  }

  // Every container the archive's keys live in must be in its own registry:
  // otherwise it would restore data under a container that, once restored,
  // does not exist.
  const registry = archiveRegistry(records);
  for (const record of records) {
    const { container } = splitScoped(record.key);
    if (container && !registry?.has(container)) {
      refuse(`${record.key} is in container ${container}, which the archive's registry does not list.`);
    }
  }

  return { header: header as ExportHeader, records };
}

/** The key the container registry lives at, relative to the prefix (see
 *  lib/containers.ts; environment-wide, so never inside a container). */
const REGISTRY = 'containers';

/** The container ids in an archive's registry, or null if it has none. */
export function archiveRegistry(records: ExportRecord[]): Set<string> | null {
  const r = records.find((x) => x.key === REGISTRY);
  return r && r.type === 'hash' ? new Set(Object.keys(r.value)) : null;
}

/** The container ids in the target's registry, or null if it has none. */
export async function targetRegistry(client: ExportClient): Promise<Set<string> | null> {
  const ids = new Set<string>();
  let cursor: string | number = 0;
  do {
    const [next, flat] = await client.hscan(kEnv('containers'), cursor, { count: 200 });
    for (let i = 0; i + 1 < flat.length; i += 2) ids.add(String(flat[i]));
    cursor = next;
  } while (String(cursor) !== '0');
  return ids.size > 0 ? ids : null;
}

/**
 * A restore replaces the container registry along with everything else. That
 * is only safe when the archive's registry lists the same containers as the
 * target's: deployments name their container in CONTAINER_ID, and after a
 * restore that dropped it (an archive from before containers existed, or from
 * another environment) every one of them would name a container that no
 * longer exists. Refused unless `replaceRegistry`, after which CONTAINER_ID
 * must be set again to a container the restored registry lists (or a new one
 * created).
 */
export function checkRegistry(archive: Set<string> | null, target: Set<string> | null, replaceRegistry: boolean): void {
  if (!target || replaceRegistry) return;
  const same = archive !== null && archive.size === target.size && [...target].every((id) => archive.has(id));
  if (same) return;
  const had = [...target].join(', ');
  refuse(
    archive
      ? `The archive's containers (${[...archive].join(', ')}) are not the target's (${had}). Deployments name their container in CONTAINER_ID, which would then name one that does not exist. Pass --replace-registry to restore anyway, then set CONTAINER_ID to a container the archive lists.`
      : `The archive has no container registry (it predates containers), so restoring it would remove the target's (${had}), and CONTAINER_ID would name a container that does not exist. Pass --replace-registry to restore anyway, then create a container again and set CONTAINER_ID.`
  );
}

/** The key the map of container keys lives at, relative to the prefix
 *  (lib/crypto.ts containerKeysKey). */
const MAP = 'crypto:container-keys';
const OWNERS = 'owners';
const CONNECTIONS = 'connections';
const FLAG_VALUES = 'flags:values';
const DELETION_MARKER = 'deleted:';

/** What a restore will write, and what it leaves out (planRestore). */
export type RestorePlan = {
  /** The data records to write, without the key store. */
  records: ExportRecord[];
  /** The key store to write. */
  keyStore: KeyArchiveContent;
  /** Containers left out: deleted accounts, named by their tombstones. */
  left_out: string[];
  /** Containers restored without their map entry: it names a key the key
   *  archive lacks, with nothing under it. */
  maps_dropped: string[];
  /** Keys left out of the live store: their container isn't in the data
   *  archive (made after it was taken). */
  keys_left_out: string[];
  /** A format-2 archive restored without a key archive (no value needs one). */
  without_key_archive: boolean;
};

const containerOfRecord = (record: string): string | null => {
  try {
    const c = JSON.parse(record)?.container;
    return typeof c === 'string' ? c : null;
  } catch {
    return null;
  }
};

/** The key store a format-1 archive carries inside. */
function keyStoreOfFormat1(records: ExportRecord[]): KeyArchiveContent {
  const content: KeyArchiveContent = { keys: new Map(), tombstones: new Map(), beside: new Map() };
  for (const r of records) {
    if (r.key === 'crypto:keys' && r.type === 'hash') for (const [id, record] of Object.entries(r.value)) content.keys.set(id, { record });
    else if (r.key === 'crypto:destroyed' && r.type === 'hash') {
      for (const [id, raw] of Object.entries(r.value)) {
        let t: { container?: unknown; on?: unknown } | null = null;
        try {
          t = JSON.parse(raw);
        } catch {
          t = null;
        }
        if (t && typeof t.container === 'string' && typeof t.on === 'string') content.tombstones.set(id, { container: t.container, on: t.on });
        else refuse(`The archive's tombstone of ${id} can't be read.`);
      }
    } else if (r.type === 'string' && (BESIDE_KEYS as readonly string[]).includes(r.key)) content.beside.set(r.key, r.value);
  }
  return content;
}

/**
 * What restoring `archive` with the key archive `keys` (or none) over a target
 * holding `target`'s tombstones and key counter writes, by the rules in the
 * header. Pure. Throws RestoreRefused when the two files don't go together.
 */
export function planRestore(
  archive: VerifiedArchive,
  keys: VerifiedKeyArchive | null,
  target: { tombstones: Map<string, Tombstone>; keySeq: string | null }
): RestorePlan {
  const format1 = archive.header.nya_export === 1;
  if (format1 && keys) refuse('A format-1 archive carries its own keys: restore it without --keys.');
  const source: KeyArchiveContent = format1 ? keyStoreOfFormat1(archive.records) : keys ? keys : { keys: new Map(), tombstones: new Map(), beside: new Map() };

  const tombstones = new Map<string, Tombstone>(source.tombstones);
  for (const [id, t] of target.tombstones) if (!tombstones.has(id)) tombstones.set(id, t);
  const destroyedOn = new Map<string, string>();
  for (const t of tombstones.values()) {
    const day = destroyedOn.get(t.container);
    if (day === undefined || t.on < day) destroyedOn.set(t.container, t.on);
  }

  const data = archive.records.filter((r) => !isKeyStore(r.key));
  const registry = data.find((r) => r.key === REGISTRY && r.type === 'hash') as Extract<ExportRecord, { type: 'hash' }> | undefined;
  const leftOut = [...destroyedOn.keys()].filter((c) => registry !== undefined && c in registry.value || data.some((r) => splitScoped(r.key).container === c)).sort();
  const deleted = new Set(destroyedOn.keys());
  const kept = new Set(Object.keys(registry?.value ?? {}).filter((c) => !deleted.has(c)));

  // Every key a value of a kept container (or outside them) names must come
  // with the key archive, or be marked destroyed.
  const byContainer = keyIdsByContainer(data.filter((r) => !deleted.has(splitScoped(r.key).container ?? '')));
  const missing = new Set<string>();
  for (const ids of byContainer.values()) for (const id of ids) if (id !== 'k0' && !source.keys.has(id) && !tombstones.has(id)) missing.add(id);
  if (missing.size > 0) {
    if (!format1 && !keys) refuse(`The archive's values need its key archive (they are under ${[...missing].sort().join(', ')}): pass --keys <file>.`);
    refuse(`The archive has values under ${[...missing].sort().join(', ')}, which the key archive neither holds nor marks destroyed. Use a newer key archive.`);
  }

  // The live store: never a tombstoned key, nor one of a container the data
  // archive doesn't have.
  const keyStore: KeyArchiveContent = { keys: new Map(), tombstones, beside: new Map() };
  const keysLeftOut: string[] = [];
  for (const [id, e] of source.keys) {
    if (tombstones.has(id)) continue;
    const owner = containerOfRecord(e.record);
    if (owner !== null && !kept.has(owner)) {
      keysLeftOut.push(id);
      continue;
    }
    keyStore.keys.set(id, { record: e.record });
  }
  for (const [name, value] of source.beside) {
    if (name === 'crypto:active' && !keyStore.keys.has(value)) continue; // a new one is made on the next write
    keyStore.beside.set(name, value);
  }
  const seq = Math.max(Number(source.beside.get('crypto:key-seq') ?? 0) || 0, Number(target.keySeq ?? 0) || 0);
  if (seq > 0) keyStore.beside.set('crypto:key-seq', String(seq));

  // The deleted accounts' sign-ins, from the archive's owners map.
  const owners = data.find((r) => r.key === OWNERS && r.type === 'hash') as Extract<ExportRecord, { type: 'hash' }> | undefined;
  const goneUsers = new Set(
    Object.entries(owners?.value ?? {})
      .filter(([, c]) => deleted.has(c) || (c.startsWith(DELETION_MARKER) && deleted.has(c.slice(DELETION_MARKER.length))))
      .map(([user]) => user)
  );

  const mapsDropped: string[] = [];
  const records: ExportRecord[] = [];
  for (const r of data) {
    const { container } = splitScoped(r.key);
    if (container && deleted.has(container)) continue;
    if (r.type !== 'hash') {
      records.push(r);
      continue;
    }
    let fields: [string, string][] = Object.entries(r.value);
    if (r.key === REGISTRY) fields = fields.filter(([c]) => !deleted.has(c));
    else if (r.key === OWNERS) fields = fields.filter(([user]) => !goneUsers.has(user));
    else if (r.key === CONNECTIONS) {
      const gone = new Set<string>();
      for (const [field, value] of fields) {
        if (field.includes('|')) continue;
        try {
          const users = JSON.parse(value)?.users;
          if (Array.isArray(users) && users.some((u) => goneUsers.has(u))) gone.add(field);
        } catch {
          // Not a connection's record: kept as it is.
        }
      }
      fields = fields.filter(([field]) => !gone.has(field.split('|')[0]));
    } else if (r.key === FLAG_VALUES) {
      // An audience names the accounts it is also on for (lib/flags.ts): a
      // deleted one leaves it, re-encoded only then; anything else, a value
      // this release can't read included, is kept byte for byte.
      fields = fields.map(([flag, value]): [string, string] => {
        let v: unknown;
        try {
          v = JSON.parse(value);
        } catch {
          return [flag, value];
        }
        if (typeof v !== 'object' || v === null || Array.isArray(v) || !Array.isArray((v as { containers?: unknown }).containers)) return [flag, value];
        const named = (v as { containers: unknown[] }).containers;
        const left = named.filter((c) => typeof c !== 'string' || !deleted.has(c));
        return left.length === named.length ? [flag, value] : [flag, JSON.stringify({ ...v, containers: left })];
      });
    } else if (r.key === MAP) {
      const next: [string, string][] = [];
      for (const [c, entry] of fields) {
        if (deleted.has(c)) {
          next.push([c, JSON.stringify({ destroyed: destroyedOn.get(c) })]);
          continue;
        }
        let key: unknown;
        try {
          key = JSON.parse(entry)?.key;
        } catch {
          key = undefined;
        }
        if (typeof key === 'string' && !keyStore.keys.has(key) && !tombstones.has(key)) {
          if (byContainer.get(c)?.has(key)) refuse(`Container ${c} has values under ${key}, which the key archive lacks. Use a newer key archive.`);
          mapsDropped.push(c);
          continue;
        }
        next.push([c, entry]);
      }
      // Deleted containers the map didn't list yet are marked too.
      for (const [c, on] of destroyedOn) if (!next.some(([x]) => x === c)) next.push([c, JSON.stringify({ destroyed: on })]);
      fields = next;
    }
    if (fields.length === 0) continue;
    const value: Record<string, string> = Object.create(null);
    for (const [f, v] of fields.sort(([a], [b]) => byCodePoint(a, b))) value[f] = v;
    records.push({ ...r, value });
  }
  if (!records.some((r) => r.key === MAP) && destroyedOn.size > 0) {
    const value: Record<string, string> = Object.create(null);
    for (const [c, on] of [...destroyedOn].sort(([a], [b]) => byCodePoint(a, b))) value[c] = JSON.stringify({ destroyed: on });
    records.push({ key: MAP, type: 'hash', ttl: null, value });
    records.sort((a, b) => byCodePoint(a.key, b.key));
  }

  return {
    records,
    keyStore,
    left_out: leftOut,
    maps_dropped: mapsDropped.sort(),
    keys_left_out: keysLeftOut.sort(),
    without_key_archive: !format1 && !keys,
  };
}

/** The target's tombstones and key counter, read before anything is
 *  replaced, for planRestore. */
export async function targetKeyFacts(client: ExportClient): Promise<{ tombstones: Map<string, Tombstone>; keySeq: string | null }> {
  const live = await readLiveKeyStore(client);
  return { tombstones: live.tombstones, keySeq: live.beside.get('crypto:key-seq') ?? null };
}

/** The storage commands a restore needs, on top of reading everything back. */
export type RestoreClient = ExportClient & {
  set(key: string, value: string, opts?: { ex: number }): Promise<unknown>;
  hset(key: string, fields: Record<string, string>): Promise<unknown>;
  expire(key: string, seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
};

/** Every key under this process's prefix, found by scanning. */
async function keysUnderPrefix(client: RestoreClient): Promise<string[]> {
  const prefix = envPrefix();
  const keys = new Set<string>();
  let cursor: string | number = 0;
  do {
    const [next, page] = await client.scan(cursor, { match: `${prefix}*`, count: 200 });
    for (const key of page) {
      if (!key.startsWith(prefix)) throw new Error(`Scan returned a key outside ${prefix}`);
      keys.add(key);
    }
    cursor = next;
  } while (String(cursor) !== '0');
  return [...keys];
}

/**
 * Keys that make the target count as holding data. Rate-limit counters and
 * the rest a restore preserves (isPreserved) do not: they are not data, and a
 * restore leaves them alone.
 */
export async function targetKeys(client: RestoreClient): Promise<string[]> {
  const prefix = envPrefix();
  return (await keysUnderPrefix(client)).filter((key) => !isPreserved(key.slice(prefix.length)));
}

/**
 * Confirm the operator is pointing at the namespace they think they are.
 *
 * The prefix comes from the environment (REDIS_PREFIX), never the command line,
 * the same rule as the export. The command line must NAME it too, so a stale
 * shell variable cannot quietly aim a restore somewhere else. Production needs
 * a separate, explicit confirmation on top.
 */
export function checkTarget(named: string | undefined, confirmProduction: boolean): string {
  const actual = envPrefix().replace(/:$/, '');
  if (!named) refuse(`Name the target with --target. This process would write to "${actual}".`);
  if (named !== actual) {
    refuse(`--target is "${named}" but REDIS_PREFIX resolves to "${actual}". Nothing was written.`);
  }
  if (actual === 'production' && !confirmProduction) {
    refuse('Restoring into production also needs --confirm-production.');
  }
  return actual;
}

/** Split a hash into HSET-sized chunks by payload size. */
function chunkFields(value: Record<string, string>): Record<string, string>[] {
  const chunks: Record<string, string>[] = [];
  let current: Record<string, string> = Object.create(null);
  let size = 0;
  for (const [field, v] of Object.entries(value)) {
    const cost = field.length + v.length;
    if (size > 0 && size + cost > HSET_CHUNK_CHARS) {
      chunks.push(current);
      current = Object.create(null);
      size = 0;
    }
    current[field] = v;
    size += cost;
  }
  if (size > 0) chunks.push(current);
  return chunks;
}

/**
 * A record's comparable form. TTLs count down, so only their presence is
 * compared. Hash fields are compared as a sorted list of pairs: Redis promises
 * no field order, so a correctly restored hash can come back in a different
 * order, and comparing objects as serialized would call that a mismatch. Pairs
 * rather than an object also keep a "__proto__" field in the comparison.
 */
function comparable(record: ExportRecord): string {
  const ttl = record.ttl === null ? null : 'set';
  if (record.type === 'string') return JSON.stringify([record.key, 'string', ttl, record.value]);
  const pairs = Object.entries(record.value).sort(([a], [b]) => byCodePoint(a, b));
  return JSON.stringify([record.key, 'hash', ttl, pairs]);
}

export type RestoreResult = { written: number; deleted: number; keys: number; plan: RestorePlan };

/** The key store as a comparable list of lines. */
function comparableKeyStore(c: KeyArchiveContent): string[] {
  return [
    ...[...c.keys].map(([id, e]) => JSON.stringify(['key', id, e.record])),
    ...[...c.tombstones].map(([id, t]) => JSON.stringify(['tombstone', id, t.container, t.on])),
    ...[...c.beside].map(([name, v]) => JSON.stringify(['beside', name, v])),
  ].sort();
}

/**
 * Write a verified archive into this process's namespace, with its key
 * archive (`keys`) for format 2, by planRestore()'s rules.
 *
 * The target must be empty unless `overwrite` is set. When it holds anything,
 * `backedUp` must list exactly the keys the caller saved before calling, and
 * the target must still hold exactly those: only keys that are in a backup are
 * ever deleted. A key written after the backup, or a target that filled up
 * after being checked empty, is refused rather than lost. Throws on any write
 * failure and on any difference found reading it back.
 */
export async function restoreArchive(
  client: RestoreClient,
  archive: VerifiedArchive,
  opts: { overwrite: boolean; backedUp?: string[]; replaceRegistry?: boolean; keys?: VerifiedKeyArchive | null }
): Promise<RestoreResult> {
  const prefix = envPrefix();
  const existing = await targetKeys(client);
  if (existing.length > 0 && !opts.overwrite) {
    refuse(`The target holds ${existing.length} keys. Pass --overwrite to replace them.`);
  }
  // Planned before anything is deleted: the target's tombstones count too.
  const plan = planRestore(archive, opts.keys ?? null, await targetKeyFacts(client));
  if (existing.length > 0) {
    if (!opts.backedUp) refuse('The target holds data and no backup of it was taken.');
    const saved = new Set(opts.backedUp);
    if (existing.length !== saved.size || existing.some((key) => !saved.has(key))) {
      refuse('The target changed after it was backed up. Nothing was deleted; run the restore again.');
    }
  }

  checkRegistry(archiveRegistry(plan.records), await targetRegistry(client), opts.replaceRegistry ?? false);

  // Delete first: replace, don't merge. Includes caches, which would otherwise
  // show numbers computed from the data being replaced. The backups' record
  // goes before anything else (no archive holds it, so nothing writes it
  // back until the next nightly backup): while backups are kept and it isn't
  // there, the receipts' clean-up writes nothing (lib/attachment-sweep.ts),
  // so none of it lands in the middle of this restore.
  // Imported here: lib/backup.ts imports this module.
  const status = (await import('./backup')).backupStatusKey();
  const ordered = [...existing.filter((key) => key === status), ...existing.filter((key) => key !== status)];
  const BATCH = 100;
  for (let i = 0; i < ordered.length; i += BATCH) {
    await client.del(...ordered.slice(i, i + BATCH));
  }

  for (const record of plan.records) {
    const full = prefix + record.key;
    if (record.type === 'string') {
      await client.set(full, record.value, record.ttl ? { ex: Math.max(record.ttl, MIN_RESTORED_TTL) } : undefined);
    } else {
      for (const chunk of chunkFields(record.value)) await client.hset(full, chunk);
      if (record.ttl) await client.expire(full, Math.max(record.ttl, MIN_RESTORED_TTL));
    }
  }
  // The key store, as planned: never a tombstoned key.
  const keyFields: Record<string, string> = Object.create(null);
  for (const [id, e] of plan.keyStore.keys) keyFields[id] = e.record;
  for (const chunk of chunkFields(keyFields)) await client.hset(keysHashKey(), chunk);
  const stones: Record<string, string> = Object.create(null);
  for (const [id, t] of plan.keyStore.tombstones) stones[id] = JSON.stringify({ container: t.container, on: t.on });
  for (const chunk of chunkFields(stones)) await client.hset(tombstonesKey(), chunk);
  for (const [name, value] of plan.keyStore.beside) await client.set(besideKey(name as (typeof BESIDE_KEYS)[number]), value);

  // Read back through the same code the export uses, so "identical" means
  // "a fresh export of the target would reproduce this archive".
  const expected = plan.records.map(comparable);
  const actual: string[] = [];
  let footerSeen = false;
  for await (const line of exportLines(client)) {
    const parsed = JSON.parse(line);
    if ('nya_export' in parsed) continue;
    if (parsed.end === true) {
      footerSeen = true;
      if (parsed.unsupported.length > 0) throw new Error('Read-back found keys of an unsupported type.');
      continue;
    }
    actual.push(comparable(parsed));
  }
  if (!footerSeen) throw new Error('Read-back did not complete.');

  // Export sorts by key; the archive was sorted the same way when taken, but
  // sort both rather than trust that.
  expected.sort();
  actual.sort();
  if (expected.length !== actual.length || expected.some((e, i) => e !== actual[i])) {
    const missing = expected.filter((e) => !actual.includes(e)).length;
    const extra = actual.filter((a) => !expected.includes(a)).length;
    throw new Error(
      `Read-back does not match the archive (${missing} records missing or different, ${extra} unexpected). The target is in an unknown state; restore from the pre-restore export.`
    );
  }
  const keysBack = comparableKeyStore(await readLiveKeyStore(client));
  const keysExpected = comparableKeyStore(plan.keyStore);
  if (keysBack.length !== keysExpected.length || keysBack.some((k, i) => k !== keysExpected[i])) {
    throw new Error('Read-back of the key store does not match what was restored. The target is in an unknown state; restore from the pre-restore pair.');
  }

  return { written: plan.records.length, deleted: existing.length, keys: plan.keyStore.keys.size, plan };
}
