'use client';

// Download my data (app/api/my-data, lib/user-export.ts), in Settings, Your
// data and privacy. The person picks a format, confirms it is them, and the file is
// saved by the browser.
//
// THE FRESH SIGN-IN. With Clerk, the request goes through Clerk's
// useReverification: when the server answers that the sign-in isn't recent
// enough, Clerk opens its own "confirm it's you" window and sends the request
// again once that is done. With the shared password, the password is asked
// for here and sent with the request.
//
// WHOLE FILES ONLY. The server says how many bytes the file is before
// sending it (X-Nya-Export-Bytes), and the page counts what arrives: nothing
// is saved unless the two agree. A connection cut part way, or a stream the
// platform ends early without an error, leaves nothing behind rather than a
// file that looks complete and isn't. Saved through a short-lived object URL,
// revoked once the browser has the file; nothing is kept in the page's
// storage. Named with the viewer's own date, not the server's UTC one.
//
// AN INCOMPLETE FILE SAYS SO. Something stored that is damaged, or saved in a
// form this version doesn't know, never stops the download: the file holds
// everything else, and the server names the parts it is missing something
// from (X-Nya-Export-Incomplete) beside its notes. Then the card says plainly
// that the file is incomplete, above the notes that say what is missing.
//
// ONE ACCOUNT AS OFX, AND A PASSPHRASE (components/DownloadOptions.tsx). The
// OFX statement is of one bank account or card, from the accounts the
// dashboard shows; any format can be protected with a passphrase, typed
// twice, sent with the request and kept nowhere: the fields are emptied once
// the file is saved, as the password is.
//
// A CARD, OR INSIDE ANOTHER. On its own it is a Settings card with its
// heading. Bring back a download (components/RestoreCard.tsx) offers it
// before an undo or a forget, `embedded`: the form alone, with no card and no
// heading of its own, so that card's heading stays its only one. The format
// radios' name is the page's own (useId), as both can be on one page.

import { useId, useState } from 'react';
import { useReverification } from '@clerk/nextjs';
import { isReverificationCancelledError } from '@clerk/nextjs/errors';
import { DOWNLOADS_PER_WINDOW } from '@/lib/download-limit';
import { localDate } from '@/lib/local-date';
import { FORMAT_LABELS, OPEN_DOWNLOAD_PATH, ofxFilename, type DownloadFormat } from '@/lib/download-options';
import { OfxAccountPicker, PassphraseFields, chosenAccount, passphraseHint, type DownloadAccount } from './DownloadOptions';
import { Notice } from './TotalCaveats';
import { Why } from './Why';
import RadioRows from './RadioRows';

export type Format = DownloadFormat;

/** What one download asks for: the format, the account for OFX (with what
 *  names its file), and a passphrase to protect it. */
export type DownloadRequest = {
  format: Format;
  account?: DownloadAccount | null;
  passphrase?: string | null;
};

/** The formats, described. `sharing`: whether there is sharing to include
 *  (with Clerk; with the shared password there are no people to share with). */
export function formatsFor(sharing: boolean): { value: Format; label: string; note: string }[] {
  return [
    {
      value: 'json',
      label: FORMAT_LABELS.json,
      note: `Accounts, balance history, transactions, investment transactions, budgets, goals${sharing ? ', account links and sharing settings' : ' and account links'}, in one file.`,
    },
    {
      value: 'transactions-csv',
      label: FORMAT_LABELS['transactions-csv'],
      note: 'Every stored transaction, from your banks and entered by hand or imported, one per row, for a spreadsheet. Investment transactions are in the JSON file only.',
    },
    { value: 'balances-csv', label: FORMAT_LABELS['balances-csv'], note: 'Net worth and each account’s balance, day by day.' },
    {
      value: 'ofx',
      label: FORMAT_LABELS.ofx,
      note: 'One account’s transactions, for a money app that imports OFX (GnuCash, Actual Budget, YNAB) or to import into Nya again. Pending transactions are left out until they post.',
    },
  ];
}

/** What a page that can't tell the whole file arrived says, and saves nothing. */
export const CUT_OFF = 'The download was cut off part way, so nothing was saved. Try again.';

/** How the file is laid out, field by field. */
export const FORMAT_GUIDE = 'https://github.com/FueRobertHer/Nya/blob/main/docs/data-export.md';

export type Phase =
  | { kind: 'idle' }
  /** Clerk's window is asking the person to confirm it is them. */
  | { kind: 'confirming' }
  /** The server is reading and decrypting everything. */
  | { kind: 'preparing' }
  | { kind: 'receiving'; bytes: number; total: number }
  /** `incomplete`: the parts of the JSON file it is made from that are
   *  missing something (X-Nya-Export-Incomplete), empty when it is whole.
   *  `protected`: a passphrase protects it. */
  | { kind: 'done'; filename: string; bytes: number; notes: string[]; incomplete: string[]; protected?: boolean }
  | { kind: 'error'; message: string };

type Hint = { clerk_error: { type: string; reason: string } };
type Outcome = { ok: true; blob: Blob; filename: string; notes: string[]; incomplete: string[]; protected: boolean } | { ok: false; error: string } | Hint;

/** Clerk's reverification hint, as app/api/my-data answers with it. */
function isHint(v: unknown): v is Hint {
  const e = (v as Hint | null)?.clerk_error;
  return !!e && e.type === 'forbidden' && e.reason === 'reverification-error';
}

/** The file's name, with the viewer's own date: the server's is the UTC day,
 *  which is tomorrow from a US evening on. An OFX statement is named for its
 *  account, and a protected file ends in .age. */
export function localFilename(format: Format, now: Date = new Date(), opts: { account?: DownloadAccount | null; protected?: boolean } = {}): string {
  const day = localDate(now);
  const name =
    format === 'json'
      ? `nya-data-${day}.json`
      : format === 'ofx'
        ? ofxFilename(opts.account ?? {}, day)
        : `nya-${format === 'transactions-csv' ? 'transactions' : 'balances'}-${day}.csv`;
  return opts.protected ? `${name}.age` : name;
}

/** The parts a file is missing something from: keys, comma-separated. */
export function incompleteOf(header: string | null): string[] {
  return (header ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function notesOf(header: string | null): string[] {
  if (!header) return [];
  try {
    const notes = JSON.parse(decodeURIComponent(header));
    return Array.isArray(notes) ? notes.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** The viewer's time zone, for the day an OFX statement's balance is as of
 *  (app/api/my-data), or null when the browser doesn't say. */
export function viewerTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * One request for the file, read to its end and checked against the size the
 * server announced. Never a Response: Clerk's hook reads a Response as JSON,
 * which the file is not. A hint is handed back as it came, for the hook to act
 * on.
 */
export async function requestFile(request: Format | DownloadRequest, password: string | null, setPhase: (p: Phase) => void): Promise<Outcome> {
  const { format, account = null, passphrase = null } = typeof request === 'string' ? { format: request } : request;
  setPhase({ kind: 'preparing' });
  const zone = format === 'ofx' ? viewerTimeZone() : null;
  let res: Response;
  try {
    res = await fetch('/api/my-data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format,
        ...(format === 'ofx' && account ? { account_id: account.account_id, ...(zone ? { time_zone: zone } : {}) } : {}),
        ...(passphrase ? { passphrase } : {}),
        ...(password === null ? {} : { password }),
      }),
    });
  } catch {
    return { ok: false, error: 'Nya could not be reached. Check your connection and try again.' };
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (isHint(data)) {
      setPhase({ kind: 'confirming' });
      return data;
    }
    return { ok: false, error: typeof data?.error === 'string' ? data.error : 'The download didn’t work. Try again.' };
  }
  // Without the size there is no telling a whole file from part of one.
  const declared = res.headers.get('x-nya-export-bytes');
  const reader = res.body?.getReader();
  if (declared === null || !/^\d+$/.test(declared) || !reader) {
    await reader?.cancel().catch(() => {});
    return { ok: false, error: CUT_OFF };
  }
  const total = Number(declared);
  const notes = notesOf(res.headers.get('x-nya-export-notes'));
  const incomplete = incompleteOf(res.headers.get('x-nya-export-incomplete'));
  const type = res.headers.get('content-type') ?? 'application/octet-stream';
  const parts: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      bytes += value.length;
      setPhase({ kind: 'receiving', bytes, total });
    }
  } catch {
    return { ok: false, error: CUT_OFF };
  }
  // Ended without an error, but short (or long): not the file that was sent.
  if (bytes !== total) return { ok: false, error: CUT_OFF };
  const isProtected = !!passphrase;
  return { ok: true, blob: new Blob(parts as BlobPart[], { type }), filename: localFilename(format, new Date(), { account, protected: isProtected }), notes, incomplete, protected: isProtected };
}

/** Hands the file to the browser to save. */
function save(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Long enough for the browser to have taken it; then the page lets go.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The state both kinds of sign-in share, and what to do with an outcome. */
function useDownload(accounts: readonly DownloadAccount[]) {
  const [format, setFormat] = useState<Format>('json');
  const [password, setPassword] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [accountId, setAccountId] = useState<string | null>(null);
  const [protect, setProtect] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');

  /** What the card asks for now. */
  const request = (): DownloadRequest => ({
    format,
    account: format === 'ofx' ? chosenAccount(accounts, accountId) : null,
    passphrase: protect ? passphrase : null,
  });

  const run = async (send: () => Promise<Outcome>) => {
    try {
      const outcome = await send();
      if (isHint(outcome)) {
        setPhase({ kind: 'error', message: 'Nya couldn’t confirm it’s you. Sign out and in again, then try again.' });
      } else if (!outcome.ok) {
        setPhase({ kind: 'error', message: outcome.error });
      } else {
        save(outcome.blob, outcome.filename);
        setPassword('');
        setPassphrase('');
        setConfirm('');
        setPhase({
          kind: 'done',
          filename: outcome.filename,
          bytes: outcome.blob.size,
          notes: outcome.notes,
          incomplete: outcome.incomplete,
          protected: outcome.protected,
        });
      }
    } catch (err) {
      if (isReverificationCancelledError(err)) setPhase({ kind: 'idle' });
      else setPhase({ kind: 'error', message: 'The download didn’t work. Try again.' });
    }
  };
  /** The view's props for what both kinds of sign-in share. */
  const view = {
    format,
    onFormat: setFormat,
    phase,
    accounts,
    accountId,
    onAccount: setAccountId,
    protect,
    onProtect: setProtect,
    passphrase,
    onPassphrase: setPassphrase,
    confirm,
    onConfirm: setConfirm,
  };
  return { view, password, setPassword, setPhase, request, run };
}

type Shared = { accounts: readonly DownloadAccount[]; embedded: boolean };

function WithClerk({ accounts, embedded }: Shared) {
  const d = useDownload(accounts);
  const verified = useReverification((request: DownloadRequest) => requestFile(request, null, d.setPhase));
  return <DownloadMyDataView {...d.view} embedded={embedded} needsPassword={false} password="" onPassword={() => {}} onDownload={() => d.run(() => verified(d.request()))} />;
}

function WithPassword({ accounts, embedded }: Shared) {
  const d = useDownload(accounts);
  return (
    <DownloadMyDataView
      {...d.view}
      embedded={embedded}
      needsPassword
      password={d.password}
      onPassword={d.setPassword}
      onDownload={() => d.run(() => requestFile(d.request(), d.password, d.setPhase))}
    />
  );
}

/** `clerk`: whether sign-in is Clerk's (lib/auth-mode.ts). Clerk's hook only
 *  works inside its provider, which exists only then. `accounts`: what an
 *  OFX statement can be of, from the dashboard. `embedded`: the form alone,
 *  inside another card (see the header). */
export default function DownloadMyData({ clerk, accounts = [], embedded = false }: { clerk: boolean; accounts?: readonly DownloadAccount[]; embedded?: boolean }) {
  return clerk ? <WithClerk accounts={accounts} embedded={embedded} /> : <WithPassword accounts={accounts} embedded={embedded} />;
}

export function DownloadMyDataView({
  format,
  onFormat,
  needsPassword,
  password,
  onPassword,
  phase,
  onDownload,
  accounts = [],
  accountId = null,
  onAccount = () => {},
  protect = false,
  onProtect = () => {},
  passphrase = '',
  onPassphrase = () => {},
  confirm = '',
  onConfirm = () => {},
  embedded = false,
}: {
  format: Format;
  onFormat: (f: Format) => void;
  needsPassword: boolean;
  password: string;
  onPassword: (s: string) => void;
  phase: Phase;
  onDownload: () => void;
  accounts?: readonly DownloadAccount[];
  accountId?: string | null;
  onAccount?: (id: string) => void;
  protect?: boolean;
  onProtect?: (on: boolean) => void;
  passphrase?: string;
  onPassphrase?: (s: string) => void;
  confirm?: string;
  onConfirm?: (s: string) => void;
  /** The form alone, with no card and no heading (see the header). */
  embedded?: boolean;
}) {
  const group = useId();
  const busy = phase.kind === 'confirming' || phase.kind === 'preparing' || phase.kind === 'receiving';
  // With the shared password there are no people, so no sharing to include.
  const sharing = !needsPassword;
  // What is still missing before the file can be asked for.
  const blocked =
    (needsPassword && !password) || (format === 'ofx' && !chosenAccount(accounts, accountId)) || (protect && passphraseHint(passphrase, confirm) !== null);
  const form = (
    <>
      {/* One line; what the file holds and leaves out is behind "Why". */}
      <p className="helper">
        A copy of what Nya keeps for you, in a file that isn’t encrypted unless you protect it with a passphrase, so keep it somewhere safe.
      </p>
      <Why label="What is included and left out">
        <p>
          In it: your accounts and their balance history (recorded and estimated days marked), every transaction with your own categories and merchant names, investment
          transactions, budgets, goals and account links{sharing ? ', and what you share' : ''}.
        </p>
        <p>
          Left out: the access tokens Nya uses to reach your banks through Plaid (credentials, not your data, and they only work for Nya), and the app’s own machinery, such as
          caches and counters. The file lists everything it leaves out, and why.
        </p>
      </Why>
      {/* In view whether or not this download is protected: for one saved before. */}
      <p className="helper">
        Open a file you protected on <a href={OPEN_DOWNLOAD_PATH}>Open a protected download</a>.
      </p>

      {/* The OFX statement's account is that choice's own field, under its row. */}
      <RadioRows
        legend="Format"
        name={`download-format-${group}`}
        options={formatsFor(sharing).map((f) => ({
          value: f.value,
          name: f.label,
          note: f.note,
          detail: f.value === 'ofx' ? <OfxAccountPicker accounts={accounts} value={accountId} onChange={onAccount} disabled={busy} /> : undefined,
        }))}
        value={format}
        onChange={(v) => onFormat(v as Format)}
        disabled={busy}
      />

      <PassphraseFields
        on={protect}
        onToggle={onProtect}
        passphrase={passphrase}
        onPassphrase={onPassphrase}
        confirm={confirm}
        onConfirm={onConfirm}
        disabled={busy}
      />

      {needsPassword ? (
        <label className="field">
          Your app password, to confirm it’s you
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => onPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !blocked && !busy) onDownload();
            }}
            disabled={busy}
          />
        </label>
      ) : (
        <p className="helper">If you haven’t signed in within the last few minutes, you’ll be asked to confirm it’s you first.</p>
      )}

      <div className="btn-row">
        <button type="button" className="btn" onClick={onDownload} disabled={busy || blocked}>
          {busy ? 'Preparing…' : 'Download'}
        </button>
      </div>

      {/* Always on the page, so its words are announced when they come; it
          takes no room in the stack while it says nothing. */}
      <div className="stack tight" aria-live="polite">
        {phase.kind === 'confirming' && <p className="helper">Confirm it’s you in the window that opened.</p>}
        {phase.kind === 'preparing' && <p className="helper">Preparing your file. Everything is read and decrypted first, so this can take a few seconds.</p>}
        {phase.kind === 'receiving' && (
          <p className="helper">
            Downloading… {formatBytes(phase.bytes)} of {formatBytes(phase.total)}
          </p>
        )}
        {phase.kind === 'done' && (
          <>
            <Notice level="done">
              Saved {phase.filename} ({formatBytes(phase.bytes)}).
            </Notice>
            {phase.protected && (
              <p className="helper">
                It is protected with your passphrase. Open it on <a href={OPEN_DOWNLOAD_PATH}>Open a protected download</a> or with the age app.
              </p>
            )}
            {phase.incomplete.length > 0 && (
              <Notice level="caution">
                This file is incomplete: some of what Nya keeps for you could not be read, so it isn’t in the file. What’s missing is below. Nothing was changed.
              </Notice>
            )}
            {phase.notes.map((n, i) => (
              <Notice key={i} level="caution">
                {n}
              </Notice>
            ))}
          </>
        )}
      </div>
      {phase.kind === 'error' && (
        <Notice level="critical" role="alert">
          {phase.message}
        </Notice>
      )}

      <p className="helper">
        Up to {DOWNLOADS_PER_WINDOW} downloads an hour.{' '}
        <a href={FORMAT_GUIDE} target="_blank" rel="noreferrer">
          What each field means
        </a>
      </p>
    </>
  );
  return embedded ? (
    <div className="download-card stack">{form}</div>
  ) : (
    <div className="card stack download-card">
      <div className="card-header">
        <h2>Download my data</h2>
      </div>
      {form}
    </div>
  );
}
