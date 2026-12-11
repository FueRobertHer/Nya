'use client';

// The two choices the download card (components/DownloadMyData.tsx) adds to
// a format: which account an OFX statement is of, and a passphrase that
// protects the file. Views only, with the rules they show taken from
// lib/download-options.ts, which the route (app/api/my-data) checks again.
//
// A LOST PASSPHRASE IS A LOST FILE. Nya never keeps it, so the card says so
// beside the fields (a caution), asks for it twice, and says how to open the
// file afterwards: on Nya's own page, which needs no sign-in and never uploads
// the file (app/open-download), or with the age app. The length is said once:
// in the tip while the passphrase is long enough, else in what is missing.
//
// The account picker is the OFX choice's own field, under its row in the
// format's radio rows (components/RadioRows.tsx), why only some accounts are
// offered behind its "Why". The passphrase fields are a stack of their own,
// as Receipts and documents (components/ReceiptsCard.tsx) shows them too.

import { OPEN_DOWNLOAD_PATH, PASSPHRASE_MIN, ofxKindOf, passphraseLength } from '@/lib/download-options';
import { endText, type EndedAccount } from './AccountLifecycle';
import { Notice } from './TotalCaveats';
import { Why } from './Why';

/** An account as the card offers it, from what the dashboard shows. `ended`:
 *  when it ended (#50), as the Accounts tab says it ("Closed Sep 1"). */
export type DownloadAccount = { account_id: string; name: string; institution_name: string; type: string; mask: string | null; ended?: string };

/**
 * The accounts the card offers: the live ones, and those that ended, which
 * the live list no longer holds (lib/lifecycle.ts applyLifecycle) though a
 * statement of one, a card closed or a joint account divided, is what moving
 * to another app needs most. Each once, an ended one labelled with its end;
 * its statement says the rest (lib/ofx-export.ts endedNote).
 */
export function downloadAccounts(live: readonly DownloadAccount[], ended: readonly EndedAccount[]): DownloadAccount[] {
  const endOf = new Map(ended.map((e) => [e.account_id, endText(e.lifecycle)]));
  const out = live.map((a) => (endOf.has(a.account_id) ? { ...a, ended: endOf.get(a.account_id) } : a));
  const listed = new Set(out.map((a) => a.account_id));
  for (const e of ended) {
    if (listed.has(e.account_id) || !e.type) continue;
    out.push({ account_id: e.account_id, name: e.label.name || 'Account', institution_name: e.label.institution, type: e.type, mask: e.label.mask, ended: endOf.get(e.account_id) });
  }
  return out;
}

/** The accounts an OFX statement can be made of (bank accounts and cards),
 *  by institution, then name. */
export function ofxAccounts(accounts: readonly DownloadAccount[]): DownloadAccount[] {
  return accounts
    .filter((a) => ofxKindOf(a.type) !== null)
    .sort((a, b) => a.institution_name.localeCompare(b.institution_name) || a.name.localeCompare(b.name) || (a.account_id < b.account_id ? -1 : 1));
}

/** "Chase · Checking ••1111", and "· Closed Sep 1" for one that ended. */
export const accountLabel = (a: DownloadAccount) => `${a.institution_name} · ${a.name}${a.mask ? ` ••${a.mask}` : ''}${a.ended ? ` · ${a.ended}` : ''}`;

/**
 * For a passphrase field: nothing offers to save it as this site's password,
 * or fills that password in, since it is the file's and not the app's.
 * "new-password" would invite a browser to make one up and save it, and
 * beside the shared password's field the card looks like a form that changes
 * the app's own. "off" for browsers; the rest are the marks password managers
 * look for (1Password, LastPass, Bitwarden, Dashlane).
 */
export const NOT_A_SIGN_IN = {
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const;

/** Why the passphrase can't be used yet, in words, or null when it can. */
export function passphraseHint(passphrase: string, confirm: string): string | null {
  if (passphraseLength(passphrase) < PASSPHRASE_MIN) return `Use at least ${PASSPHRASE_MIN} characters.`;
  if (passphrase.trim() === '') return 'Use words, not only spaces.';
  if (confirm !== passphrase) return confirm ? 'The two don’t match.' : 'Type it again below.';
  return null;
}

/** The account a statement is of: the one chosen, while it is still offered,
 *  else the first. */
export function chosenAccount(accounts: readonly DownloadAccount[], chosen: string | null): DownloadAccount | null {
  const offered = ofxAccounts(accounts);
  return offered.find((a) => a.account_id === chosen) ?? offered[0] ?? null;
}

export function OfxAccountPicker({
  accounts,
  value,
  onChange,
  disabled,
}: {
  accounts: readonly DownloadAccount[];
  value: string | null;
  onChange: (account_id: string) => void;
  disabled: boolean;
}) {
  const offered = ofxAccounts(accounts);
  const current = chosenAccount(accounts, value);
  return (
    <>
      {current ? (
        <label className="field">
          Account
          <select value={current.account_id} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
            {offered.map((a) => (
              <option key={a.account_id} value={a.account_id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="empty-note">There’s no bank account or card to make a statement of.</p>
      )}
      <Why label="Which accounts can export OFX">
        <p>
          Bank accounts and cards only, those that ended too, with every transaction Nya stored. A loan has no statement in
          the OFX money apps read, and an investment account’s needs its holdings and trades, which Nya doesn’t write, so
          neither is offered: their history is in the JSON file.
        </p>
      </Why>
    </>
  );
}

export function PassphraseFields({
  on,
  onToggle,
  passphrase,
  onPassphrase,
  confirm,
  onConfirm,
  disabled,
}: {
  on: boolean;
  onToggle: (on: boolean) => void;
  passphrase: string;
  onPassphrase: (s: string) => void;
  confirm: string;
  onConfirm: (s: string) => void;
  disabled: boolean;
}) {
  const hint = on ? passphraseHint(passphrase, confirm) : null;
  // What is missing says the length while it is short ("Use at least 12
  // characters."), so the tip doesn't say it again.
  const short = on && passphraseLength(passphrase) < PASSPHRASE_MIN;
  return (
    <div className="download-protect stack tight">
      <label className="quick-add-check">
        <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
        <span>Protect the file with a passphrase</span>
      </label>
      {on && (
        <>
          <label className="field">
            Passphrase
            <input type="password" {...NOT_A_SIGN_IN} value={passphrase} onChange={(e) => onPassphrase(e.target.value)} disabled={disabled} />
          </label>
          <label className="field">
            Type it again
            <input type="password" {...NOT_A_SIGN_IN} value={confirm} onChange={(e) => onConfirm(e.target.value)} disabled={disabled} />
          </label>
          {hint && <p className="helper">{hint}</p>}
          <p className="helper">
            {short ? '' : `At least ${PASSPHRASE_MIN} characters. `}Four or more words you’ll remember that don’t belong together, with
            spaces between them, make one that is strong and easy to type.
          </p>
          <Notice level="caution">Nya never keeps your passphrase. If you lose it, the file can’t be opened, by you or by anyone running Nya.</Notice>
          <p className="helper">
            The file is saved with .age at the end. Open it on <a href={OPEN_DOWNLOAD_PATH}>Open a protected download</a>,
            which needs no sign-in and never uploads the file, or with the age app (<code>age -d</code>).
          </p>
        </>
      )}
    </div>
  );
}
