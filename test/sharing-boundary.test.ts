import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { accessIn, code, ROOT, sources, type Guarded } from './source-imports';

// The sharing boundary (#45; lib/sharing.ts, THE BOUNDARY): what someone is
// shown of another person's data goes through one projection, projectShare.
// Every store takes a Ctx, so reaching a person's raw data starts with a Ctx
// for their container, or with a container's id to make one from. Everything
// that can give either is guarded here, and each file that takes it is listed
// with why it may. A new route or a viewer's screen that finds an owner's
// container some other way fails.
//
// What this reads is the source: names imported, casts, and who calls what in
// lib/sharing.ts. That what the projection sends holds nothing beyond its
// level is test/sharing.test.ts's and test/share-views.test.ts's to show.

const USE_THE_PROJECTION =
  'What someone is shown of another person’s data goes through projectShare (lib/sharing.ts): call sharedWithMe or previewShare. ' +
  'For the signed-in person’s own data, use dataCtx or signedInCtx (lib/data-ctx.ts). Only a file that shows nobody another person’s data ' +
  'may be added to MAY_REACH in this test, with why.';

/** What gives a container's id, or a Ctx that is not the signed-in person's
 *  own, by the module that has it. */
const GUARDED: Guarded = {
  access: {
    'lib/owners': ['ownerContainer', 'ownedContainer', 'ownersOf', 'ownersByContainer', 'ownersKey'],
    'lib/containers': ['asContainerId', 'isContainerId', 'listContainers', 'splitScoped', 'resolveCtx', 'createFirstContainer'],
    'lib/deployment': ['deploymentContainer'],
    'lib/data-ctx': ['deploymentCtx'],
  },
};

/** An object holding a container and nothing else: a Ctx made by hand, which
 *  the types let through when the id is untyped (a request's JSON). Not a
 *  type, nor what is taken out of one. */
const BY_HAND = /(?<!\$)\{\s*container\b(?!\s*\??:\s*(?:string|ContainerId)\b)\s*(?::(?:[^{};,()]|\([^()]*\))*)?,?\s*\}(?!\s*(?:=(?![=>])|of\b|\)?\s*:\s*(?:Ctx|\{)))/g;

/** Every way a file reaches a container that may not be the asker's: the
 *  guarded names it takes, a cast to the types that say one was checked (or
 *  to none), a Ctx made by hand, and the owners map read by its key. */
function waysIn(file: string, source: string): string[] {
  const src = code(source);
  const ways = accessIn(join(ROOT, file), source, GUARDED).map((w) => w.replace(/ from .*/, ''));
  if (/\bas\s+(?:ContainerId|Ctx)\b/.test(src) || /\bcontainer\s*:[^,;{}]*\bas\s+(?:any|never|unknown)\b/.test(src)) ways.push('a cast');
  if ([...src.matchAll(BY_HAND)].length > 0) ways.push('a Ctx by hand');
  if (/\bkEnv\(\s*['"`]owners\b/.test(src)) ways.push('the owners map');
  return [...new Set(ways)].sort();
}

/** Each file that may, exactly what it takes, and why nobody is shown another
 *  person's data by it. */
const MAY_REACH: Record<string, { takes: string[]; why: string }> = {
  // The projection itself.
  'lib/sharing.ts': { takes: ['a Ctx by hand', 'a cast', 'isContainerId', 'ownersKey', 'ownersOf'], why: 'the projection: theirCtx makes the owner’s Ctx here, and nowhere else (below)' },

  // The signed-in person's own container.
  'lib/data-ctx.ts': { takes: ['a Ctx by hand', 'deploymentContainer', 'ownerContainer'], why: 'resolves the container the signed-in account owns, from Clerk’s own answer to who that is' },
  'lib/account-deletion.ts': { takes: ['a Ctx by hand', 'a cast', 'isContainerId', 'ownersKey', 'ownersOf'], why: 'deletes the account that asks, and checks nobody else owns its container' },
  'lib/user-restore/undo.ts': { takes: ['a cast', 'ownersOf'], why: 'empties the asker’s own container, and refuses when someone else owns it too' },
  'lib/inventory-read.ts': { takes: ['ownedContainer'], why: 'Your data: the sizes of what is kept about the asker' },
  'lib/home-gate.ts': { takes: ['ownedContainer'], why: 'whether the home page is open to the asker’s own account' },
  'app/page.tsx': { takes: ['all of @/lib/data-ctx', 'all of @/lib/deployment'], why: 'loads both modules as it renders: dataCtx for the asker’s own container, and the deployment read ahead for the admin check' },

  // A token or a signed link that names its own container.
  'lib/api-tokens.ts': { takes: ['a Ctx by hand', 'isContainerId', 'ownedContainer'], why: 'a personal API token: its own container, only while its account still owns it' },
  'lib/weekly-summary/unsubscribe.ts': { takes: ['a Ctx by hand', 'isContainerId'], why: 'the link that turns a weekly summary off, signed for its container' },
  'app/api/plaid/webhook/route.ts': { takes: ['a Ctx by hand', 'isContainerId'], why: 'Plaid’s signed webhook, for a connection the container named must hold; it answers nothing of it' },
  'app/api/ingest/balance/route.ts': { takes: ['deploymentCtx'], why: 'writes a balance to the deployment’s own container, behind a secret of its own' },

  // Jobs that run for each container in turn, with nobody asking.
  'lib/snapshot-job.ts': { takes: ['a Ctx by hand', 'listContainers'], why: 'the nightly snapshot of each container' },
  'lib/attachment-sweep.ts': { takes: ['a Ctx by hand', 'a cast', 'isContainerId', 'listContainers'], why: 'the nightly clean-up of files' },
  'app/api/plaid/check-items/route.ts': { takes: ['a Ctx by hand', 'listContainers'], why: 'the daily check of unused connections, behind the cron’s secret; it answers counts' },
  'lib/connection-notices.ts': { takes: ['ownersByContainer'], why: 'emails about a connection, to whoever owns it' },
  'lib/notice-recipients.ts': { takes: ['ownersOf'], why: 'the address of whoever owns a container, for its own notices' },
  'lib/weekly-summary/job.ts': { takes: ['a Ctx by hand', 'ownersByContainer'], why: 'each weekly summary, to whoever owns what it is about' },

  // The admin and the operator: names, counts and switches, or the operator's secret.
  'lib/admin-gate.ts': { takes: ['deploymentContainer', 'ownedContainer', 'ownersOf'], why: 'who the admin is' },
  'lib/admin-items.ts': { takes: ['a Ctx by hand', 'a cast', 'isContainerId', 'listContainers', 'the owners map'], why: 'the admin’s list of unused connections: whose, which bank, since when, never a balance' },
  'lib/admin-page.ts': { takes: ['listContainers'], why: 'the admin page’s count of accounts' },
  'lib/admin-storage.ts': { takes: ['a Ctx by hand', 'listContainers'], why: 'the admin’s storage sizes, by account' },
  'app/api/admin/storage/route.ts': { takes: ['isContainerId'], why: 'which account’s sizes the admin opens' },
  'lib/flags.ts': { takes: ['isContainerId'], why: 'a switch’s list of accounts it is on for: ids alone' },
  'lib/flag-change.ts': { takes: ['isContainerId'], why: 'the admin turning a switch on for an account' },
  'lib/flag-read.ts': { takes: ['all of ./deployment', 'all of ./owners'], why: 'which accounts a switch is on for: ids alone' },
  'lib/container-key-ops.ts': { takes: ['a Ctx by hand', 'a cast', 'isContainerId', 'listContainers'], why: 'the operator’s work on data keys: ids and counts' },
  'app/api/ops/container-keys/route.ts': { takes: ['isContainerId'], why: 'the same, behind the operator’s secret' },
  'app/api/ops/containers/route.ts': { takes: ['createFirstContainer', 'isContainerId', 'listContainers', 'resolveCtx'], why: 'the container registry, behind the operator’s secret' },
  'app/api/ops/reencrypt/route.ts': { takes: ['isContainerId'], why: 'where a re-encryption goes on from, behind the operator’s secret' },
  'app/api/ops/sign-repair/route.ts': { takes: ['a Ctx by hand', 'isContainerId'], why: 'repairs an account’s signs, behind the operator’s secret' },
  'scripts/move-data.ts': { takes: ['a Ctx by hand', 'deploymentContainer'], why: 'the operator’s move of the data from before containers' },
  'lib/demo-seed/guard.ts': { takes: ['a Ctx by hand', 'ownedContainer', 'ownersOf'], why: 'checks the demo seed writes only to a demo account’s own container' },

  // What containers are built on, and archives of all of them, still encrypted.
  'lib/containers.ts': { takes: ['a Ctx by hand', 'a cast'], why: 'defines them' },
  'lib/deployment.ts': { takes: ['isContainerId', 'listContainers'], why: 'which container is the deployment’s own' },
  'lib/owners.ts': { takes: ['asContainerId', 'deploymentContainer', 'isContainerId', 'the owners map'], why: 'the owners map itself' },
  'lib/crypto.ts': { takes: ['isContainerId'], why: 'checks which container a data key names' },
  'lib/reencrypt.ts': { takes: ['a Ctx by hand', 'a cast', 'listContainers', 'splitScoped'], why: 're-encrypts each container’s values under its own key' },
  'lib/export.ts': { takes: ['splitScoped'], why: 'sorts an archive’s keys by container, its values left encrypted' },
  'lib/archive-scan.ts': { takes: ['splitScoped'], why: 'counts an archive’s keys by container' },
  'lib/restore.ts': { takes: ['splitScoped'], why: 'puts an archive back, its values left encrypted' },
  'lib/user-restore/classes.ts': { takes: ['splitScoped'], why: 'what kind of key a name is, without its container' },
};

describe('reaching a container that may not be the asker’s', () => {
  const reaching = new Map(sources.map((s) => [s.file, waysIn(s.file, s.source)] as const).filter(([, ways]) => ways.length > 0));

  test('is left to the files listed, each taking only what it is listed for', () => {
    // The walk found the code, the viewer's routes and screens among it.
    for (const f of ['app/api/shared/route.ts', 'app/connect/[token]/page.tsx', 'components/SharedWithMe.tsx', 'lib/share-views.ts']) expect(sources.map((s) => s.file)).toContain(f);
    const outside = [...reaching].flatMap(([file, ways]) => {
      const more = ways.filter((w) => !MAY_REACH[file]?.takes.includes(w));
      return more.length > 0 ? [`${file}: ${more.join('; ')}`] : [];
    });
    expect(outside, `These can reach another person’s container. ${USE_THE_PROJECTION}`).toEqual([]);
  });

  test('the list holds nothing the code no longer takes, and a reason for each', () => {
    const gone = Object.entries(MAY_REACH).flatMap(([file, { takes }]) => takes.filter((t) => !reaching.get(file)?.includes(t)).map((t) => `${file}: ${t}`));
    expect(gone, 'The code no longer takes these: take them off MAY_REACH in this test.').toEqual([]);
    for (const { why } of Object.values(MAY_REACH)) expect(why.trim()).not.toBe('');
  });

  test('every way in is seen, and the asker’s own container is not one', () => {
    const cases: [string, string, string[]][] = [
      ['app/api/x/route.ts', `import { ownerContainer } from '@/lib/owners';`, ['ownerContainer']],
      ['app/api/x/route.ts', `import { ownedContainer as mine } from '../../../lib/owners';`, ['ownedContainer']],
      ['app/api/x/route.ts', `const { ownersOf } = await import('@/lib/owners');`, ['ownersOf']],
      ['app/api/x/route.ts', `import * as owners from '@/lib/owners';`, ['all of @/lib/owners']],
      ['lib/x.ts', `export { ownersByContainer } from './owners';`, ['ownersByContainer']],
      ['app/x/page.tsx', `import { listContainers } from '@/lib/containers';`, ['listContainers']],
      ['app/api/x/route.ts', `import { deploymentCtx } from '@/lib/data-ctx';`, ['deploymentCtx']],
      ['app/api/x/route.ts', `const ctx = { container: id as ContainerId };`, ['a Ctx by hand', 'a cast']],
      ['app/api/x/route.ts', `const ctx = { container: body.owner as any };`, ['a Ctx by hand', 'a cast']],
      ['app/api/x/route.ts', `const ctx = { container: id } as unknown as Ctx;`, ['a Ctx by hand', 'a cast']],
      ['app/api/x/route.ts', `const { container } = await req.json();\nreturn readAccounts({ container });`, ['a Ctx by hand']],
      ['app/api/x/route.ts', `return readAccounts({ container: owner });`, ['a Ctx by hand']],
      ['app/api/x/route.ts', `return getItems({ container: owner } as any);`, ['a Ctx by hand']],
      ['app/api/x/route.ts', `type Row = { container: string };\nconst { container } = ctx;\nawait log({ container: ctx.container, n: 1 });`, []],
      ['app/api/x/route.ts', "const id = await redis().hget(kEnv('owners'), user);", ['the owners map']],
      ['app/api/x/route.ts', `import { dataCtx, signedInCtx } from '@/lib/data-ctx';\nimport { ContainerError, type Ctx } from '@/lib/containers';`, []],
      ['app/api/x/route.ts', `// import { ownerContainer } from '@/lib/owners';`, []],
    ];
    for (const [file, source, expected] of cases) expect([source, waysIn(file, source)]).toEqual([source, expected]);
  });
});

describe('inside lib/sharing.ts', () => {
  const src = code(sources.find((s) => s.file === 'lib/sharing.ts')!.source);
  /** What is declared at the top level (a function or a const) that holds the
   *  code at `at`. */
  const holding = (at: number) => [...src.slice(0, at).matchAll(/^(?:export )?(?:default )?(?:(?:async )?function\*?|const|let|var|class) (\w+)/gm)].at(-1)?.[1] ?? 'the module';
  const usedIn = (pattern: RegExp) => [...new Set([...src.matchAll(pattern)].map((m) => holding(m.index)))].sort();

  /** What takes the owner's Ctx (theirCtx), and why it is not the projection. */
  const TAKES_THEIRS: Record<string, string> = {
    projectShare: 'the projection',
    acceptInvite: 'only whether the one who sent an invite still has a container',
    forgetShowings: 'deletes a connection’s record of showings, by its log id, when it ends',
    connectionRecords: 'their record of what they were shown to the one asking, by its log id',
    readRecords: 'the same record, for the download',
  };

  test('only the projection, and the records of showings, take the owner’s Ctx, and it is made in one place', () => {
    expect(usedIn(/(?<!function )\btheirCtx\b/g), `${USE_THE_PROJECTION} Add to TAKES_THEIRS only what shows nothing of the owner’s.`).toEqual(Object.keys(TAKES_THEIRS).sort());
    expect(usedIn(/\{\s*container\b/g)).toEqual(['theirCtx']);
  });

  test('neither the owner’s Ctx nor the projection it is read by is exported', () => {
    for (const name of ['theirCtx', 'projectShare', 'sharedAccounts', 'Projected']) {
      expect(src).toMatch(new RegExp(`(?:function|type) ${name}\\b`));
      expect(src, `${name} carries the owner’s Ctx: export what it shows instead.`).not.toMatch(new RegExp(`export (?:async )?(?:function|type) ${name}\\b|export \\{[^}]*\\b${name}\\b`));
    }
  });

  test('the projection is asked for by the two that show a share, and the Ctx it hands back is used only to record a showing and for the owner’s own warnings', () => {
    expect(usedIn(/(?<!function )\bprojectShare\b/g), USE_THE_PROJECTION).toEqual(['previewShare', 'sharedWithMe']);
    // `shown.theirs`, taken out of it by name, or by a string.
    expect(usedIn(/\.\s*theirs\b|\{[^{}]*\btheirs\b[^{}]*\}\s*=|\[\s*['"`]theirs/g), USE_THE_PROJECTION).toEqual(['inferencesOf', 'sharedWithMe']);
    expect([...src.matchAll(/(\w+)\(\s*\w+\.theirs\b/g)].map((m) => m[1]).sort()).toEqual(['investmentAccountIds', 'recordShowing', 'shareableAccounts']);
    expect([...src.matchAll(/\.\s*theirs\b/g)]).toHaveLength(3);
  });

  test('the projection of the other kinds is asked for by the projection alone', () => {
    const asking = sources.filter((s) => accessIn(s.path, s.source, { access: { 'lib/share-views': ['projectViews'] } }).length > 0).map((s) => s.file);
    expect(asking).toEqual(['lib/sharing.ts']);
    expect(usedIn(/\bprojectViews\s*\(/g)).toEqual(['projectShare']);
  });
});

describe('the routes that answer with someone’s share', () => {
  /** Each, and everything of Nya's it may import: who is asking, the
   *  projection, and the limit on reads. Nothing that reads a store. */
  const ROUTES: Record<string, string[]> = {
    'app/api/shared/route.ts': ['@/lib/data-ctx', '@/lib/share-limit', '@/lib/sharing'],
    'app/api/connections/preview/route.ts': ['@/lib/data-ctx', '@/lib/share-limit', '@/lib/sharing'],
  };

  test('are these, and import nothing that reads a store', () => {
    const answering = sources.filter((s) => accessIn(s.path, s.source, { access: { 'lib/sharing': ['sharedWithMe', 'previewShare'] } }).length > 0);
    expect(answering.map((s) => s.file).sort(), `A new way to show a share: ${USE_THE_PROJECTION} List it in ROUTES with what it imports.`).toEqual(Object.keys(ROUTES).sort());
    const scanner = new Bun.Transpiler({ loader: 'ts' });
    for (const s of answering) {
      const own = scanner.scanImports(s.source).map((i) => i.path).filter((p) => /^[@.]\.?\//.test(p));
      expect([s.file, own.sort()], USE_THE_PROJECTION).toEqual([s.file, ROUTES[s.file]]);
    }
  });
});
