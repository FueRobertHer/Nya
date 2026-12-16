// In-memory stand-in for the Upstash client, covering just the commands the
// modules under test use. Enough to exercise the real encryption and the real
// merge/retention logic without a network or a live database.

import { afterEach } from 'bun:test';
import { createHash } from 'node:crypto';
import { TEST_USER } from './clerk-mock';

type Hash = Map<string, string>;

/** The commands a test can arm to fail via `failNext`. */
export type FakeCommand =
  | 'get'
  | 'getdel'
  | 'set'
  | 'incr'
  | 'del'
  | 'hset'
  | 'hsetnx'
  | 'hget'
  | 'hdel'
  | 'hkeys'
  | 'hgetall'
  | 'hmget'
  | 'hlen'
  | 'hexists'
  | 'expire'
  | 'scan'
  | 'hscan'
  | 'type'
  | 'strlen'
  | 'rename'
  | 'ttl'
  | 'getrange'
  | 'eval'
  | 'evalRo';

/** Upstash's `set` options used by this codebase: `ex` (lib/cache.ts), and
 *  `nx` with `px` for the rotation lock (lib/crypto.ts). */
type SetOptions = { ex?: number; px?: number; nx?: boolean };

/** Translates a Redis MATCH glob to a RegExp. Only `*` and `?` are supported,
 *  which is everything this codebase's patterns use. */
function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
}

/** What Upstash's default client does to a value on the way out: JSON is
 *  parsed, anything else comes back as the string it was. */
function upstashParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** The key ids of the v2 ciphertexts a stored value holds: the value itself,
 *  or an access token inside an item's JSON (lib/storage.ts StoredItem). */
function keyIdsIn(value: string): string[] {
  const out: string[] = [];
  for (const m of value.matchAll(/(?:^|")v2\.(k[0-9]+-[0-9a-f]{8})\./g)) out.push(m[1]);
  return out;
}

/**
 * A Map that tells its owner of every value written to it, so the fake can
 * hold every write to one rule however the write reaches it (a command or a
 * script).
 */
class Watched extends Map<string, string> {
  private onSet: ((field: string, value: string) => void) | null = null;
  /** The key a hash is watched as, so one moved to another key is watched
   *  again under it. */
  owner: string | undefined;
  watch(onSet: (field: string, value: string) => void, owner?: string): this {
    this.onSet = onSet;
    this.owner = owner;
    return this;
  }
  override set(field: string, value: string): this {
    this.onSet?.(field, value);
    return super.set(field, value);
  }
}

/**
 * The fake's hashes. A hash put in from outside (a test planting a Map, a
 * rename) is copied into a watched one, its fields checked as they go in, so
 * no way of writing escapes the rule. Keep the stored hash, `get(key)`, to
 * change it later: the Map handed in is not kept.
 */
class Hashes extends Map<string, Map<string, string>> {
  private check: ((key: string, field: string, value: string) => void) | null = null;
  watch(check: (key: string, field: string, value: string) => void): this {
    this.check = check;
    return this;
  }
  override set(key: string, h: Map<string, string>): this {
    if (h instanceof Watched && h.owner === key) return super.set(key, h);
    const check = this.check;
    const w = new Watched().watch((field, value) => check?.(key, field, value), key);
    for (const [field, value] of h) w.set(field, value);
    return super.set(key, w);
  }
}

/** The scripts EVAL_RO may run: those that only read. */
const READ_ONLY_SCRIPTS = new Set(['-- nya:owner-container']);

export class FakeRedis {
  /**
   * @param opts.deserialize read values back the way Upstash's default client
   *   does (parsing JSON), instead of as the raw stored strings. Off by
   *   default because most modules store ciphertext, which is not JSON either
   *   way; on for code that stores JSON and must cope with getting it back
   *   parsed, as production does.
   */
  constructor(private readonly opts: { deserialize?: boolean } = {}) {
    // Each test fails on a write that broke the isolation check, even one a
    // best-effort writer caught (checkCiphertext). Registered in the file
    // that makes the fake, as its tests run.
    try {
      afterEach(() => this.failViolations('in this test'));
    } catch {
      // Made where no hook can be registered: reset() still fails them.
    }
  }

  private out(value: string | undefined): any {
    if (value === undefined) return null;
    return this.opts.deserialize ? upstashParse(value) : value;
  }

  /**
   * Every ciphertext written under a container (`test:c:<id>:`) must be under
   * k0, an environment key, or a key whose record names that container: one
   * that names another means a call site was handed the wrong Ctx, which the
   * types can't catch since both are a Ctx (docs/architecture.md, "Per-container
   * data keys"). Checked on every write, across the whole suite, and thrown
   * from it. Each one is recorded too, and fails the test it happened in at
   * its end, so a best-effort writer that catches every error (a cache, a
   * record of a showing) can't swallow one. A test that plants a value under
   * another container's key on purpose turns it off for that write; reset()
   * turns it on again. takeViolations() is for a test of the check itself.
   */
  checkCiphertext = true;

  private violations: string[] = [];

  /** The writes that broke the isolation check since the last call, cleared. */
  takeViolations(): string[] {
    const v = this.violations;
    this.violations = [];
    return v;
  }

  private failViolations(when: string): void {
    const v = this.takeViolations();
    if (v.length > 0) throw new Error(`${v.length} write(s) broke the isolation check ${when}, though something may have caught the error: ${v[0]}`);
  }

  private checkWrite(key: string, field: string | undefined, value: string): void {
    if (!this.checkCiphertext || typeof value !== 'string') return;
    const m = /^test:c:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):/.exec(key);
    if (!m) return;
    for (const keyId of keyIdsIn(value)) {
      const record = this.hashes.get('test:crypto:keys')?.get(keyId);
      if (record === undefined) continue; // a key this store doesn't hold: nothing to tell
      let owner: unknown;
      try {
        owner = JSON.parse(record).container;
      } catch {
        continue;
      }
      if (typeof owner === 'string' && owner !== m[1]) {
        const message = `FakeRedis: a value under ${keyId}, the key of container ${owner}, was written into container ${m[1]} (${key}${field === undefined ? '' : ` field ${field}`}): a call site was handed the wrong Ctx.`;
        this.violations.push(message);
        throw new Error(message);
      }
    }
  }

  strings: Map<string, string> = new Watched().watch((key, value) => this.checkWrite(key, undefined, value));
  hashes: Map<string, Hash> = new Hashes().watch((key, field, value) => this.checkWrite(key, field, value));
  ttls = new Map<string, number>();
  /** Hash fields planted as raw bytes (hsetBytes): the bytes Redis would hold,
   *  beside the text the client reads, while the field still holds that text. */
  private rawFields = new Map<string, Map<string, { text: string; bytes: Uint8Array }>>();
  /** Commands issued since the last reset. Lets a test assert that a path
   *  which should cost nothing actually touches Redis zero times. */
  ops = 0;

  /** Commands armed to throw, and how many more calls each should fail. */
  private failing = new Map<FakeCommand, number>();

  private hash(key: string): Hash {
    if (!this.hashes.has(key)) this.hashes.set(key, new Map());
    return this.hashes.get(key)!;
  }

  /**
   * Plants raw bytes in a hash field, as `redis-cli -x HSET` would: the client
   * reads them decoded as UTF-8, with U+FFFD for any sequence that isn't, as
   * Upstash's client (and Bun's) decodes every answer, while a script sees the
   * bytes themselves (redis.sha1hex hashes those). Not a client command:
   * nothing is counted or can be armed to fail.
   */
  hsetBytes(key: string, field: string, bytes: Uint8Array): void {
    const text = new TextDecoder().decode(bytes);
    this.hash(key).set(field, text);
    let raw = this.rawFields.get(key);
    if (!raw) this.rawFields.set(key, (raw = new Map()));
    raw.set(field, { text, bytes: new Uint8Array(bytes) });
  }

  /** Redis's SHA-1 of a field's stored bytes (redis.sha1hex): of the raw
   *  bytes planted there while the field still holds them, else of its text. */
  storedSha1(key: string, field: string): string | null {
    const value = this.hashes.get(key)?.get(field);
    if (value === undefined) return null;
    const raw = this.rawFields.get(key)?.get(field);
    return createHash('sha1')
      .update(raw && raw.text === value ? raw.bytes : Buffer.from(value, 'utf8'))
      .digest('hex');
  }

  /**
   * Make the next `times` calls to `command` throw, then disarm.
   *
   * Exists because the alternative is swapping in a whole second
   * `storageMock(broken)` (see test/history.test.ts), which fails every command
   * at once. Failure isolation in the snapshot fan-out and the refuse-to-persist
   * path both need one command to fail while the rest still work.
   *
   * `times` matters when a code path issues the same command more than once and
   * swallows the earlier failures itself: lib/transactions.ts reads its
   * blocked marker before it reads the state blob, and deliberately tolerates
   * that first read failing.
   */
  failNext(command: FakeCommand, times = 1): void {
    this.failing.set(command, (this.failing.get(command) ?? 0) + times);
  }

  /**
   * Called before every command (each one in a pipeline, and a script), and
   * may throw to refuse it: for a file that must refuse the calls of work a
   * test left running once that test is over (test/demo-seed.test.ts). A
   * refused command is neither counted in `ops` nor taken as an armed
   * failure. reset() leaves it.
   */
  guard: ((command: FakeCommand) => void) | null = null;

  private gate(command: FakeCommand): void {
    this.guard?.(command);
    this.ops++;
    const remaining = this.failing.get(command) ?? 0;
    if (remaining > 0) {
      if (remaining === 1) this.failing.delete(command);
      else this.failing.set(command, remaining - 1);
      throw new Error(`FakeRedis: armed failure for ${command}`);
    }
  }

  async get<T>(key: string): Promise<T | null> {
    this.gate('get');
    return this.out(this.strings.get(key)) as T | null;
  }

  /**
   * `opts.ex` is RECORDED, not merely tolerated. The previous two-argument
   * signature silently swallowed lib/cache.ts's `{ ex: TTL_SECONDS }`, which is
   * why the cache module's expiry behaviour had never actually been asserted.
   */
  async set(key: string, value: string, opts?: SetOptions): Promise<'OK' | null> {
    this.gate('set');
    // Like Redis: with nx, an existing key is left alone and the answer is null.
    if (opts?.nx && (this.strings.has(key) || this.hashes.has(key))) return null;
    this.strings.set(key, value);
    if (opts?.ex !== undefined) this.ttls.set(key, opts.ex);
    else if (opts?.px !== undefined) this.ttls.set(key, Math.ceil(opts.px / 1000));
    else this.ttls.delete(key);
    return 'OK';
  }

  async getdel<T>(key: string): Promise<T | null> {
    this.gate('getdel');
    const value = this.strings.get(key);
    this.strings.delete(key);
    this.ttls.delete(key);
    return this.out(value) as T | null;
  }

  async incr(key: string): Promise<number> {
    this.gate('incr');
    const next = Number(this.strings.get(key) ?? 0) + 1;
    this.strings.set(key, String(next));
    return next;
  }

  async del(...keys: string[]): Promise<void> {
    this.gate('del');
    for (const key of keys) {
      this.strings.delete(key);
      this.hashes.delete(key);
      this.ttls.delete(key);
    }
  }

  async hset(key: string, fields: Record<string, string>): Promise<void> {
    this.gate('hset');
    const h = this.hash(key);
    for (const [f, v] of Object.entries(fields)) h.set(f, v);
  }
  /** Sets one field only if the hash doesn't have it: 1 if it was set, 0 if
   *  it was there already (lib/sharing.ts, a connection's access log id). */
  async hsetnx(key: string, field: string, value: string): Promise<number> {
    this.gate('hsetnx');
    if (this.hashes.get(key)?.has(field)) return 0;
    this.hash(key).set(field, value);
    return 1;
  }

  async hget<T>(key: string, field: string): Promise<T | null> {
    this.gate('hget');
    return this.out(this.hashes.get(key)?.get(field)) as T | null;
  }

  async hdel(key: string, ...fields: string[]): Promise<void> {
    this.gate('hdel');
    this.hdelNow(key, fields);
  }

  /** HDEL without the gate, for the scripts (a script runs whole or not at
   *  all, so an armed failure never lands halfway through one). */
  private hdelNow(key: string, fields: string[]): void {
    const h = this.hashes.get(key);
    if (!h) return;
    for (const f of fields) h.delete(f);
    // Like Redis: a hash with no fields left no longer exists.
    if (h.size === 0) {
      this.hashes.delete(key);
      this.ttls.delete(key);
    }
  }

  async hkeys(key: string): Promise<string[]> {
    this.gate('hkeys');
    return [...(this.hashes.get(key)?.keys() ?? [])];
  }

  async hgetall<T>(key: string): Promise<T | null> {
    this.gate('hgetall');
    const h = this.hashes.get(key);
    if (!h || h.size === 0) return null; // Upstash returns null, not {}
    return Object.fromEntries([...h].map(([f, v]) => [f, this.out(v)])) as T;
  }

  /** The fields asked for, as Upstash answers HMGET: an object of each
   *  field's value (null for one the hash doesn't have), or null when it has
   *  none of them. */
  async hmget<T>(key: string, ...fields: string[]): Promise<T | null> {
    this.gate('hmget');
    if (fields.length === 0) throw new Error('ERR wrong number of arguments for HMGET');
    const h = this.hashes.get(key);
    if (!fields.some((f) => h?.has(f))) return null;
    return Object.fromEntries(fields.map((f) => [f, this.out(h?.get(f))])) as T;
  }

  /** Fields in a hash; 0 for a missing key. A string there is Redis's
   *  WRONGTYPE, as for strlen. */
  async hlen(key: string): Promise<number> {
    this.gate('hlen');
    if (this.strings.has(key)) throw new Error('WRONGTYPE');
    return this.hashes.get(key)?.size ?? 0;
  }

  /** 1 if the hash has the field, else 0: a number, as Upstash answers. */
  async hexists(key: string, field: string): Promise<number> {
    this.gate('hexists');
    if (this.strings.has(key)) throw new Error('WRONGTYPE');
    return this.hashes.get(key)?.has(field) ? 1 : 0;
  }

  async expire(key: string, seconds: number): Promise<void> {
    this.gate('expire');
    this.ttls.set(key, seconds);
  }

  /** Seconds remaining; -1 when the key exists without one; -2 when there is
   *  no such key. All three are Redis's answers, and the last matters: code
   *  that treats a vanished key differently from a persistent one is otherwise
   *  untestable. */
  async ttl(key: string): Promise<number> {
    this.gate('ttl');
    if (!this.strings.has(key) && !this.hashes.has(key)) return -2;
    return this.ttls.get(key) ?? -1;
  }

  /** Moves a key, replacing any at the destination, keeping its expiry. */
  async rename(from: string, to: string): Promise<'OK'> {
    this.gate('rename');
    return this.renameNow(from, to);
  }

  /** RENAME without the gate, for the scripts. */
  private renameNow(from: string, to: string): 'OK' {
    if (!this.strings.has(from) && !this.hashes.has(from)) throw new Error('ERR no such key');
    this.strings.delete(to);
    this.hashes.delete(to);
    this.ttls.delete(to);
    if (this.strings.has(from)) this.strings.set(to, this.strings.get(from)!);
    else this.hashes.set(to, this.hashes.get(from)!);
    const ttl = this.ttls.get(from);
    if (ttl !== undefined) this.ttls.set(to, ttl);
    this.strings.delete(from);
    this.hashes.delete(from);
    this.ttls.delete(from);
    return 'OK';
  }

  /** Length of a string value; 0 for a missing key, like Redis. */
  async strlen(key: string): Promise<number> {
    this.gate('strlen');
    if (this.hashes.has(key)) throw new Error('WRONGTYPE');
    return this.strings.get(key)?.length ?? 0;
  }

  /** 'string' | 'hash' | 'none'. Needed because the two coexist in one
   *  namespace: history:accounts:est:flat is a plain string while every one of
   *  its siblings is a hash, so anything walking the keyspace has to branch. */
  async type(key: string): Promise<'string' | 'hash' | 'none'> {
    this.gate('type');
    if (this.strings.has(key)) return 'string';
    if (this.hashes.has(key)) return 'hash';
    return 'none';
  }

  /**
   * Cursor-paginated keyspace walk over strings and hashes together.
   *
   * Real SCAN gives no ordering guarantee and may return duplicates; this one
   * is deterministic, which makes tests stable. Do not let a caller come to
   * depend on either property: anything built on this must tolerate the real
   * client's looser contract.
   */
  async scan(
    cursor: number | string,
    opts?: { match?: string; count?: number }
  ): Promise<[string, string[]]> {
    this.gate('scan');
    const all = [...this.strings.keys(), ...this.hashes.keys()];
    const matched = opts?.match
      ? all.filter((key) => globToRegExp(opts.match!).test(key))
      : all;

    const start = Number(cursor) || 0;
    const count = opts?.count ?? 10;
    const page = matched.slice(start, start + count);
    const next = start + count >= matched.length ? '0' : String(start + count);
    return [next, page];
  }

  /**
   * Cursor-paginated walk of one hash, returning Upstash's flat
   * [field, value, field, value, ...] page. Same deterministic caveat as scan.
   */
  async hscan(
    key: string,
    cursor: number | string,
    opts?: { count?: number }
  ): Promise<[string, string[]]> {
    this.gate('hscan');
    const entries = [...(this.hashes.get(key)?.entries() ?? [])];
    const start = Number(cursor) || 0;
    const count = opts?.count ?? 10;
    const page = entries.slice(start, start + count).flat();
    const next = start + count >= entries.length ? '0' : String(start + count);
    return [next, page];
  }

  /**
   * Queues commands and runs them in order on exec, like Upstash's pipeline:
   * every command runs, then the first failure (if any) is thrown. Commands
   * are called through `this`, so a test that overrides one on
   * Object.create(fake) sees it called from a pipeline too, and each still
   * passes the gate, so failNext works the same. Empty exec throws, as
   * Upstash's does.
   */
  pipeline(): any {
    const queued: [string, unknown[]][] = [];
    const self = this as any;
    const p: any = new Proxy(
      {},
      {
        get: (_, name: string) => {
          if (name === 'exec') {
            return async () => {
              if (queued.length === 0) throw new Error('Pipeline is empty');
              this.pipelines++;
              this.pipelined += queued.length;
              const results: unknown[] = [];
              let failure: unknown;
              for (const [command, args] of queued) {
                try {
                  results.push(await self[command](...args));
                } catch (err) {
                  failure ??= err;
                  results.push(undefined);
                }
              }
              if (failure) throw failure;
              return results;
            };
          }
          return (...args: unknown[]) => {
            queued.push([name, args]);
            return p;
          };
        },
      }
    );
    return p;
  }

  /** Pipelines executed since the last reset: one request each, however many
   *  commands they carry. `pipelined` counts the commands inside them, so
   *  `ops - pipelined` is the commands sent on their own. */
  pipelines = 0;
  pipelined = 0;

  /** Byte offsets, like Redis. */
  async getrange(key: string, start: number, end: number): Promise<string> {
    this.gate('getrange');
    return Buffer.from(this.strings.get(key) ?? '', 'utf8').subarray(start, end + 1).toString('utf8');
  }

  /**
   * Runs the few Lua scripts this codebase sends, recognised by the name on
   * their first line (lib/reencrypt.ts, lib/containers.ts), with the same answers. Anything else
   * throws, so a new script cannot pass a test without this learning what it
   * does. The real scripts are also run against a real Redis in
   * test/reencrypt.test.ts where one is installed.
   */
  async eval(script: string, keys: string[], args: string[]): Promise<unknown> {
    this.gate('eval');
    return this.runScript(script, keys, args);
  }

  /** EVAL_RO: as eval, for the scripts that only read; one that may write is
   *  refused, as Redis refuses its writes. */
  async evalRo(script: string, keys: string[], args: string[]): Promise<unknown> {
    this.gate('evalRo');
    if (!READ_ONLY_SCRIPTS.has(script.split('\n', 1)[0])) throw new Error('FakeRedis: evalRo of a script that may write');
    return this.runScript(script, keys, args);
  }

  private async runScript(script: string, keys: string[], args: string[]): Promise<unknown> {
    const sha1 = (s: string) => createHash('sha1').update(s, 'utf8').digest('hex');
    const name = script.split('\n', 1)[0];
    if (name === '-- nya:probe') return sha1('nya');
    const exists = (key: string | undefined) => key !== undefined && (this.strings.has(key) || this.hashes.has(key));
    // The migration pass's (lib/reencrypt.ts): a write only while the
    // container's map entry still names the key, and the key is still stored.
    const ownGuard = (keyId: string, container: string) => {
      const entry = this.hashes.get(keys[1])?.get(container);
      return entry !== undefined && entry.includes(`"key":"${keyId}"`) && (this.hashes.get(keys[2])?.has(keyId) ?? false);
    };
    if (name === '-- nya:cas-string-container') {
      if (!ownGuard(args[2], args[3])) return -2;
      if (this.hashes.has(keys[0])) throw new Error('WRONGTYPE');
      const cur = this.strings.get(keys[0]);
      if (cur === undefined) return -1;
      if (sha1(cur) !== args[0]) return 0;
      this.strings.set(keys[0], args[1]);
      return 1;
    }
    if (name === '-- nya:cas-hash-container') {
      if (!ownGuard(args[3], args[4])) return -2;
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const cur = this.hashes.get(keys[0])?.get(args[0]);
      if (cur === undefined) return -1;
      if (sha1(cur) !== args[1]) return 0;
      this.hash(keys[0]).set(args[0], args[2]);
      return 1;
    }
    // lib/crypto.ts: a key number from its counter, started past a given one.
    if (name === '-- nya:key-seq') {
      if (!this.strings.has(keys[0])) {
        if (args[0] === '') return -1;
        this.strings.set(keys[0], args[0]);
      }
      const n = Number(this.strings.get(keys[0])) + 1;
      if (!Number.isSafeInteger(n)) throw new Error('ERR value is not an integer or out of range');
      this.strings.set(keys[0], String(n));
      return n;
    }
    // lib/container-key-lua.ts birthKeyLua, with k, a and c counted from 0.
    const birthKey = (k: number, a: number, c: number) => {
      if (!args[a]) return;
      if (exists(keys[k + 2]) || exists(keys[k + 3])) return;
      if (this.hashes.get(keys[k + 1])?.has(args[a]) || this.hashes.get(keys[k])?.has(args[c])) return;
      const master = this.strings.get(keys[k + 4]);
      if (master !== undefined && master !== args[a + 3]) return;
      if (master === undefined) this.strings.set(keys[k + 4], args[a + 3]);
      this.hash(keys[k + 1]).set(args[a], args[a + 1]);
      this.hash(keys[k]).set(args[c], args[a + 2]);
    };
    // lib/crypto.ts claimContainerKey.
    if (name === '-- nya:container-key-create') {
      const have = this.hashes.get(keys[0])?.get(args[0]);
      if (have !== undefined) return ['have', `v${have}`];
      if (!this.hashes.get(keys[5])?.has(args[0])) return ['unregistered', ''];
      if (exists(keys[2]) || exists(keys[3])) return ['rotation', ''];
      const master = this.strings.get(keys[4]);
      if (master !== undefined && master !== args[4]) return ['master', ''];
      if (this.hashes.get(keys[1])?.has(args[1])) return ['taken', ''];
      if (master === undefined) this.strings.set(keys[4], args[4]);
      this.hash(keys[1]).set(args[1], args[2]);
      this.hash(keys[0]).set(args[0], args[3]);
      return ['made', `v${args[3]}`];
    }
    // lib/crypto.ts destroyContainerKeys.
    if (name === '-- nya:container-key-destroy') {
      if (this.hashes.get(keys[2])?.has(args[0])) return -1;
      const mark = `"container":"${args[0]}"`;
      const stone = `{"container":"${args[0]}","on":"${args[1]}"}`;
      const out: string[] = [];
      for (const id of args.slice(2)) {
        const record = this.hashes.get(keys[1])?.get(id);
        const tomb = this.hashes.get(keys[3])?.get(id);
        if (record !== undefined) {
          if (!record.includes(mark)) continue;
          this.hdelNow(keys[1], [id]);
          if (tomb === undefined) this.hash(keys[3]).set(id, stone);
          out.push(id);
        } else if (tomb === undefined) {
          this.hash(keys[3]).set(id, stone);
          out.push(id);
        } else if (tomb.includes(mark)) {
          out.push(id);
        }
      }
      const cur = this.hashes.get(keys[0])?.get(args[0]);
      if (cur === undefined || !cur.includes('"destroyed"')) this.hash(keys[0]).set(args[0], `{"destroyed":"${args[1]}"}`);
      return out;
    }
    if (name === '-- nya:container-entry-read') {
      const v = this.hashes.get(keys[0])?.get(args[0]);
      return v === undefined ? '' : `v${v}`;
    }
    if (name === '-- nya:container-entry-update') {
      if ((this.hashes.get(keys[0])?.get(args[0]) ?? '') !== args[1]) return 0;
      this.hash(keys[0]).set(args[0], args[2]);
      return 1;
    }
    if (name === '-- nya:history-cas-field') {
      if ((this.hashes.get(keys[0])?.get(args[0]) ?? null) !== args[1]) return 0;
      this.hash(keys[0]).set(args[0], args[2]);
      return 1;
    }
    if (name === '-- nya:history-set-if-absent') {
      if (this.hashes.get(keys[0])?.has(args[0])) return 0;
      this.hash(keys[0]).set(args[0], args[1]);
      return 1;
    }
    if (name === '-- nya:sharing-delete-orphan-log') {
      // lib/sharing.ts DELETE_ORPHAN_LOG: the log field, only while the connection's record field is absent.
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const h = this.hashes.get(keys[0]);
      if (h?.has(args[0]) || !h?.has(args[1])) return 0;
      this.hdelNow(keys[0], [args[1]]);
      return 1;
    }
    if (name === '-- nya:sharing-delete-log-if') {
      // lib/sharing.ts DELETE_LOG_IF: the field, only while it holds the log id.
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const value = this.hashes.get(keys[0])?.get(args[0]);
      if (value === undefined || !value.includes(args[1])) return 0;
      this.hdelNow(keys[0], [args[0]]);
      return 1;
    }
    if (name === '-- nya:history-delete-if') {
      if ((this.hashes.get(keys[0])?.get(args[0]) ?? null) !== args[1]) return 0;
      this.hdelNow(keys[0], [args[0]]);
      return 1;
    }
    if (name === '-- nya:history-fold') {
      const [date, field, expectedTotal, newTotal] = args;
      if (this.hashes.get(keys[1])?.has(field)) return 2;
      const cur = (key: string) => this.hashes.get(key)?.get(date) ?? '';
      if (cur(keys[0]) !== expectedTotal) return 0;
      for (let i = 2; i < keys.length; i++) if (cur(keys[i]) !== args[4 + (i - 2) * 2]) return 0;
      if (newTotal === '-') this.hdelNow(keys[0], [date]);
      else if (newTotal !== '') this.hash(keys[0]).set(date, newTotal);
      for (let i = 2; i < keys.length; i++) {
        const [old, next] = [args[4 + (i - 2) * 2], args[5 + (i - 2) * 2]];
        if (next !== old && next !== '') this.hash(keys[i]).set(date, next);
      }
      this.hash(keys[1]).set(field, '1');
      return 1;
    }
    if (name === '-- nya:history-cas-value') {
      if ((this.strings.get(keys[0]) ?? null) !== args[0]) return 0;
      this.strings.set(keys[0], args[1]);
      return 1;
    }
    if (name === '-- nya:release-lock') {
      if (this.strings.get(keys[0]) !== args[0]) return 0;
      this.strings.delete(keys[0]);
      this.ttls.delete(keys[0]);
      return 1;
    }
    // The same digest lib/move.ts computes (and DIGEST_LUA in Redis).
    const digestOf = (key: string): string => {
      if (this.strings.has(key)) return sha1('S' + this.strings.get(key)!);
      const h = this.hashes.get(key);
      if (!h || h.size === 0) return '';
      return sha1('H' + [...h.entries()].map(([f, v]) => sha1(`${f}\0${v}`)).sort().join(''));
    };
    if (name === '-- nya:move-probe') return digestOf(keys[0]);
    if (name === '-- nya:move-set') {
      if (this.strings.get(keys[2]) !== args[5]) return -1;
      const now = digestOf(keys[0]);
      if (now === args[4] && this.hashes.get(keys[1])?.get(args[3]) === args[4]) return 1;
      if (now !== args[0]) return 0;
      this.hashes.delete(keys[0]);
      this.strings.set(keys[0], args[1]);
      if (Number(args[2]) > 0) this.ttls.set(keys[0], Number(args[2]));
      else this.ttls.delete(keys[0]);
      this.hash(keys[1]).set(args[3], args[4]);
      return 1;
    }
    if (name === '-- nya:move-swap') {
      if (this.strings.get(keys[3]) !== args[3]) return -1;
      const now = digestOf(keys[0]);
      if (now === args[2] && this.hashes.get(keys[1])?.get(args[1]) === args[2]) return 1;
      if (now !== args[0]) return 0;
      if (digestOf(keys[2]) !== args[2]) return -2;
      this.renameNow(keys[2], keys[0]);
      if (args[4] === '1') this.ttls.delete(keys[0]);
      this.hash(keys[1]).set(args[1], args[2]);
      return 1;
    }
    if (name === '-- nya:move-resolve') {
      if (this.strings.get(keys[3]) !== args[3]) return -1;
      if (digestOf(keys[0]) !== args[0] || digestOf(keys[1]) !== args[1]) return 0;
      if (args[0] === '') this.hdelNow(keys[2], [args[2]]);
      else this.hash(keys[2]).set(args[2], args[0]);
      return 1;
    }
    if (name === '-- nya:move-delete') {
      if (this.strings.get(keys[2]) !== args[2]) return -1;
      const now = digestOf(keys[0]);
      if (now === '' && !this.hashes.get(keys[1])?.has(args[1])) return 1;
      if (now !== args[0]) return 0;
      this.strings.delete(keys[0]);
      this.hashes.delete(keys[0]);
      this.ttls.delete(keys[0]);
      this.hdelNow(keys[1], [args[1]]);
      return 1;
    }
    // The signed-in account's entry and its container's record (lib/owners.ts).
    if (name === '-- nya:owner-container') {
      const id = this.hashes.get(keys[0])?.get(args[0]);
      if (id === undefined) return null;
      return [this.out(id), this.out(this.hashes.get(keys[1])?.get(id))];
    }
    if (name === '-- nya:owner-claim-or-create') {
      const have = this.hashes.get(keys[0])?.get(args[0]);
      if (have !== undefined) return have;
      if ((this.hashes.get(keys[0])?.size ?? 0) === 0) {
        if ((this.hashes.get(keys[1])?.size ?? 0) > 1) throw new Error('NOCLAIM nobody owns anything, but several containers exist');
        if (args[1] === '') return '';
        this.hash(keys[0]).set(args[0], args[1]);
        return args[1];
      }
      if (this.hashes.get(keys[1])?.has(args[2])) throw new Error('container id already registered');
      this.hash(keys[1]).set(args[2], args[3]);
      this.hash(keys[0]).set(args[0], args[2]);
      birthKey(2, 4, 2);
      return args[2];
    }
    if (name === '-- nya:container-create-first') {
      if ((this.hashes.get(keys[0])?.size ?? 0) !== 0) return 0;
      this.hash(keys[0]).set(args[0], args[1]);
      birthKey(1, 2, 0);
      return 1;
    }
    // The storage seam's (lib/repo.ts). A string at the key is Redis's
    // WRONGTYPE, as HMGET and HGET answer it.
    if (name === '-- nya:repo-read-entries') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      return args.map((field) => {
        const value = this.hashes.get(keys[0])?.get(field);
        return value === undefined ? '' : `v${value}`;
      });
    }
    // Hashing what is stored as Redis does: the bytes, where raw ones were
    // planted (hsetBytes).
    if (name === '-- nya:repo-read-entry-hashed') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const value = this.hashes.get(keys[0])?.get(args[0]);
      return value === undefined ? ['', ''] : [`v${value}`, `v${this.storedSha1(keys[0], args[0])}`];
    }
    if (name === '-- nya:repo-env-update') {
      if (this.strings.has(keys[0]) || this.strings.has(keys[1])) throw new Error('WRONGTYPE');
      if ((this.storedSha1(keys[0], args[0]) ?? '') !== args[1]) return 0;
      this.hash(keys[0]).set(args[0], args[2]);
      const record = this.hash(keys[1]);
      record.set(args[3], args[4]);
      const cap = Number(args[5]);
      const ids = [...record.keys()].sort();
      for (const id of ids.slice(0, Math.max(0, ids.length - cap))) record.delete(id);
      return 1;
    }
    if (name === '-- nya:repo-update-entry') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      if ((this.storedSha1(keys[0], args[0]) ?? '') !== args[1]) return 0;
      if (args[2] === '') this.hdelNow(keys[0], [args[0]]);
      else this.hash(keys[0]).set(args[0], args[2]);
      return 1;
    }
    // A value store's key, read and changed exactly (ValueStore.update). A
    // hash at the key is WRONGTYPE, as GET answers it; SET drops an expiry.
    if (name === '-- nya:repo-read-value') {
      if (this.hashes.has(keys[0])) throw new Error('WRONGTYPE');
      const value = this.strings.get(keys[0]);
      return value === undefined ? '' : `v${value}`;
    }
    if (name === '-- nya:repo-update-value') {
      if (this.hashes.has(keys[0])) throw new Error('WRONGTYPE');
      const cur = this.strings.get(keys[0]);
      if ((cur === undefined ? '' : sha1(cur)) !== args[0]) return 0;
      if (args[1] === '') this.strings.delete(keys[0]);
      else this.strings.set(keys[0], args[1]);
      this.ttls.delete(keys[0]);
      return 1;
    }
    // Several fields at once (MapStore.updateMany): every one compared, then
    // all written, or none. "" deletes a field, "=" leaves it as it is.
    if (name === '-- nya:repo-update-entries') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      for (let i = 0; i < args.length; i += 3) {
        const cur = this.hashes.get(keys[0])?.get(args[i]);
        if ((cur === undefined ? '' : sha1(cur)) !== args[i + 1]) return 0;
      }
      for (let i = 0; i < args.length; i += 3) {
        if (args[i + 2] === '') this.hdelNow(keys[0], [args[i]]);
        else if (args[i + 2] !== '=') this.hash(keys[0]).set(args[i], args[i + 2]);
      }
      return 1;
    }
    // How much a map store holds (MapStore.size): HKEYS, then HSTRLEN of
    // each, in bytes as Redis counts them (the raw ones, where planted), the
    // lowest field name winning a tie for the largest.
    if (name === '-- nya:repo-size') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const h = this.hashes.get(keys[0]);
      if (!h || h.size === 0) return [0, 0, '', 0];
      let chars = 0;
      let largest = '';
      let most = -1;
      for (const [field, value] of h) {
        const raw = this.rawFields.get(keys[0])?.get(field);
        const n = raw && raw.text === value ? raw.bytes.length : Buffer.byteLength(value, 'utf8');
        chars += Buffer.byteLength(field, 'utf8') + n;
        if (n > most || (n === most && field < largest)) {
          largest = field;
          most = n;
        }
      }
      return [h.size, chars, `v${largest}`, most];
    }
    // How much each key holds (measureContainer): its type, entries, bytes
    // and largest value, and with heads, the key each value claims from its
    // first 64 bytes, counted, as the Lua does, reading at most the step's
    // budget of hash values (ARGV[2]) and calling the rest "+".
    if (name === '-- nya:repo-measure-keys') {
      const heads = args[0] === '1';
      const budget = Number(args[1]) || 0;
      let spent = 0;
      const claim = (bytes: Buffer, n: number) => {
        const head = bytes.subarray(0, 64).toString('latin1');
        const id = /^v2\.(k[A-Za-z0-9-]+)\./.exec(head);
        if (id) return id[1];
        if (head.startsWith('v2.')) return '?';
        if (n >= 40 && /^[A-Za-z0-9+/=]+$/.test(head)) return 'k0';
        return '-';
      };
      const encode = (claims: Map<string, number>) => `v${[...claims].map(([c, k]) => `${c}=${k}`).join(',')}`;
      return keys.map((key) => {
        const claims = new Map<string, number>();
        if (this.strings.has(key)) {
          const bytes = Buffer.from(this.strings.get(key)!, 'utf8');
          if (heads) claims.set(claim(bytes, bytes.length), 1);
          return ['string', 1, bytes.length, bytes.length, encode(claims)];
        }
        const h = this.hashes.get(key);
        if (!h || h.size === 0) return ['none', 0, 0, 0, 'v'];
        let chars = 0;
        let most = 0;
        for (const [field, value] of h) {
          const raw = this.rawFields.get(key)?.get(field);
          const bytes = raw && raw.text === value ? Buffer.from(raw.bytes) : Buffer.from(value, 'utf8');
          chars += Buffer.byteLength(field, 'utf8') + bytes.length;
          most = Math.max(most, bytes.length);
          if (heads) {
            let c = '+';
            if (spent + bytes.length <= budget) {
              spent += bytes.length;
              c = claim(bytes, bytes.length);
            }
            claims.set(c, (claims.get(c) ?? 0) + 1);
          }
        }
        return ['hash', h.size, chars, most, encode(claims)];
      });
    }
    // A counter store's: GET or INCR, and the expiry, as one step. Like
    // Redis, INCR refuses a value that is not an integer, and a hash at the
    // key is WRONGTYPE.
    if (name === '-- nya:repo-counter-read' || name === '-- nya:repo-counter-take') {
      if (this.hashes.has(keys[0])) throw new Error('WRONGTYPE');
      let value = this.strings.get(keys[0]);
      if (name === '-- nya:repo-counter-read' && value === undefined) return ['', 0];
      if (name === '-- nya:repo-counter-take') {
        if (value !== undefined && !/^(0|[1-9][0-9]*)$/.test(value)) throw new Error('ERR nya: the stored count is not a count');
        value = String(Number(value ?? 0) + 1);
        this.strings.set(keys[0], value);
      }
      let ttl = this.ttls.get(keys[0]) ?? -1;
      if (ttl < 0) {
        ttl = Number(args[0]);
        this.ttls.set(keys[0], ttl);
      }
      return name === '-- nya:repo-counter-read' ? [`v${value}`, ttl] : [Number(value), ttl];
    }
    // A counter map store's counts read as stored, "v" and the text or ""
    // (lib/repo.ts COUNTERS_PEEK), counting nothing.
    if (name === '-- nya:repo-counters-peek') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const h = this.hashes.get(keys[0]);
      return args.map((id) => {
        const raw = h?.get(id);
        return raw === undefined ? '' : `v${raw}`;
      });
    }
    // A counter map store's: one id's count and the end of its window, as one
    // step, the hash kept two windows past it (lib/repo.ts COUNTERS_TAKE).
    if (name === '-- nya:repo-counters-take') {
      if (this.strings.has(keys[0])) throw new Error('WRONGTYPE');
      const [id, now, window] = [args[0], Number(args[1]), Number(args[2])];
      const raw = this.hashes.get(keys[0])?.get(id);
      let [count, ends] = [0, 0];
      if (raw !== undefined) {
        const m = /^([1-9][0-9]*):([1-9][0-9]*)$/.exec(raw);
        if (!m) {
          if ((this.ttls.get(keys[0]) ?? -1) < 0) this.ttls.set(keys[0], 2 * window);
          throw new Error('ERR nya: the stored count is not a count');
        }
        [count, ends] = [Number(m[1]), Number(m[2])];
      }
      if (ends <= now || ends - now > 2 * window) [count, ends] = [0, now + window];
      count++;
      this.hash(keys[0]).set(id, `${count}:${ends}`);
      this.ttls.set(keys[0], 2 * window);
      return [count, ends - now];
    }
    // The rate limits counted by address (lib/rate-limit.ts): INCR or GET,
    // with the window as the expiry wherever the count has none. Like Redis,
    // INCR refuses what is not an integer as it writes them, and a hash at the
    // key is WRONGTYPE.
    if (name === '-- nya:ratelimit-count' || name === '-- nya:ratelimit-read') {
      if (this.hashes.has(keys[0])) throw new Error('WRONGTYPE');
      const value = this.strings.get(keys[0]);
      if (name === '-- nya:ratelimit-read' && value === undefined) return 0;
      let answer: unknown = this.out(value);
      if (name === '-- nya:ratelimit-count') {
        if (value !== undefined && !/^(0|-?[1-9][0-9]*)$/.test(value)) throw new Error('ERR value is not an integer or out of range');
        answer = Number(value ?? 0) + 1;
        this.strings.set(keys[0], String(answer));
      }
      if ((this.ttls.get(keys[0]) ?? -1) < 0) this.ttls.set(keys[0], Number(args[0]));
      return answer;
    }
    throw new Error(`FakeRedis: unknown script ${name}`);
  }

  reset(): void {
    // Cleared all the same, so the tests after start clean.
    const missed = this.violations.length;
    this.checkCiphertext = true;
    this.strings.clear();
    this.hashes.clear();
    this.ttls.clear();
    this.rawFields.clear();
    this.failing.clear();
    this.ops = 0;
    this.pipelines = 0;
    this.pipelined = 0;
    if (missed > 0) this.failViolations('before this reset');
  }
}

/**
 * The key a mocked lib/storage builds, so a test can seed or assert one without
 * writing the prefix out by hand.
 *
 * Worth having for exactly one reason: the prefix then appears in the test
 * suite once instead of in every file that seeds a fixture. When `k()` gains a
 * container id, this is the single place that changes, rather than every
 * literal `'test:history:accounts'` scattered through the assertions.
 */
export function testKey(key: string): string {
  return `test:${key}`;
}

/** The container tests keep their data in, unless a test needs another. A
 *  valid v4 UUID, so it passes isContainerId. */
export const TEST_CONTAINER = '0b6f5a52-3c1d-4e2f-8a9b-1c2d3e4f5a6b';
export const TEST_CTX = { container: TEST_CONTAINER } as { container: any };

/** Registers TEST_CONTAINER as the one active container, so a route's
 *  dataCtx() resolves to it. Pair with forgetDeployment() (lib/deployment.ts),
 *  which drops the few seconds the deployment's container is reused for.
 *
 *  It also makes TEST_USER, whom test/preload.ts signs in before each test,
 *  TEST_CONTAINER's owner (lib/owners.ts), so the signed-in user's requests
 *  reach its data. A test of the owner claim itself, which needs nobody to
 *  own anything yet, passes { owner: false }.
 *
 *  It also forgets what lib/crypto keeps of containers' keys for a minute:
 *  every file stores TEST_CONTAINER's data, so a key entry read from an
 *  earlier file's store (one wrapped under a MASTER_KEY that file set and
 *  then took away) would otherwise be used for this one's, and fail. Loaded
 *  here, after the file has mocked lib/storage. */
export async function registerTestContainer(
  fake: FakeRedis,
  status: 'active' | 'restoring' | 'archived' = 'active',
  { owner = true }: { owner?: boolean } = {},
): Promise<void> {
  (await import('@/lib/crypto')).forgetActiveKey();
  await fake.hset(testKey('containers'), {
    [TEST_CONTAINER]: JSON.stringify({ status, primary: true, created_at: '2026-01-01T00:00:00.000Z' }),
  });
  if (owner) await fake.hset(testKey('owners'), { [TEST_USER]: TEST_CONTAINER });
}

/** Environment-wide stores (kEnv): the only keys allowed outside a container. */
const ENV_WIDE = ['containers', 'crypto:', 'ratelimit:', 'sessions:legacy-cutoff', 'backups:', 'owners', 'grants', 'connections', 'invites:', 'fx:', 'flags:'];

/**
 * Every key the fake holds that is stored data outside any container. After
 * the move (#53) nothing may write one, so data tests assert this is empty
 * after every test: a write that slipped back to an unscoped key fails loudly
 * even where the test only reads its container's keys.
 */
export function unscopedDataKeys(fake: FakeRedis): string[] {
  const all = [...(fake as any).strings.keys(), ...(fake as any).hashes.keys()] as string[];
  return all.filter((key) => {
    if (!key.startsWith('test:') || key.startsWith('test:c:')) return false;
    const rel = key.slice('test:'.length);
    return !ENV_WIDE.some((p) => rel === p || (p.endsWith(':') && rel.startsWith(p)));
  });
}

/** A key inside a container, as the mocked kc() builds it (TEST_CTX's by
 *  default). */
export function ctxKey(key: string, ctx: { container: string } = TEST_CTX): string {
  return testKey(`c:${ctx.container}:${key}`);
}

/**
 * The full shape of lib/storage, for `mock.module('@/lib/storage', ...)`.
 *
 * Every export, not just the two the module under test calls: mock.module
 * registers process-wide, so a partial stub breaks any OTHER test file whose
 * imports transitively reach lib/storage. lib/networth.ts imports getItems, and
 * a stub without it fails the whole run with "Export named 'getItems' not
 * found" from a file that never mocked anything.
 */
/** The fake as rawRedis() sees it: HGETALL answers a flat list, as Upstash's
 *  client does with automaticDeserialization off; everything else is the fake. */
function rawView(fake: FakeRedis): FakeRedis {
  return new Proxy(fake, {
    get(target, prop, receiver) {
      if (prop !== 'hgetall') return Reflect.get(target, prop, receiver);
      return async (key: string) => {
        const h = await target.hgetall<Record<string, string>>(key);
        return h === null ? null : Object.entries(h).flat();
      };
    },
  });
}

export function storageMock(fake: FakeRedis) {
  return {
    redis: () => fake,
    // The fake already stores and returns plain strings, which is what the raw
    // client promises, so one instance serves both, but for HGETALL: without
    // its deserializer, Upstash's client hands back the REST API's flat list
    // of fields and values, never an object (lib/backup.ts recentRuns).
    rawRedis: () => rawView(fake),
    envPrefix: () => testKey(''),
    kEnv: testKey,
    kc: (ctx: { container: string }, key: string) => ctxKey(key, ctx),
    containerPrefix: (ctx: { container: string }) => ctxKey('', ctx),
    // Backed by the fake, so code that filters by the stored Items sees the
    // ones a test seeds (none unless it does), in the container asked for.
    getItems: async (ctx: { container: string }) =>
      Object.values((await fake.hgetall<Record<string, unknown>>(ctxKey('plaid:items', ctx))) ?? {}).map((v) =>
        typeof v === 'string' ? JSON.parse(v) : v
      ),
    saveItem: async (ctx: { container: string }, item: { item_id: string }) => {
      await fake.hset(ctxKey('plaid:items', ctx), { [item.item_id]: JSON.stringify(item) });
    },
    removeItem: async (ctx: { container: string }, item_id: string) => {
      await fake.hdel(ctxKey('plaid:items', ctx), item_id);
    },
  };
}
