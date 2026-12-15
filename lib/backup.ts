// lib/backup.ts
//
// The nightly off-site copy: the same archive as /api/ops/export
// (lib/export.ts), written to object storage by a cron, read back and checked,
// and old copies pruned. Without it the only copy outside the database is
// whatever export was last downloaded by hand.
//
// The archive keeps every value as stored (lib/export.ts rule 1): what is
// encrypted stays ciphertext, unreadable without MASTER_KEY and
// PLAID_ENCRYPTION_KEY, which are not in it. Not everything is encrypted:
// dates, account and transaction ids, bank names and the merchant names a
// person renamed are plain text in the database, so in the archive too
// (docs/operations.md). It is financial data either way, so the store is
// private: a blob is read only with the store's token, never by its bare URL.
//
// One archive per environment per run, holding every container (a restore
// replaces the environment; see lib/restore.ts). Named by the time it was
// taken, so names sort by age and never collide, and `.f2` for format 2, so an
// archive the release before writes (format 1, with the key store inside) is
// told apart by its name.
//
// THE KEYS GO APART (docs/operations.md, "Per-container data keys"). A data
// archive of format 2 leaves the key store out; each run then writes a key
// archive (lib/key-archive.ts), checks it, and keeps seven generations. A run
// that can't write and check its key archive fails, its data archive kept.
// Before that, once the copy reads back, the same run notes in each
// container's map entry the time of an archive that holds one of its values
// under k0 or an environment key (`shared_in`), read from the headers alone,
// and clears its `moved`; and, from the folder's listing, the time of the
// newest format-1 archive the release before took after the container's key
// was made (`key_in`: a rollback's, which holds the key itself), clearing
// `moved` too.
//
// Each run records its outcome (backups:status, environment-wide), and the
// dashboard says so when the last run failed or none has succeeded for two
// days (backupProblem): Vercel doesn't send an alert for a failed cron, and a
// stalled snapshot once went unnoticed for three weeks.
//
// Nothing is pruned unless this run's copy was read back intact, and the
// newest MIN_KEPT copies are always kept, whatever their age: a clock or
// retention mistake can never leave the store empty.
//
// Every step has a time limit (STEP_LIMITS_MS). Neither Vercel Blob nor Upstash
// times out a request on its own, and Vercel ends the function at maxDuration
// without running anything after, so one call that never answered used to
// leave a copy uploaded, nothing pruned, no outcome recorded, and only "Task
// timed out" in the log. A step over its limit is now an ordinary failure that
// names the step. Within a step, a listing, a delete or a read that stalls is
// sent again on a new request (lib/blob-attempts.ts), so one quiet connection
// no longer uses up the whole step.

import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import { verifyArchive } from './restore';
import { exportLines, type ExportClient } from './export';
import { envPrefix, kEnv, redis, rawRedis } from './storage';
import { rewriteAfterDeletion, writeKeyArchive, type KeyArchiveResult, type KeysLock, type KeysPending } from './key-archive';
import { containersUnderSharedKeys, keyIdsByContainer, namedKeyIds } from './archive-scan';
import { MasterKeyError, masterKeyConfigured, readContainerEntries, readKeyRecords, updateContainerEntry, ContainerKeyError } from './crypto';
import { retryStalled } from './blob-attempts';

/** What a backup needs from object storage. Vercel Blob in production
 *  (vercelBlobStore); tests pass one kept in memory. Each call is given a
 *  signal that aborts when its step runs out of time. */
export type BackupStore = {
  /** `cacheMaxAgeSeconds`: how long a cache may serve it, for a file that
   *  must stop being served soon after it is deleted (a key archive).
   *  `overwrite`: replace a file already at that name (otherwise refused): for
   *  a backup's upload sent again, whose first may have landed. */
  put(pathname: string, body: string, signal?: AbortSignal, opts?: { cacheMaxAgeSeconds?: number; overwrite?: boolean }): Promise<void>;
  /** The blob's text, or null if it isn't there. */
  get(pathname: string, signal?: AbortSignal): Promise<string | null>;
  list(prefix: string, signal?: AbortSignal): Promise<{ pathname: string; uploadedAt: Date }[]>;
  del(pathnames: string[], signal?: AbortSignal): Promise<void>;
};

export const DEFAULT_KEEP_DAYS = 30;
export const MIN_KEPT = 7;

/**
 * How long each step may take, in milliseconds. The longest path (export,
 * upload, read-back, the count, list, the key archive, prune) adds up to
 * 240s, a minute under the route's maxDuration of 300s, so a failure is still
 * recorded before Vercel ends the function. `discard` takes the place of the
 * rest when the read-back is wrong. A 1 MB archive takes seconds; these are
 * for a call that never answers.
 */
export const STEP_LIMITS_MS = {
  export: 75_000,
  upload: 35_000,
  'read-back': 35_000,
  keys: 40_000,
  count: 15_000,
  list: 20_000,
  prune: 20_000,
  discard: 20_000,
} as const;

export type BackupStep = keyof typeof STEP_LIMITS_MS;

export type BackupOptions = {
  /** Told how long each step took as it finishes, so the log shows where the
   *  time went even when a later step fails. */
  onStep?: (step: BackupStep, ms: number) => void;
  /** Told as each step starts, so the run log says where a run that never
   *  ended got to (runNightlyBackup). */
  onStepStart?: (step: BackupStep) => void;
  /** Tests shorten these. */
  limits?: Partial<Record<BackupStep, number>>;
  /** How long to wait for the key archives' lock (lib/key-archive.ts). */
  keysLockWaitMs?: number;
  /** When the run must be over (ms since the epoch): each step's limit is cut
   *  to whole seconds left before it, and a step with less than one left fails
   *  before it starts. So an attempt tried again late in a run still ends, and
   *  is recorded, before Vercel ends the function (runNightlyBackup). */
  deadline?: number;
  /** Leave a copy that didn't read back as written for the caller to delete
   *  (BackupProgress.bad), as runNightlyBackup does: its next attempt uploads
   *  over it, and a delete sent before that could land after it and take the
   *  good copy. */
  keepBadCopy?: boolean;
};

/**
 * Runs one step against its time limit. Over the limit, the step's signal is
 * aborted (cancelling the request where the client honours it) and the step
 * fails at once, whether or not the call ever settles. "Took longer" covers
 * both a call that never answered and one the SDK kept retrying: Vercel Blob
 * retries 5xx and network errors up to 10 times with a doubling backoff.
 */
async function step<T>(name: BackupStep, opts: BackupOptions, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  let limit = opts.limits?.[name] ?? STEP_LIMITS_MS[name];
  if (opts.deadline !== undefined) {
    const left = Math.floor((opts.deadline - Date.now()) / 1000) * 1000;
    if (left < 1000) throw new Error(`The backup ran out of time before its ${name} step`);
    limit = Math.min(limit, left);
  }
  const started = Date.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Aborted with no reason on purpose: Vercel Blob stops only on the
      // default AbortError, and retries any other error (a reason passed here
      // is what the fetch rejects with), carrying on for many minutes.
      controller.abort();
      reject(new Error(`The backup's ${name} step took longer than ${limit / 1000}s`));
    }, limit);
  });
  let result: T;
  try {
    result = await Promise.race([run(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
  try {
    opts.onStep?.(name, Date.now() - started);
  } catch {
    // Only reporting: a step that finished must not fail because of it.
  }
  return result;
}

/** BACKUP_KEEP_DAYS, validated: a typo must not prune everything. */
export function keepDays(): number {
  const raw = process.env.BACKUP_KEEP_DAYS;
  if (!raw) return DEFAULT_KEEP_DAYS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`BACKUP_KEEP_DAYS must be a whole number of days, 1 or more (got ${JSON.stringify(raw)})`);
  return n;
}

/**
 * How long the nightly backups can keep a copy of data deleted now, for the
 * receipt an account deletion shows (lib/deletion-receipt.ts).
 *
 * Every copy taken before the deletion still holds the data, the newest no
 * later than the deletion itself. A copy is pruned by the first successful run
 * at which it is older than keepDays() and not among the newest MIN_KEPT
 * (runBackup). With one run a night, a copy just short of the limit at one run
 * goes at the next, so the last copy holding the data is gone keepDays() + 1
 * days after the deletion at most, or MIN_KEPT days when that is longer (the
 * newest MIN_KEPT are kept whatever their age). That holds only while runs
 * succeed: nothing is pruned on a night that fails, so a receipt says so when
 * backups have stopped (backupProblem).
 *
 * `kept` is false when this deployment has no blob store, so it takes no
 * backups at all. Null when BACKUP_KEEP_DAYS is invalid: then no backup runs
 * (runBackup refuses before anything else), none is pruned either, and no
 * date would be true.
 */
export function backupRetention(): { kept: false } | { kept: true; keep_days: number; min_kept: number; max_days: number } | null {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return { kept: false };
  let days: number;
  try {
    days = keepDays();
  } catch {
    return null;
  }
  return { kept: true, keep_days: days, min_kept: MIN_KEPT, max_days: Math.max(days + 1, MIN_KEPT) };
}

/**
 * DATABASE_BACKUP_DAYS, validated: how many days the database host's own
 * backups keep a copy (Upstash's Daily Backup keeps each for 1 or 3 days; 0,
 * the default, means it is off). Each holds the whole database, key store
 * included, so the pages and the deletion receipt add it to how long a
 * deleted account's copies stay readable. Null when it isn't a whole number
 * of days, 0 or more: then no date that depends on it is true.
 */
export function databaseBackupDays(): number | null {
  const raw = process.env.DATABASE_BACKUP_DAYS;
  if (raw === undefined || raw === '') return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 366 ? n : null;
}

/** Where this environment's backups live in the store. */
export function backupFolder(): string {
  return `backups/${envPrefix().replace(/:$/, '')}/`;
}

export type BackupResult = {
  pathname: string;
  bytes: number;
  keys: number;
  pruned: string[];
  /** The key archive this run wrote, and what it rewrote and pruned. */
  key_archive: KeyArchiveResult;
  /** Containers noted as having a value under a shared key in this archive. */
  shared_in: string[];
  /** Containers noted as held, with their key, by an archive the release
   *  before took (a rollback). */
  rollback_noted: string[];
};

/** A data archive's name: format 2's carry `.f2`. */
const DATA_ARCHIVE = /nya-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(\.f2)?\.ndjson$/;

/** When a data archive was taken, from its name, as an ISO time, and whether
 *  the release before wrote it (format 1). Null for a name that isn't one. */
export function dataArchiveName(pathname: string): { taken: string; format1: boolean } | null {
  const m = DATA_ARCHIVE.exec(pathname);
  if (!m) return null;
  const [date, time] = m[1].split('T');
  const [h, mi, s, ms] = time.slice(0, -1).split('-');
  return { taken: `${date}T${h}:${mi}:${s}.${ms}Z`, format1: m[2] === undefined };
}

/**
 * Notes, in each container's map entry, that this archive holds one of its
 * values under k0 or an environment key: `shared_in` set to when it was
 * taken, `moved` cleared, so the migration pass walks it again. From the
 * values' headers alone. Answers the containers noted.
 */
async function noteSharedKeys(records: Awaited<ReturnType<typeof verifyArchive>>['records'], takenAt: Date): Promise<string[]> {
  const keyRecords = await readKeyRecords();
  const owner = (id: string): string | null | undefined => {
    const r = keyRecords.get(id);
    if (r === undefined || r instanceof MasterKeyError) return undefined;
    return r.container ?? null;
  };
  const shared = containersUnderSharedKeys(keyIdsByContainer(records), owner);
  const at = takenAt.toISOString();
  const noted: string[] = [];
  for (const c of shared) {
    const e = await updateContainerEntry(c, (cur) =>
      cur && 'key' in cur && (cur.moved !== undefined || cur.shared_in !== at) ? { key: cur.key, since: cur.since, shared_in: at, ...(cur.key_in !== undefined ? { key_in: cur.key_in } : {}) } : null
    );
    if (e && 'key' in e && e.shared_in === at) noted.push(c);
  }
  return noted;
}

/** When each format-1 archive in a listing of the backup folder was taken
 *  (the release before's, holding the whole key store), oldest first. */
export function format1Archives(listed: { pathname: string }[]): string[] {
  return listed
    .map((b) => dataArchiveName(b.pathname))
    .filter((n): n is { taken: string; format1: boolean } => n !== null && n.format1)
    .map((n) => n.taken)
    .sort();
}

/** The newest of these format-1 archive times taken after a key was made
 *  (`since`), or undefined: the archive that holds that key itself. */
export function newestHoldingKey(format1: string[], since: string): string | undefined {
  return format1.filter((t) => Date.parse(t) > Date.parse(since)).at(-1);
}

/**
 * Notes a rollback, seen in the store's own listing: a format-1 archive (the
 * release before's, holding the whole key store) taken after a container's
 * key was made holds that key. Its time goes in `key_in` (if later than what
 * is there) and `moved` is cleared, since the release before may have written
 * the container's values under a shared key meanwhile.
 */
async function noteRollbacks(listed: { pathname: string }[]): Promise<string[]> {
  const format1 = format1Archives(listed);
  if (format1.length === 0) return [];
  const noted: string[] = [];
  for (const [container, entry] of await readContainerEntries()) {
    if (entry instanceof ContainerKeyError || !('key' in entry)) continue;
    const newest = newestHoldingKey(format1, entry.since);
    if (!newest || (entry.key_in !== undefined && Date.parse(entry.key_in) >= Date.parse(newest))) continue;
    const e = await updateContainerEntry(container, (cur) =>
      cur && 'key' in cur && (cur.key_in === undefined || Date.parse(cur.key_in) < Date.parse(newest))
        ? { key: cur.key, since: cur.since, ...(cur.shared_in !== undefined ? { shared_in: cur.shared_in } : {}), key_in: newest }
        : null
    );
    if (e && 'key' in e && e.key_in === newest) noted.push(container);
  }
  return noted;
}

/**
 * When each format-1 archive in the backup folder was taken (format1Archives),
 * for a deletion's receipt, which must not wait for the nightly run to have
 * noted a rollback: one listing, within `limitMs`. Null when it can't be
 * listed in that time. Never throws.
 */
export async function listFormat1Archives(store: BackupStore, limitMs = 5_000): Promise<string[] | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`took longer than ${limitMs / 1000}s`));
      }, limitMs);
    });
    return format1Archives(await Promise.race([store.list(backupFolder(), controller.signal), timeout]));
  } catch (err) {
    console.error('Backups: the folder could not be listed for a deletion receipt, so it says what it couldn\'t check.', err instanceof Error ? err.message : typeof err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How far a run's attempts have got (runNightlyBackup): an attempt after one
 * that failed is given the same object and carries on from the step that
 * failed, with the same archive under the same name, so nothing that finished
 * is done again. Each field is set once its step has finished.
 */
export type BackupProgress = {
  /** The step running, or the one that failed. */
  step?: BackupStep;
  exported?: { body: string; records: Awaited<ReturnType<typeof verifyArchive>>['records'] };
  /** An upload was sent. One sent again may find the first's file there (it
   *  can land and its answer be lost), so it replaces it: the name is this
   *  run's own. */
  sent?: boolean;
  /** The upload finished, so an attempt after a read-back that failed reads
   *  back again without uploading. Cleared when the copy didn't read back as
   *  written: it is uploaded again, over the bad one. */
  uploaded?: boolean;
  /** A copy that didn't read back as written, not yet replaced by one that
   *  did: deleted if the run gives up (BackupOptions.keepBadCopy). */
  bad?: string;
  /** The copy read back as written. */
  verified?: boolean;
  shared?: string[];
  listed?: { existing: { pathname: string; uploadedAt: Date }[]; rollbacks: string[] };
  keyArchive?: KeyArchiveResult;
};

export async function runBackup(
  client: ExportClient,
  store: BackupStore,
  now: Date = new Date(),
  opts: BackupOptions = {},
  progress: BackupProgress = {}
): Promise<BackupResult> {
  const days = keepDays(); // before anything is written: a bad setting fails loudly first
  const at = <T>(name: BackupStep, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    progress.step = name;
    opts.onStepStart?.(name);
    return step(name, opts, run);
  };
  progress.exported ??= await at('export', async () => {
    const parts: string[] = [];
    for await (const line of exportLines(client, now)) parts.push(line);
    const body = parts.join('');
    // Checked before upload too: an archive restore would refuse is not a backup.
    return { body, records: verifyArchive(body).records };
  });
  const { body, records } = progress.exported;

  const pathname = `${backupFolder()}nya-${now.toISOString().replace(/[:.]/g, '-')}.f2.ndjson`;
  if (!progress.verified) {
    if (!progress.uploaded) {
      const overwrite = progress.sent === true;
      progress.sent = true;
      await at('upload', (signal) => store.put(pathname, body, signal, overwrite ? { overwrite } : undefined));
      progress.uploaded = true;
    }

    // Read back: what counts is what the store will hand over on the bad day. A
    // read-back that runs out of time leaves the copy in place, unverified: it is
    // most likely fine, and nothing is pruned on the strength of it.
    const stored = await at('read-back', (signal) => store.get(pathname, signal));
    if (stored !== body) {
      progress.uploaded = false;
      progress.bad = pathname;
      if (!opts.keepBadCopy) {
        await at('discard', (signal) => store.del([pathname], signal)).catch(() => {});
        progress.step = 'read-back';
      }
      throw new Error(`The backup ${pathname} did not read back as written`);
    }
    delete progress.bad;
    progress.verified = true;
  }

  // The count, while the copy is known good: it is kept whatever follows.
  progress.shared ??= await at('count', () => noteSharedKeys(records, now));

  // The folder's listing: what is kept, for the key archive and the prune,
  // and any archive the release before took (a rollback), noted from it.
  progress.listed ??= await at('list', async (signal) => {
    const existing = await store.list(backupFolder(), signal);
    return { existing, rollbacks: await noteRollbacks(existing) };
  });
  const { existing, rollbacks } = progress.listed;
  const kept = [now.toISOString(), ...existing.map((b) => dataArchiveName(b.pathname)?.taken).filter((t): t is string => t !== undefined)];

  // The key archive, checked against what tonight's values name and what the
  // data archives kept may need. A run that can't write and check it fails
  // here: its data archive is kept, and nothing is pruned.
  const named = namedKeyIds(keyIdsByContainer(records));
  const maxDays = Math.max(days + 1, MIN_KEPT);
  progress.keyArchive ??= await at('keys', (signal) =>
    writeKeyArchive(client, store, keysLock, { takenAt: now, named, kept, maxDays, signal, ...(opts.keysLockWaitMs !== undefined ? { lockWaitMs: opts.keysLockWaitMs } : {}) })
  );

  const cutoff = now.getTime() - days * 86_400_000;
  const pruned = [...existing]
    .sort((a, b) => (a.pathname < b.pathname ? 1 : -1)) // newest first
    .slice(MIN_KEPT)
    .filter((b) => b.pathname !== pathname && b.uploadedAt.getTime() < cutoff)
    .map((b) => b.pathname);
  // Deleting is the same sent twice, so a prune tried again just sends it again.
  if (pruned.length > 0) await at('prune', (signal) => store.del(pruned, signal));

  return { pathname, bytes: Buffer.byteLength(body), keys: records.length, pruned, key_archive: progress.keyArchive, shared_in: progress.shared, rollback_noted: rollbacks };
}

/**
 * GETs a URL with node's own http(s) client. It sends `accept-encoding:
 * identity` itself and refuses any other encoding, because unlike fetch this
 * client doesn't decompress: a compressed body compared with the archive would
 * look like a bad copy, and a bad copy is deleted.
 */
export function nodeText(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<string> {
  const get = url.startsWith('https:') ? httpsGet : httpGet;
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { ...headers, 'accept-encoding': 'identity' }, signal }, (res) => {
      const encoding = res.headers['content-encoding'];
      if (res.statusCode !== 200 || (encoding && encoding !== 'identity')) {
        res.resume();
        reject(new Error(res.statusCode !== 200 ? `status ${res.statusCode}` : `unexpected content-encoding ${encoding}`));
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(new TextDecoder().decode(Buffer.concat(chunks))));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/** What reads a blob's URL back: node's own client in production, a stand-in
 *  in tests. */
export type ReadUrl = (url: string, headers: Record<string, string>, signal: AbortSignal) => Promise<string>;

/** Vercel Blob, private, with the token Vercel sets when a store is connected
 *  to the project (BLOB_READ_WRITE_TOKEN). Null when there isn't one. */
/** `onResend`: told each time a call is sent again on a new request
 *  (lib/blob-attempts.ts), so a run can say how many were (its run log). */
export async function vercelBlobStore(readUrl: ReadUrl = nodeText, hooks: { onResend?: () => void } = {}): Promise<BackupStore | null> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return null;
  const blob = await import('@vercel/blob');
  const again = <T>(what: string, signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>) => retryStalled(what, signal, run, undefined, hooks.onResend);
  return {
    async put(pathname, body, signal, opts) {
      await blob.put(pathname, body, {
        abortSignal: signal,
        access: 'private',
        contentType: 'application/x-ndjson',
        addRandomSuffix: false,
        allowOverwrite: opts?.overwrite === true,
        // Large bodies go up in parts, each retried on its own.
        multipart: body.length > 8 * 1024 * 1024,
        ...(opts?.cacheMaxAgeSeconds !== undefined ? { cacheControlMaxAge: opts.cacheMaxAgeSeconds } : {}),
      });
    },
    async get(pathname, signal) {
      // The SDK finds the blob (null when it isn't there) and gives its URL, but
      // its body is not what is read. In the deployed function the body of the
      // SDK's read never delivered a byte, for any blob, while the response
      // arrived at once: the SDK reads through fetch, and Next patches fetch in
      // route handlers. The same URL read with node's own client returns the
      // whole archive in under a second (as does Next's unpatched fetch), so
      // that is what is compared.
      // The lookup and the read together, sent again if they stall
      // (lib/blob-attempts.ts).
      return again('a read', signal, async (s) => {
        const res = await blob.get(pathname, { access: 'private', useCache: false, abortSignal: s });
        if (!res || res.statusCode !== 200) return null;
        res.stream.cancel().catch(() => {});
        const url = new URL(res.blob.url);
        // The token goes to Vercel Blob and nowhere else.
        if (!url.hostname.endsWith('.blob.vercel-storage.com')) throw new Error(`The backup's read-back was pointed at ${url.hostname}, which is not Vercel Blob`);
        // As the SDK's own read does, so what comes back is from the store, not a cache.
        url.searchParams.set('cache', '0');
        return readUrl(url.toString(), { authorization: `Bearer ${token}` }, s);
      });
    },
    async list(prefix, signal) {
      const out: { pathname: string; uploadedAt: Date }[] = [];
      let cursor: string | undefined;
      do {
        const page = await again('a listing', signal, (s) => blob.list({ prefix, cursor, abortSignal: s }));
        for (const b of page.blobs) out.push({ pathname: b.pathname, uploadedAt: new Date(b.uploadedAt) });
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out;
    },
    async del(pathnames, signal) {
      if (pathnames.length > 0) await again('a delete', signal, (s) => blob.del(pathnames, { abortSignal: s }));
    },
  };
}

// The key archives' lock and the marker a deletion leaves (lib/key-archive.ts
// KeysLock), beside the backups' own record.

const KEYS_LOCK = () => kEnv('backups:keys-lock');
const KEYS_PENDING = () => kEnv('backups:keys-pending');

/** How long the key archives' lock is held at most. The nightly run's key
 *  archive step and a deletion's rewrite each finish well inside it. */
export const KEYS_LOCK_MS = 120_000;

/** Deletes a key only while it holds exactly ARGV[1]: the lock's release,
 *  and the marker's clearing. The same script as the snapshot's lock
 *  (lib/snapshot-job.ts), and named the same. */
export const DELETE_IF_HOLDS = `-- nya:release-lock
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

const isIsoTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** The marker as stored, exactly, or null; and what it says, unless it can't
 *  be read. */
async function readMarker(): Promise<{ raw: string; pending: KeysPending | null } | null> {
  const raw = await rawRedis().get(KEYS_PENDING());
  if (raw === null || raw === undefined) return null;
  const text = String(raw);
  let p: { since?: unknown; containers?: unknown } | null;
  try {
    p = JSON.parse(text);
  } catch {
    p = null;
  }
  const readable = !!p && typeof p === 'object' && isIsoTime(p.since) && Array.isArray(p.containers) && p.containers.every((c) => typeof c === 'string');
  return { raw: text, pending: readable ? { since: p!.since as string, containers: p!.containers as string[] } : null };
}

async function readPending(): Promise<KeysPending | null> {
  const m = await readMarker();
  if (m === null) return null;
  // One that can't be read still says a rewrite is owed.
  return m.pending ?? { since: new Date(0).toISOString(), containers: [], unreadable: true };
}

export const keysLock: KeysLock = {
  async take(waitMs) {
    const token = crypto.randomUUID();
    const until = Date.now() + waitMs;
    for (;;) {
      if (await redis().set(KEYS_LOCK(), token, { nx: true, px: KEYS_LOCK_MS })) return token;
      if (Date.now() >= until) return null;
      await new Promise((r) => setTimeout(r, Math.min(500, Math.max(0, until - Date.now()))));
    }
  },
  async release(token) {
    try {
      await redis().eval(DELETE_IF_HOLDS, [KEYS_LOCK()], [token]);
    } catch (err) {
      console.error('Key archives: the lock could not be released; it will expire.', err instanceof Error ? err.name : typeof err);
    }
  },
  readPending,
  async markPending(container, now) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await readPending();
      const since = cur && !cur.unreadable ? cur.since : now.toISOString();
      const next: KeysPending = { since, containers: [...new Set([...(cur?.containers ?? []), container])].sort() };
      await redis().set(KEYS_PENDING(), JSON.stringify(next));
      if ((await readPending())?.containers.includes(container)) return;
    }
  },
  async clearPendingIf(seen) {
    // Deleted only if it still says what was read (one that couldn't be read,
    // if it still can't: the run that read it rewrote everything all the
    // same), and only while it is the same text, so a marker a deletion
    // writes meanwhile stays.
    const m = await readMarker();
    if (m === null) return;
    const same = m.pending === null ? seen.unreadable === true : !seen.unreadable && m.pending.since === seen.since && JSON.stringify(m.pending.containers) === JSON.stringify(seen.containers);
    if (same) await redis().eval(DELETE_IF_HOLDS, [KEYS_PENDING()], [m.raw]);
  },
};

/** Whether a deletion left the key archives for the nightly run, and since
 *  when: for the status. */
export async function keysPending(): Promise<KeysPending | null> {
  return readPending();
}

/**
 * A deletion's last step (lib/account-deletion.ts): every kept key archive
 * rewritten without the keys just destroyed, or left for the next nightly
 * run (lib/key-archive.ts rewriteAfterDeletion). Never throws.
 */
export function rewriteKeyArchivesAfterDeletion(
  store: BackupStore | null,
  container: string,
  opts: { now?: Date; limitMs?: number; lockWaitMs?: number } = {}
): ReturnType<typeof rewriteAfterDeletion> {
  return rewriteAfterDeletion(store, rawRedis() as unknown as Parameters<typeof rewriteAfterDeletion>[1], keysLock, container, opts);
}

const STATUS = () => kEnv('backups:status');

/** The backups' record's key, for the operator restore, which deletes it
 *  first (lib/restore.ts restoreArchive; see backupRecordExists). */
export const backupStatusKey = STATUS;

type Status = { last_ok: string | null; last_failed: string | null; reason: string | null; attachments?: unknown };

async function readStatus(): Promise<Status | null> {
  const raw = await redis().get<unknown>(STATUS());
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return parsed && typeof parsed === 'object' ? (parsed as Status) : null;
}

/** One read of the backups' record, for a caller that asks both backupNotice
 *  and attachmentSweepProblem at once: each takes it as its own read. Never
 *  rejects unhandled; each caller still answers a failed read its own way. */
export type BackupRecordRead = Promise<Status | null>;
export function readBackupRecord(): BackupRecordRead {
  const read = readStatus();
  read.catch(() => {});
  return read;
}

/** How long recording an outcome may take. Upstash sets no timeout, and this
 *  runs in the minute the step limits leave before maxDuration. */
export const RECORD_LIMIT_MS = 15_000;

/** Records a run's outcome. Best effort: never what fails a backup, and given
 *  up on after `limitMs` rather than left to run into maxDuration. */
export async function recordOutcome(
  outcome: { ok: true } | { ok: false; reason: string },
  now: Date = new Date(),
  limitMs: number = RECORD_LIMIT_MS
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const write = async () => {
      const prev = await readStatus();
      // The receipts sweep's own record rides along unchanged (below).
      const kept = prev?.attachments !== undefined ? { attachments: prev.attachments } : {};
      const next: Status = outcome.ok
        ? { last_ok: now.toISOString(), last_failed: null, reason: null, ...kept }
        : { last_ok: prev?.last_ok ?? null, last_failed: now.toISOString(), reason: outcome.reason.slice(0, 200), ...kept };
      await redis().set(STATUS(), JSON.stringify(next));
    };
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`took longer than ${limitMs / 1000}s`)), limitMs);
    });
    await Promise.race([write(), timeout]);
  } catch (err) {
    console.error('Backup outcome not recorded', err instanceof Error ? err.message : err);
  } finally {
    clearTimeout(timer);
  }
}

// ---- A run, from the cron or from the app ----
//
// The backup and the receipts sweep each run nightly from a cron, and the
// admin can start either again from the Nightly jobs page (app/api/admin/jobs).
// Every run, either way, holds the one run lock (lib/nightly-run-limit.ts).

/** What a run answers its route: the status and the body, as the cron has
 *  always answered (500 with the reason on a failure, so the cron shows red in
 *  Vercel). */
export type RunAnswer = { status: number; body: Record<string, unknown> };

/**
 * How long a run's attempts may take in all, from when the run starts: the
 * routes' maxDuration of 300 s, less recording the outcome (RECORD_LIMIT_MS)
 * and a margin for what comes before and after. A cron that waited for the
 * run lock (lib/nightly-run-limit.ts) takes its wait off.
 */
export const BACKUP_BUDGET_MS = 270_000;

/** The pauses before each attempt after the first: a failure is most often a
 *  call that stalled (lib/blob-attempts.ts), which a new attempt seconds later
 *  gets through. One more attempt each, while the run's time lasts. */
export const RETRY_PAUSES_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000, 60_000];

/** An attempt is started only with this long left: a backup takes seconds. */
export const MIN_ATTEMPT_MS = 30_000;

let retryPauses: readonly number[] = RETRY_PAUSES_MS;
/** Tests shorten the pauses, or take them away (null puts them back). */
export function setRetryPausesForTests(pauses: readonly number[] | null): void {
  retryPauses = pauses ?? RETRY_PAUSES_MS;
}

/**
 * One nightly backup, as the cron runs it (app/api/backup/route.ts explains
 * the order): the read-write token checked, the deleted containers swept once
 * more, the backup, its outcome recorded.
 *
 * A backup that fails is tried again in the same run, after a pause
 * (RETRY_PAUSES_MS), from the step that failed (BackupProgress): the same
 * archive under the same name, uploaded again only when its upload failed or
 * it didn't read back as written (over the bad copy, which is deleted only if
 * the run gives up: a delete can land late). Until one works or the run's time
 * (BACKUP_BUDGET_MS) is nearly up: every attempt's steps are cut to end
 * before it, so the outcome is always recorded. A failure that would fail
 * again (a setting, a key a value names that no archive holds) is tried again
 * all the same, a few times at most, at the step it failed. The outcome says
 * how many attempts it took; the log names each failure and its step.
 */
export async function runNightlyBackup(now: Date = new Date(), opts: { waitedMs?: number; budgetMs?: number; log?: RunLog } = {}): Promise<RunAnswer> {
  const { log } = opts;
  const store = await vercelBlobStore(nodeText, { onResend: () => log?.resend() });
  if (!store) {
    console.error('Backup skipped: no blob store is connected (BLOB_READ_WRITE_TOKEN is not set)');
    await Promise.all([recordOutcome({ ok: false, reason: 'No blob store is connected.' }), log?.end('failed', 'No blob store is connected.')]);
    return { status: 500, body: { error: 'No blob store is connected (BLOB_READ_WRITE_TOKEN is not set).' } };
  }
  // Timed so the headroom under maxDuration shows in the log, step by step as
  // each finishes: when one fails, the lines before it show where time went.
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? BACKUP_BUDGET_MS) - (opts.waitedMs ?? 0);
  const onStep = (step: string, ms: number) => {
    console.log(`Backup ${step} took ${(ms / 1000).toFixed(1)}s`);
    log?.step(step, ms);
  };
  const onStepStart = (step: string) => log?.phase(step);
  try {
    log?.phase('sweep of deleted accounts');
    // Loaded here: lib/account-deletion.ts imports this module.
    const { sweepDestroyedContainers } = await import('./account-deletion');
    const swept = await sweepDestroyedContainers(now);
    if (swept.length > 0) console.log(`Swept ${swept.length} deleted container(s) once more before the backup`);
  } catch (err) {
    console.error('The sweep of deleted containers failed; it runs again tomorrow', err instanceof Error ? err.name : typeof err);
  }
  const failures: string[] = [];
  const progress: BackupProgress = {};
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await runBackup(rawRedis(), store, now, { onStep, onStepStart, deadline, keepBadCopy: true }, progress);
      // Logged before the outcome is recorded, so the line survives even if that
      // write is what stalls.
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(
        'Backup written',
        result.pathname,
        `${result.bytes} bytes`,
        `${result.keys} keys`,
        `${result.pruned.length} pruned`,
        `key archive ${result.key_archive.pathname} (${result.key_archive.keys} keys, ${result.key_archive.carried.length} carried forward, ${result.key_archive.rewritten.length} rewritten, ${result.key_archive.pruned.length} pruned${result.key_archive.dropped.length > 0 ? `, ${result.key_archive.dropped.length} that didn't read back deleted` : ''})`,
        `${result.shared_in.length} container(s) under a shared key`,
        `${seconds}s`,
        ...(attempt > 1 ? [`on attempt ${attempt}`] : [])
      );
      // The run log's end beside the outcome, in the same few seconds.
      await Promise.all([recordOutcome({ ok: true }), log?.end('worked', null)]);
      return { status: 200, body: { ...result, ...(attempt > 1 ? { attempts: attempt, failed_attempts: failures } : {}) } };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      failures.push(reason);
      log?.attempt(progress.step ?? null, reason);
      const pause = retryPauses[attempt - 1];
      const again = pause !== undefined && Date.now() + pause + MIN_ATTEMPT_MS <= deadline;
      const where = progress.step ? ` at its ${progress.step} step` : '';
      console.error(`Backup attempt ${attempt} failed${where}${again ? `; trying again from there in ${pause / 1000}s` : ''}`, reason);
      if (!again) {
        // No attempt follows to upload over a copy that didn't read back, so it
        // goes now.
        const bad = progress.bad;
        if (bad) await step('discard', { onStep, deadline }, (signal) => store.del([bad], signal)).catch(() => {});
        // The count first: the record keeps 200 characters of a reason.
        const said = attempt > 1 ? `After ${attempt} attempts: ${reason}` : reason;
        await Promise.all([recordOutcome({ ok: false, reason: said }), log?.end('failed', said)]);
        return { status: 500, body: { error: said } };
      }
      await new Promise((r) => setTimeout(r, pause));
    }
  }
}

/** What the dashboard says of backups. `none`: they are kept here, and no
 *  run has been recorded at all (a new deployment's first day, the night
 *  after an operator restore, or a run that never gets as far as recording
 *  itself): said, so it can't be silent for good (review nit 22). */
export type BackupProblem = { last_ok: string | null; reason: string | null; none?: true };

/** Something the dashboard should say about backups, or null. Null too when
 *  none has ever run (they aren't set up) and when the status can't be read:
 *  this is a notice, never a reason to fail a page. */
export async function backupProblem(now: Date = new Date()): Promise<BackupProblem | null> {
  let status: Status | null;
  try {
    status = await readStatus();
  } catch {
    return null;
  }
  if (!status) return null;
  return problemOf(status, now);
}

/** What a backups record says is wrong, or null. */
function problemOf(status: Status, now: Date): BackupProblem | null {
  if (status.last_failed) return { last_ok: status.last_ok, reason: status.reason };
  // Two days: the cron runs at 16:00 UTC, so yesterday's copy being the
  // newest is normal for most of the day.
  if (status.last_ok && now.getTime() - Date.parse(status.last_ok) > 2 * 86_400_000) {
    return { last_ok: status.last_ok, reason: null };
  }
  return null;
}

/** What the dashboard says of backups: backupProblem's, and, where backups
 *  are kept, that none has been recorded at all (`none`). From the one read
 *  backupProblem makes. Never throws. */
export async function backupNotice(now: Date = new Date(), record?: BackupRecordRead): Promise<BackupProblem | null> {
  let status: Status | null;
  try {
    status = await (record ?? readStatus());
  } catch {
    return null;
  }
  if (!status) return backupRetention()?.kept ? { last_ok: null, reason: null, none: true } : null;
  return problemOf(status, now);
}

// ---- The nightly sweep of receipts and documents (lib/attachment-sweep.ts) ----
//
// Its outcome, and where it got to, kept inside the backups' own record
// (backups:status, environment-wide, plain text, no ciphertext) as its
// `attachments` field: it cleans up the same private store, and Vercel sends
// no alert for a failed cron either. A field of that record rather than a key
// of its own, since no new key family is built by hand
// (test/storage-boundary.test.ts). Each writer keeps the other's part: the
// backup's recordOutcome carries it over, and the sweep writes only it. The
// two never run at once: every run of either, from its cron or from Run now,
// holds the run lock (takeRunLock), so the read and the write of one never
// meet the other's.

export type AttachmentSweepStatus = {
  last_ok: string | null;
  last_failed: string | null;
  reason: string | null;
  /** The container after which the next run carries on, or null to start
   *  from the first. */
  cursor: string | null;
  /** When the store-wide pass last ran. */
  listed_at: string | null;
  /** The breaker held a pass back (B1): when, and in how many accounts. */
  held?: { at: string; containers: number };
};

/** The sweep's record, or null when none was ever kept (or it can't be
 *  parsed: then the sweep starts from the first account, which only redoes
 *  work). Throws when storage fails. */
export async function readAttachmentSweep(): Promise<AttachmentSweepStatus | null> {
  let status: Status | null;
  try {
    status = await readStatus();
  } catch (err) {
    if (err instanceof SyntaxError) return null;
    throw err;
  }
  return sweepOf(status);
}

/** The sweep's record inside the backups' one, or null. */
function sweepOf(status: Status | null): AttachmentSweepStatus | null {
  const parsed = status?.attachments;
  if (!parsed || typeof parsed !== 'object') return null;
  const s = parsed as Partial<AttachmentSweepStatus>;
  const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
  return {
    last_ok: iso(s.last_ok),
    last_failed: iso(s.last_failed),
    reason: typeof s.reason === 'string' ? s.reason.slice(0, 200) : null,
    cursor: typeof s.cursor === 'string' && s.cursor.length <= 64 ? s.cursor : null,
    listed_at: iso(s.listed_at),
    ...(s.held && typeof s.held === 'object' && iso(s.held.at) && Number.isInteger(s.held.containers) ? { held: { at: s.held.at, containers: s.held.containers } } : {}),
  };
}

/** Whether the backups' record is there at all. An operator restore
 *  (lib/restore.ts) deletes it as its first write, with everything else not
 *  preserved, and never writes it again: the next nightly backup does. So
 *  while backups are kept, its absence says a restore may be running (or
 *  ran since the last backup), and the receipts sweep writes nothing then
 *  (review nit 10). Throws when storage fails. */
export async function backupRecordExists(): Promise<boolean> {
  return (await redis().get<unknown>(STATUS())) !== null;
}

/** Records the sweep's record. Best effort, given up on after RECORD_LIMIT_MS. */
export async function recordAttachmentSweep(status: AttachmentSweepStatus): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`took longer than ${RECORD_LIMIT_MS / 1000}s`)), RECORD_LIMIT_MS);
    });
    const write = async () => {
      let prev: Status | null = null;
      try {
        prev = await readStatus();
      } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
      }
      const next: Status = { last_ok: prev?.last_ok ?? null, last_failed: prev?.last_failed ?? null, reason: prev?.reason ?? null, attachments: status };
      await redis().set(STATUS(), JSON.stringify(next));
    };
    await Promise.race([write(), timeout]);
  } catch (err) {
    console.error('Receipts sweep outcome not recorded', err instanceof Error ? err.message : err);
  } finally {
    clearTimeout(timer);
  }
}

/** `paused`: backups are kept and their record isn't there, so the sweep
 *  writes nothing (lib/attachment-sweep.ts): said, never silent. */
export type AttachmentSweepProblem = { last_ok: string | null; reason: string | null; held: boolean; paused?: true };

/** Something the dashboard should say about the sweep, or null: its last run
 *  failed, its breaker held a pass back in the last week, or none has
 *  succeeded for nine days (it walks every account at least weekly). Null
 *  when it never ran (no files kept here) or the record can't be read: a
 *  notice, never a reason to fail a page. */
export async function attachmentSweepProblem(now: Date = new Date(), record?: BackupRecordRead): Promise<AttachmentSweepProblem | null> {
  let status: Status | null;
  try {
    status = await (record ?? readStatus());
  } catch {
    return null;
  }
  // Paused while the backups' record isn't there (review nit 22), where
  // files can be kept at all (a master key: lib/attachments.ts).
  if (!status) return backupRetention()?.kept && masterKeyConfigured() ? { last_ok: null, reason: null, held: false, paused: true } : null;
  const s = sweepOf(status);
  if (!s) return null;
  if (s.last_failed) return { last_ok: s.last_ok, reason: s.reason, held: false };
  if (s.held && now.getTime() - Date.parse(s.held.at) < 7 * 86_400_000) return { last_ok: s.last_ok, reason: null, held: true };
  if (s.last_ok && now.getTime() - Date.parse(s.last_ok) > 9 * 86_400_000) return { last_ok: s.last_ok, reason: null, held: false };
  return null;
}

// ---- One nightly job at a time ----
//
// The run lock (rules and the cron's wait: lib/nightly-run-limit.ts), beside
// the backups' record: every run of either job, from its cron or from Run now,
// takes it with NX and lets it go when the run ends, worked or failed. Its
// expiry, past the routes' maxDuration of 300 s, frees it only after a run
// Vercel ended before it could. It holds which job, who started it, when, and
// a random token: no account and no person. Never in an archive (lib/export.ts
// leaves the backups: family out).

export type NightlyJob = 'backup' | 'files';

const RUN_LOCK = () => kEnv('backups:job-running');

/** Past the routes' maxDuration of 300 s: a run still going is never freed. */
export const RUN_LOCK_MS = 6 * 60_000;

/** Who holds the run lock: for the page, and for why a run waits. */
export type RunHolder = { job: NightlyJob; by: 'cron' | 'hand'; started: string };

function holderOf(raw: unknown): RunHolder | null {
  if (typeof raw !== 'string') return null;
  let v: { job?: unknown; by?: unknown; started?: unknown } | null;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || (v.job !== 'backup' && v.job !== 'files') || (v.by !== 'cron' && v.by !== 'hand') || !isIsoTime(v.started)) return null;
  return { job: v.job, by: v.by, started: v.started };
}

/** The run going now, or null when none is (or the lock can't be read: a
 *  notice on a page, never a reason to fail it). */
export async function runningNow(): Promise<RunHolder | null> {
  try {
    return holderOf(await rawRedis().get(RUN_LOCK()));
  } catch {
    return null;
  }
}

export type RunLock = { holder: RunHolder; release(): Promise<void> };

/** The lock held as `raw`, which its release deletes only while it still holds. */
function heldLock(holder: RunHolder, raw: string): { lock: RunLock } {
  return {
    lock: {
      holder,
      async release() {
        try {
          await redis().eval(DELETE_IF_HOLDS, [RUN_LOCK()], [raw]);
        } catch (err) {
          console.error('Nightly jobs: the run lock could not be released; it will expire.', err instanceof Error ? err.name : typeof err);
        }
      },
    },
  };
}

/**
 * Takes the run lock for a run of `job`, waiting up to `waitMs` while another
 * run holds it. The lock, or, when it stays held, who holds it (null when that
 * can't be read). Throws when storage fails.
 *
 * A SET can land and its answer be lost: the request ran out of time, or the
 * client sent it again after a network error and the second found the first's
 * value. Either way the lock holds one of the values this call sent, so it is
 * this call's, never another run's that it waits on until it expires.
 */
export async function takeRunLock(job: NightlyJob, by: RunHolder['by'], waitMs = 0): Promise<{ lock: RunLock } | { busy: RunHolder | null }> {
  const until = Date.now() + waitMs;
  const sent: string[] = [];
  const current = () => rawRedis().get(RUN_LOCK()) as Promise<unknown>;
  const ours = (raw: unknown) => (typeof raw === 'string' && sent.includes(raw) ? holderOf(raw) : null);
  for (;;) {
    const holder: RunHolder = { job, by, started: new Date().toISOString() };
    const raw = JSON.stringify({ ...holder, token: crypto.randomUUID() });
    sent.push(raw);
    let set: unknown;
    try {
      set = await redis().set(RUN_LOCK(), raw, { nx: true, px: RUN_LOCK_MS });
    } catch (err) {
      const now = await current().catch(() => null);
      const mine = ours(now);
      if (mine) return heldLock(mine, now as string);
      throw err;
    }
    if (set) return heldLock(holder, raw);
    const now = await current();
    const mine = ours(now);
    if (mine) return heldLock(mine, now as string);
    if (Date.now() >= until) return { busy: holderOf(now) };
    await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(0, until - Date.now()))));
  }
}

// ---- The nightly jobs' run log ----
//
// The last RUN_LOG_CAP runs of either job, for the Nightly jobs page: Vercel
// keeps a function's log about an hour on this plan, and the backups' record
// keeps only each job's last outcome, so a night that failed was usually past
// explaining by the time anyone looked. One hash beside the record, a field
// per run by its id (its start time, then random hex, so ids sort by start):
// written when the run starts (HSETNX, so a start that lands late never covers
// its end), where it has got to as it goes (a field of its own, `<id>:at`,
// sent without waiting, so a late one does no harm), and once when it ends
// (runNightlyBackup beside its outcome, runNightlySweep after its own, and
// lib/nightly-run-limit.ts for a run that threw). Every write is by id, so the
// cron's "Not run" entry, written without the run lock, never meets a run's.
// Best effort and bounded (RUN_LOG_LIMIT_MS): a write that fails or stalls is
// logged and never fails a run. An entry that still says running once the run
// lock would have let it go stopped before it could say how it went: Vercel's
// 300 s limit, or storage it couldn't reach. It holds the job, who started it,
// times, step names and timings, counts and reasons, ids masked (logReason):
// no account and no person. Never in an archive (lib/export.ts leaves the
// backups: family out), and kept by a restore (lib/restore.ts).

const RUN_LOG = () => kEnv('backups:runs');

/** How many runs the log keeps, of both jobs together (Fue, 2026-11-18):
 *  about a month of nights, with room for runs by hand. */
export const RUN_LOG_CAP = 60;

/** How long one write to the log may take. */
export const RUN_LOG_LIMIT_MS = 5_000;

export type RunOutcome = 'running' | 'worked' | 'failed' | 'not-run' | 'paused';

export type RunEntry = {
  job: NightlyJob;
  by: RunHolder['by'];
  started: string;
  ended: string | null;
  outcome: RunOutcome;
  /** Why it failed, didn't run or was paused. */
  reason: string | null;
  /** The backup: each attempt that failed, the step it failed at, and why. */
  attempts?: { step: string | null; reason: string }[];
  /** The backup: each step that finished, of every attempt in order, with
   *  how long it took (ms). */
  steps?: [string, number][];
  /** The backup: Vercel Blob calls sent again on a new request. */
  resends?: number;
  /** The clean-up: its counts (lib/attachment-sweep.ts SweepResult), never an
   *  account. */
  counts?: Record<string, number | boolean>;
};

/** A run as the page shows it. `at`: where a run with no end last said it
 *  was. `silent`: its entry says running, though the run lock would have let
 *  it go (RUN_LOCK_MS): it stopped before it could say how it went. */
export type RunView = RunEntry & { id: string; at: { phase: string; at: string } | null; silent: boolean };

/** A reason as the log keeps it: cut where Upstash names the command (its
 *  arguments can hold stored values), every id masked (a few of the key
 *  store's messages name an account's container), at most 200 characters. */
export function logReason(text: string): string {
  return text
    .split(', command was')[0]
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    .slice(0, 200);
}

/** Runs a write to the log, bounded: a failure or a stall is logged, never
 *  thrown. */
async function boundedLogWrite(what: string, write: () => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`took longer than ${RUN_LOG_LIMIT_MS / 1000}s`)), RUN_LOG_LIMIT_MS);
    });
    await Promise.race([write(), timeout]);
  } catch (err) {
    console.error(`Run log: ${what} not written`, err instanceof Error ? logReason(err.message) : typeof err);
  } finally {
    clearTimeout(timer);
  }
}

const AT = ':at';

/** Keeps the newest RUN_LOG_CAP runs: drops older runs with their `:at`, and
 *  any `:at` whose run is gone. Two at once drop the same fields. */
async function trimRunLog(): Promise<void> {
  const fields = ((await redis().hkeys(RUN_LOG())) ?? []) as string[];
  const runs = fields.filter((f) => !f.endsWith(AT)).sort().reverse();
  const keep = new Set(runs.slice(0, RUN_LOG_CAP));
  const drop = fields.filter((f) => !keep.has(f.endsWith(AT) ? f.slice(0, -AT.length) : f));
  if (drop.length > 0) await redis().hdel(RUN_LOG(), ...drop);
}

const runId = (started: string) => `${started}.${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;

/** A run's entry in the log, kept while it runs: what it finished and what
 *  failed are held here and written once, at its end. */
export type RunLog = {
  readonly id: string;
  /** Says where the run has got to, without waiting for the write. */
  phase(name: string): void;
  step(name: string, ms: number): void;
  attempt(step: string | null, reason: string): void;
  resend(): void;
  /** Ends its entry, once: later calls do nothing. Never throws. */
  end(outcome: 'worked' | 'failed' | 'paused', reason: string | null, counts?: Record<string, number | boolean>): Promise<void>;
  readonly ended: boolean;
};

/**
 * Starts a run's entry, once the run holds the run lock (lib/nightly-run-limit.ts
 * runAsCron, app/api/admin/jobs), and drops the oldest past RUN_LOG_CAP.
 * Never throws: a log that can't be written leaves the run as it was.
 */
export async function startRun(job: NightlyJob, by: RunHolder['by'], now: Date = new Date()): Promise<RunLog> {
  const started = now.toISOString();
  const id = runId(started);
  const entry: RunEntry = { job, by, started, ended: null, outcome: 'running', reason: null };
  const steps: [string, number][] = [];
  const attempts: { step: string | null; reason: string }[] = [];
  let resends = 0;
  let ended = false;
  await boundedLogWrite('the start of a run', async () => {
    await redis().hsetnx(RUN_LOG(), id, JSON.stringify(entry));
    await trimRunLog();
  });
  return {
    id,
    get ended() {
      return ended;
    },
    phase(name) {
      if (ended) return;
      redis()
        .hset(RUN_LOG(), { [`${id}${AT}`]: JSON.stringify({ phase: name, at: new Date().toISOString() }) })
        .catch(() => {});
    },
    step(name, ms) {
      steps.push([name, Math.round(ms)]);
    },
    attempt(step, reason) {
      attempts.push({ step, reason: logReason(reason) });
    },
    resend() {
      resends++;
    },
    async end(outcome, reason, counts) {
      if (ended) return;
      ended = true;
      const done: RunEntry = {
        ...entry,
        ended: new Date().toISOString(),
        outcome,
        reason: reason === null ? null : logReason(reason),
        ...(attempts.length > 0 ? { attempts } : {}),
        ...(steps.length > 0 ? { steps } : {}),
        ...(resends > 0 ? { resends } : {}),
        ...(counts ? { counts } : {}),
      };
      await boundedLogWrite('the end of a run', async () => {
        await redis().hset(RUN_LOG(), { [id]: JSON.stringify(done) });
        await redis().hdel(RUN_LOG(), `${id}${AT}`);
      });
    },
  };
}

/** Logs a cron's run that didn't happen: another run was still going, or the
 *  run lock couldn't be taken (lib/nightly-run-limit.ts runAsCron). Never
 *  throws. */
export async function logNotRun(job: NightlyJob, reason: string, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  const entry: RunEntry = { job, by: 'cron', started: at, ended: at, outcome: 'not-run', reason: logReason(reason) };
  await boundedLogWrite('a run that didn’t happen', async () => {
    await redis().hset(RUN_LOG(), { [runId(at)]: JSON.stringify(entry) });
    await trimRunLog();
  });
}

const OUTCOMES: readonly RunOutcome[] = ['running', 'worked', 'failed', 'not-run', 'paused'];

/** An entry as stored, or null when it can't be used. Its optional parts are
 *  kept only when they have their shape. */
function entryOf(v: unknown): RunEntry | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const e = v as Record<string, unknown>;
  if ((e.job !== 'backup' && e.job !== 'files') || (e.by !== 'cron' && e.by !== 'hand') || !isIsoTime(e.started)) return null;
  if (!(e.ended === null || isIsoTime(e.ended)) || !OUTCOMES.includes(e.outcome as RunOutcome)) return null;
  if (!(e.reason === null || typeof e.reason === 'string')) return null;
  const attempts = (Array.isArray(e.attempts) ? e.attempts : []).filter(
    (a): a is { step: string | null; reason: string } => !!a && typeof a === 'object' && (a.step === null || typeof a.step === 'string') && typeof a.reason === 'string'
  );
  const steps = (Array.isArray(e.steps) ? e.steps : []).filter(
    (s): s is [string, number] => Array.isArray(s) && s.length === 2 && typeof s[0] === 'string' && Number.isFinite(s[1])
  );
  const counts = e.counts && typeof e.counts === 'object' && !Array.isArray(e.counts) ? Object.entries(e.counts).filter(([, n]) => typeof n === 'boolean' || Number.isFinite(n)) : [];
  return {
    job: e.job,
    by: e.by,
    started: e.started,
    ended: e.ended,
    outcome: e.outcome as RunOutcome,
    reason: e.reason,
    ...(attempts.length > 0 ? { attempts: attempts.map((a) => ({ step: a.step, reason: a.reason })) } : {}),
    ...(steps.length > 0 ? { steps: steps.map((s): [string, number] => [s[0], s[1]]) } : {}),
    ...(Number.isInteger(e.resends) && (e.resends as number) > 0 ? { resends: e.resends as number } : {}),
    ...(counts.length > 0 ? { counts: Object.fromEntries(counts) as Record<string, number | boolean> } : {}),
  };
}

function phaseOf(v: unknown): { phase: string; at: string } | null {
  if (!v || typeof v !== 'object') return null;
  const p = v as Record<string, unknown>;
  return typeof p.phase === 'string' && isIsoTime(p.at) ? { phase: p.phase.slice(0, 60), at: p.at } : null;
}

/** The log, newest first, for the Nightly jobs page; null when it can't be
 *  read (the page says so). An entry that can't be used is left out. Read
 *  only there: never by the dashboard, nor while a run holds the lock. */
export async function recentRuns(now: Date = new Date()): Promise<RunView[] | null> {
  let stored: Record<string, unknown>;
  try {
    // Through the deserializing client: the raw one answers HGETALL as Upstash's
    // REST API does, a flat list of fields and values, not an object.
    stored = ((await redis().hgetall<Record<string, unknown>>(RUN_LOG())) ?? {}) as Record<string, unknown>;
  } catch (err) {
    console.error('Run log not read', err instanceof Error ? logReason(err.message) : typeof err);
    return null;
  }
  const parse = (v: unknown): unknown => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  };
  const views: RunView[] = [];
  for (const [id, value] of Object.entries(stored)) {
    if (id.endsWith(AT)) continue;
    const entry = entryOf(parse(value));
    if (!entry) continue;
    const going = entry.outcome === 'running';
    views.push({
      ...entry,
      id,
      at: going ? phaseOf(parse(stored[`${id}${AT}`])) : null,
      silent: going && now.getTime() - Date.parse(entry.started) > RUN_LOCK_MS,
    });
  }
  return views.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(0, RUN_LOG_CAP);
}

// ---- Running a job again by hand ----

/** When each job's cron is scheduled, UTC, as vercel.json says (a test holds
 *  the two to the same). */
export const CRON_SCHEDULES: Record<NightlyJob, { path: string; hour: number; minute: number }> = {
  backup: { path: '/api/backup', hour: 16, minute: 0 },
  files: { path: '/api/attachments/sweep', hour: 17, minute: 30 },
};

/** How long after a job last worked Run now waits before running it again, so
 *  a job that just worked isn't run over and over. A failure never waits. */
export const AGAIN_AFTER_OK_MS = 6 * 60_000;

/**
 * Until when Run now holds off a job because its latest outcome, from its cron
 * or from Run now, is a success less than AGAIN_AFTER_OK_MS old; null when it
 * doesn't. A failure since that success never holds it: it can be run again at
 * once.
 */
export function againAt(record: { last_ok: string | null; last_failed: string | null } | null, now: Date): Date | null {
  const ok = record?.last_ok ? Date.parse(record.last_ok) : NaN;
  if (Number.isNaN(ok)) return null;
  if (record?.last_failed && Date.parse(record.last_failed) >= ok) return null;
  const at = ok + AGAIN_AFTER_OK_MS;
  return at > now.getTime() ? new Date(at) : null;
}

// ---- What the admin's Nightly jobs page shows (app/admin-view/jobs) ----

/** One job as the page shows it: when it runs, its last outcomes, what the
 *  dashboard says of it (null when nothing), and whether it can be run now:
 *  `running_now`, the run going (of either job, since one runs at a time:
 *  lib/nightly-run-limit.ts), `again_at` while it worked a moment ago
 *  (againAt), `runnable` false where a run can't help (no blob store; a
 *  clean-up the breaker held, which would hold again). */
export type JobView = {
  job: NightlyJob;
  hour: number;
  minute: number;
  last_ok: string | null;
  last_failed: string | null;
  reason: string | null;
  problem: BackupProblem | AttachmentSweepProblem | null;
  running_now: RunHolder | null;
  again_at: string | null;
  runnable: boolean;
};

/** Both jobs, as the page shows them. A record that can't be read shows as
 *  no outcome yet: the dashboard's notices say the same. */
export async function nightlyJobs(now: Date = new Date()): Promise<JobView[]> {
  const status = await readStatus().catch(() => null);
  const sweep = sweepOf(status);
  const [backupNow, filesNow, running] = await Promise.all([backupNotice(now), attachmentSweepProblem(now), runningNow()]);
  const kept = backupRetention()?.kept === true;
  const jobs: JobView[] = [
    {
      job: 'backup',
      hour: CRON_SCHEDULES.backup.hour,
      minute: CRON_SCHEDULES.backup.minute,
      last_ok: status?.last_ok ?? null,
      last_failed: status?.last_failed ?? null,
      reason: status?.last_failed ? status.reason : null,
      problem: backupNow,
      running_now: running,
      again_at: againAt(status, now)?.toISOString() ?? null,
      runnable: kept,
    },
    {
      job: 'files',
      hour: CRON_SCHEDULES.files.hour,
      minute: CRON_SCHEDULES.files.minute,
      last_ok: sweep?.last_ok ?? null,
      last_failed: sweep?.last_failed ?? null,
      reason: sweep?.last_failed ? sweep.reason : null,
      problem: filesNow,
      running_now: running,
      again_at: againAt(sweep, now)?.toISOString() ?? null,
      runnable: kept && !filesNow?.held,
    },
  ];
  return jobs;
}
