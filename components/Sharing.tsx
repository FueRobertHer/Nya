'use client';

// Read-only sharing between connected people (#45, lib/sharing.ts). Two parts:
//   - Settings > Sharing (SharingSettings), opened from Settings or the
//     account menu: in place, an invite link to connect with someone, the
//     people I'm connected with and the blocked; each person in a sheet of
//     their own (components/Sheet.tsx) with what I call them, what they see of
//     mine, per account (not shared, that it exists, balance, or balance and
//     recent transactions) and until when, a preview of exactly what they see,
//     both records of showings (when what I share was shown to them, and when
//     what they share was shown to me), plus Remove and Block, each asked in a
//     level of the sheet before it acts. The list and those controls load
//     without any record: each connection's records are asked for on their
//     own when it is opened, as days in this device's time zone, a few at a
//     time, so no record can stand between anyone and Remove or Block;
//   - "Shared by ..." (components/SharedWithMe.tsx, its own module so that
//     Home doesn't bring this one), on the Accounts tab whenever a connection
//     shares something: their accounts, read-only, and until when. They
//     are fetched only once that part of the page is on screen, since each
//     fetch is counted as a showing in the sharer's record
//     (lib/access-log.ts). A fetch turned away (the limit on reads) or
//     failing keeps what is shown, and says why it couldn't be refreshed.
//     With nothing on screen it says nothing, unless nothing has loaded yet
//     and the last good read on this device had something shared
//     (rememberShares).
// Beside the accounts, the other kinds of share (#45 step 3): a person's sheet's
// choices for them, and what they could work out from all of it together,
// are components/ShareKinds.tsx; how a card draws them, components/SharedViews.tsx.
// Only with Clerk on; with the shared password there's nobody to connect
// with, and both parts render nothing. End dates and the records' days are in
// components/SharingDates.tsx.
//
// Class names avoid "share": ad blockers' social-share filters hide such
// elements (Fanboy's list has ##.share-row).

import { useCallback, useEffect, useId, useRef, useState, type Ref } from 'react';
import { ACCESS_LOG_DAYS, type Level, type RecordSummary } from '@/lib/share-rules';
import { Sheet, SheetFooter } from './Sheet';
import ConfirmSheet from './ConfirmSheet';
import ActionRows from './ActionRows';
import { RowsSkeleton, SharePreviewSkeleton } from './LoadingSkeletons';
import { Notice } from './TotalCaveats';
import { CAUTION, LevelWord } from './ConnectionStatus';
import { InferenceNotes, KindsEditor, kindsText, sameViews, seenText, viewsToSave, type ShareableGoal } from './ShareKinds';
import { sharedKinds, type ShareViews } from '@/lib/share-kinds';
import type { Inference } from '@/lib/share-inference';
import {
  shortDate,
  endFor,
  endAfterDays,
  endLabel,
  ended,
  EndPicker,
  ShowingsRecord,
  deviceTimeZone,
  RENEW_DAYS,
  type EndChoice,
} from './SharingDates';
import { SharedCard, initial, type SharedView } from './SharedWithMe';

export { shortDate } from './SharingDates';
// "Shared by ...", which Home draws, is its own module, so Home doesn't bring
// Settings > Sharing with it; its names are here too, as before.
export {
  SharedAccountItem,
  SharedWithMe,
  SharedWithMeView,
  endedText,
  readSharedWithMe,
  rememberShares,
  rememberedShares,
  sharedProblem,
  sharedSeenKey,
  sharedTxnAmount,
  type SharedPayload,
  type SharedView,
} from './SharedWithMe';

export type Choice = Level | 'none';
export type Connection = {
  id: string;
  label: string;
  introduced_as: string | null;
  since: string;
  sharing: Record<string, Level>;
  /** The other kinds I share with them (lib/share-kinds.ts). */
  views?: ShareViews;
  /** When what I share with them ends (an ISO time, which may have passed),
   *  or null for no end. */
  expires_at: string | null;
};
export type SharingPayload = {
  enabled: boolean;
  connections?: Connection[];
  blocked?: { id: string; label: string }[];
  /** What I can share, and (`waiting`) a shared account a connector feeds
   *  that is only waiting for its balance: its share can be kept or ended,
   *  not begun or changed, until it has one (lib/sharing.ts). */
  accounts?: { id: string; label: string; institution?: string; name?: string; waiting?: true; investment?: true }[];
  /** The goals I could share, and whether they couldn't be read. */
  goals?: ShareableGoal[];
  goals_unreadable?: true;
};
/** Both records of showings on one connection (lib/sharing.ts
 *  connectionRecords), asked for when it is opened. */
export type ConnectionRecords = {
  connection: string;
  /** My record's id, to clear it by when it can't be read; null before the
   *  first record, or when the connection's record id can't be read. */
  record_id: string | null;
  /** When the connection's records began, or null before the first. */
  record_since: string | null;
  /** When what I share was shown to them: my record. */
  shown_to_them: RecordSummary;
  /** When what they share was shown to me: their record, the same one they see. */
  shown_to_me: RecordSummary;
};
/** My records that can't be read and that none of my connections is matched
 *  to, by id, clearable once I confirm; `maybe_connected` when one of my
 *  connections has a record id that can't be read, so one may be its. */
export type DamagedRecords = { damaged: string[]; maybe_connected: boolean };

type ShareableAccount = NonNullable<SharingPayload['accounts']>[number];

/** Accounts by institution, in the order given (the server sorts them). */
function byInstitution(accounts: ShareableAccount[]): [string, ShareableAccount[]][] {
  const groups = new Map<string, ShareableAccount[]>();
  for (const a of accounts) {
    const key = a.institution ?? 'Accounts';
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  return [...groups.entries()];
}

/** "What they see" (lib/sharing.ts previewShare): `view` null when they see
 *  nothing; `inferences`, what they could work out from all of it. */
export type SharePreview = { connection: string; view: SharedView | null; unreadable?: true; inferences?: Inference[]; inferences_unavailable?: true };
export type Invite = { url: string; expires_at: string } | null;

const LEVEL_LABEL: Record<Choice, string> = {
  none: 'Not shared',
  exists: 'That it exists',
  balance: 'Balance',
  transactions: 'Balance and transactions',
};

/** What a person's sheet asks before it acts, in a level of its own: Remove,
 *  Block, or Clear the record (my record of showings on the connection, when
 *  it can't be read). */
export type Asking = 'remove' | 'block' | 'clear';

/** Each level that asks: its title, its question and what the action does,
 *  that it can't be undone, and its button (.btn.danger: none of the three
 *  can be put back from the sheet). Removing or blocking also forgets both
 *  records of showings (lib/sharing.ts removeConnection); a block can be
 *  lifted, but that never brings the connection back. */
const ASKING: Record<Asking, { title: (who: string) => string; question: (who: string) => string; what: string; action: string; busy: string }> = {
  remove: {
    title: (who) => `Remove ${who}`,
    question: (who) => `Remove ${who}?`,
    what: 'Everything shared both ways ends, and both records of showings go with it. This can’t be undone.',
    action: 'Remove',
    busy: 'Removing…',
  },
  block: {
    title: (who) => `Block ${who}`,
    question: (who) => `Block ${who}?`,
    what: 'Everything shared both ways ends, and they can’t connect with you again. Both records of showings go with it, and unblocking them later doesn’t bring this connection back.',
    action: 'Block',
    busy: 'Blocking…',
  },
  clear: {
    title: () => 'Clear the record',
    question: () => 'Clear this record?',
    what: 'It can’t be read, so nothing readable is lost, and the next showing starts a new one. This can’t be undone.',
    action: 'Clear',
    busy: 'Clearing…',
  },
};

/** The level a person's sheet is on: theirs, What they see, or one that asks. */
type SheetAt = 'person' | 'preview' | Asking;
const asks = (at: SheetAt): at is Asking => at !== 'person' && at !== 'preview';

/** Where a failed action is said: beside Save, in the footer of the sheet or
 *  level that asked, or (null) where the person is: the list, or the top of
 *  a person's sheet. */
type FailedAt = 'save' | 'confirm' | null;

/** Where focus goes once a change is drawn: a card's title, a done line, the
 *  Cancel of a level that asks, or the row that opened a level just left. */
type Landing = 'people' | 'blocked' | 'list-done' | 'sheet-done' | 'cancel' | Asking | 'preview';

async function send(method: string, path: string, body: unknown): Promise<{ ok: boolean; body: any }> {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  return { ok: !!res?.ok, body: await res?.json().catch(() => null) };
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

/** A done notice's icon. */
const CHECK = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

/** A phone's own share menu (Messages and the like). Only on touch screens:
 *  desktop browsers have one too, but there copying is what people expect. */
function touchShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

/** Hands the link on: the share menu on a phone, else the clipboard, else
 *  selects it for copying by hand. True when it went somewhere. */
async function sendLink(url: string, field: HTMLInputElement | null): Promise<boolean> {
  try {
    if (touchShare()) {
      await navigator.share({ url, title: 'Connect with me on Nya' });
      return true;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // Dismissed, or the clipboard refused.
  }
  field?.focus();
  field?.select();
  return false;
}

/** The end choice a connection's settings open with: as saved, if it has one. */
const savedChoice = (c: Connection): EndChoice => (c.expires_at ? 'keep' : 'none');

/** The value, or the last one that wasn't null: what a closing sheet keeps
 *  showing while it slides out. */
function useLast<T>(value: T | null): T | null {
  const last = useRef<T | null>(value);
  if (value !== null) last.current = value;
  return last.current;
}

/** Settings > Sharing (docs/design/information-architecture.md#settings): the
 *  list in place (the invite, the people, the blocked), and each person in a
 *  sheet of their own, with "What they see" as its second level, and Remove,
 *  Block and Clear the record each asking first in a level of their own.
 *  Clearing the damaged records no one is matched to asks from the list, in
 *  a sheet of its own (components/ConfirmSheet.tsx). Loads as the section
 *  opens: Settings mounts a section only while it is open. */
export function SharingSettings() {
  const [data, setData] = useState<SharingPayload | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // Whose sheet is open now, for a save that ends after it was closed or
  // another was opened: its line and focus are for that sheet alone.
  const openNow = useRef<string | null>(null);
  useEffect(() => {
    openNow.current = selected;
  }, [selected]);
  const [draft, setDraft] = useState<Record<string, Choice>>({});
  // The level every account was just set to at once, said until Save, a
  // change to one account, or the sheet closing.
  const [allSet, setAllSet] = useState<Choice | null>(null);
  // The other kinds, as being chosen (lib/share-kinds.ts).
  const [viewsDraft, setViewsDraft] = useState<ShareViews>({});
  const [labelDraft, setLabelDraft] = useState('');
  const [endChoice, setEndChoice] = useState<EndChoice>('none');
  const [endDay, setEndDay] = useState('');
  const [invite, setInvite] = useState<Invite>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Where the error is said (FailedAt).
  const [errorAt, setErrorAt] = useState<FailedAt>(null);
  const [notice, setNotice] = useState('');
  // "What they see": a level below the connection.
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<SharePreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  // A level of the person's sheet that asks before it acts.
  const [confirm, setConfirm] = useState<Asking | null>(null);
  // The list's damaged records, asked about in a sheet of their own: what
  // was asked about, kept while the sheet slides away.
  const [clearAsk, setClearAsk] = useState<DamagedRecords | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const confirmErrorId = useId();
  // Which preview request is the latest: an older answer that comes back
  // after a newer one (go back, save, look again) is dropped.
  const asked = useRef(0);
  // The open connection's records, asked for on their own when it opens, and
  // the damaged records no connection is matched to, asked for apart: neither
  // can stop the list and its controls loading. The latest records request
  // wins, as with the preview.
  const [records, setRecords] = useState<{ id: string; data: ConnectionRecords | null; failed: boolean } | null>(null);
  const askedRecords = useRef(0);
  const [damaged, setDamaged] = useState<DamagedRecords | null>(null);
  // The People card's title, where focus goes once a person is removed or
  // blocked: the row that opened their sheet is gone with them. The Blocked
  // card's, where it goes once someone is unblocked (People's, when that was
  // the last and the card is gone). The done lines, the Cancel of a level
  // that asks, and the rows that open the sheet's levels, for focus to come
  // back to.
  const people = useRef<HTMLHeadingElement>(null);
  const blockedTitle = useRef<HTMLHeadingElement>(null);
  const listDone = useRef<HTMLDivElement>(null);
  const sheetDone = useRef<HTMLDivElement>(null);
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const rows = useRef<Partial<Record<Asking | 'preview', HTMLButtonElement | null>>>({});
  const rowRef = useCallback(
    (key: Asking | 'preview') => (el: HTMLButtonElement | null) => {
      rows.current[key] = el;
    },
    []
  );
  // Where focus goes, once what follows the change is drawn: only then is it
  // known whether the Blocked card is still there, and the line or the button
  // to land on is on the page. After the sheet's own focus on its panel, as a
  // level changes: this effect is its parent's, so it runs after.
  const [landing, setLanding] = useState<Landing | null>(null);
  useEffect(() => {
    if (!landing) return;
    if (landing === 'cancel') confirmCancel.current?.focus({ preventScroll: true });
    else if (landing === 'people') people.current?.focus();
    else if (landing === 'blocked') (blockedTitle.current ?? people.current)?.focus();
    else if (landing === 'list-done') listDone.current?.focus();
    else if (landing === 'sheet-done') sheetDone.current?.focus();
    else rows.current[landing]?.focus();
    setLanding(null);
  }, [landing]);

  const load = useCallback(async () => {
    const res = await fetch('/api/connections').catch(() => null);
    const body: SharingPayload | null = res?.ok ? await res.json().catch(() => null) : null;
    if (!body) return setError('Could not load sharing.');
    setError('');
    setData(body);
    setSelected((s) => (s && body.connections?.some((c) => c.id === s) ? s : null));
  }, []);
  const loadDamaged = useCallback(async () => {
    const res = await fetch('/api/connections/access-log').catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    // Without an answer the notice is left out: the rest works as it was.
    setDamaged(body && Array.isArray(body.damaged) ? body : null);
  }, []);
  const loadRecords = useCallback(async (id: string, all = false) => {
    const mine = ++askedRecords.current;
    // "Show all" keeps what is there while the rest comes.
    setRecords((r) => (all && r?.id === id ? r : { id, data: null, failed: false }));
    const zone = encodeURIComponent(deviceTimeZone());
    const res = await fetch(`/api/connections/records?id=${encodeURIComponent(id)}&tz=${zone}${all ? '&all=1' : ''}`).catch(() => null);
    const body: ConnectionRecords | null = res?.ok ? await res.json().catch(() => null) : null;
    if (askedRecords.current !== mine) return; // another was asked for since
    setRecords((r) => (body ? { id, data: body, failed: false } : { id, data: r?.id === id ? r.data : null, failed: true }));
  }, []);
  useEffect(() => {
    load();
    loadDamaged();
  }, [load, loadDamaged]);

  // Opening a connection starts its draft from what is saved, on its own level.
  const openConnection = useCallback(
    (id: string) => {
      const c = data?.connections?.find((c) => c.id === id);
      if (!c) return;
      setDraft(Object.fromEntries((data?.accounts ?? []).map((a) => [a.id, c.sharing[a.id] ?? 'none'])));
      setViewsDraft(c.views ?? {});
      setLabelDraft(c.label);
      setEndChoice(savedChoice(c));
      setEndDay('');
      setPreviewing(false);
      setAllSet(null);
      setConfirm(null);
      setNotice('');
      setError('');
      setErrorAt(null);
      setSelected(id);
      loadRecords(id);
    },
    [data, loadRecords]
  );

  // Sends a change, then reads the list again; its buttons wait for both.
  // What was done is said once it is drawn; a failure, where `at` says.
  const act = useCallback(
    async (method: string, path: string, body: unknown, done: string, at: FailedAt = null) => {
      setBusy(true);
      setError('');
      setErrorAt(null);
      setNotice('');
      const res = await send(method, path, body);
      if (!res.ok) {
        setBusy(false);
        setError(res.body?.error ?? 'Something went wrong.');
        setErrorAt(at);
        return null;
      }
      try {
        await load();
      } finally {
        setBusy(false);
      }
      setNotice(done);
      return res.body;
    },
    [load]
  );

  // Always what is saved, never the draft: it is what they see.
  const openPreview = useCallback(async (id: string) => {
    const mine = ++asked.current;
    setPreviewing(true);
    setPreview(null);
    setPreviewError('');
    const res = await fetch(`/api/connections/preview?id=${encodeURIComponent(id)}`).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (asked.current !== mine) return; // another was asked for since
    if (!res?.ok || !body) return setPreviewError(body?.error ?? 'Could not show what they see.');
    setPreview(body);
  }, []);

  // Clears records of mine that can't be read, once asked (the level of a
  // person's sheet, or the list's sheet). Done, the line saying so takes
  // focus; a failure stays in the footer of what asked.
  const clearRecords = useCallback(
    async (ids: string[], from: 'sheet' | 'list') => {
      setBusy(true);
      setError('');
      setErrorAt(null);
      setNotice('');
      let failed = '';
      for (const id of ids) {
        const res = await send('DELETE', '/api/connections/access-log', { id });
        if (!res.ok) failed ||= res.body?.error ?? 'Something went wrong.';
      }
      try {
        await Promise.all([load(), loadDamaged(), ...(selected ? [loadRecords(selected)] : [])]);
      } finally {
        setBusy(false);
      }
      if (failed) {
        setError(failed);
        setErrorAt('confirm');
        return;
      }
      setNotice(ids.length === 1 ? 'Cleared.' : 'Cleared them.');
      if (from === 'sheet') setConfirm(null);
      else setClearOpen(false);
      setLanding(from === 'sheet' ? 'sheet-done' : 'list-done');
    },
    [load, loadDamaged, loadRecords, selected]
  );

  // Removes, blocks (each asked first, in a level of the person's sheet) or
  // (block null) unblocks. A person removed or blocked takes the sheet with
  // them, and focus goes to the People card, under the line saying what was
  // done. Their sheet keeps the level that asked while it slides away.
  const remove = useCallback(
    async (id: string, block: boolean | null) => {
      const done = await act(
        'DELETE',
        '/api/connections',
        { id, block: block === true },
        block ? 'Blocked.' : block === null ? 'Unblocked.' : 'Removed.',
        block === null ? null : 'confirm'
      );
      if (!done) return;
      if (block !== null) setSelected(null);
      setLanding(block === null ? 'blocked' : 'people');
    },
    [act]
  );

  // Into a level that asks, Cancel first and with focus; back out of it to
  // the row that opened it. What the last try said was about the other.
  const ask = (what: Asking) => {
    if (busy) return;
    setError('');
    setErrorAt(null);
    setNotice('');
    setConfirm(what);
    setLanding('cancel');
  };
  const leaveConfirm = () => {
    if (busy || !confirm) return;
    setError('');
    setErrorAt(null);
    setConfirm(null);
    setLanding(confirm);
  };
  // Closing the sheet (Close, Escape or Cancel) drops what wasn't saved: the
  // next open starts from what is. Not while a level that asked acts.
  const closeSheet = () => {
    if (confirm && busy) return;
    setSelected(null);
    setAllSet(null);
    setConfirm(null);
    setNotice('');
    setError('');
    setErrorAt(null);
  };

  const current = data?.connections?.find((c) => c.id === selected) ?? null;
  // What the sheet shows while it slides out, once closed: the person, and
  // the level it was on.
  const shown = useLast(current);
  const at = useLast<SheetAt>(current ? (confirm ?? (previewing ? 'preview' : 'person')) : null) ?? 'person';
  const accounts = data?.accounts ?? [];
  // Unsaved changes to what they see: the preview shows what is saved.
  const unsaved =
    !!current &&
    (accounts.some((a) => (draft[a.id] ?? 'none') !== (current.sharing[a.id] ?? 'none')) ||
      !sameViews(viewsDraft, current.views) ||
      (endFor(endChoice, endDay) !== undefined && !(endChoice === 'none' && current.expires_at === null)));
  // My unreadable record on the open connection, for Clear the record.
  const recordId = current && records?.id === current.id ? (records.data?.record_id ?? null) : null;
  const confirmFailed = errorAt === 'confirm' && error !== '';
  // A level that asks: its footer, the way out first and the action last.
  const askFooter = (what: Asking) => (
    <>
      {confirmFailed && (
        <div className="sheet-footer-note" id={confirmErrorId}>
          <Notice level="critical" role="alert">
            {error}
          </Notice>
        </div>
      )}
      <button type="button" ref={confirmCancel} className="btn secondary" onClick={leaveConfirm} disabled={busy}>
        Cancel
      </button>
      <button
        type="button"
        className="btn danger"
        onClick={() => {
          if (!current) return;
          if (what !== 'clear') remove(current.id, what === 'block');
          else if (recordId) clearRecords([recordId], 'sheet');
        }}
        disabled={busy || (what === 'clear' && !recordId)}
        aria-describedby={confirmFailed ? confirmErrorId : undefined}
      >
        {busy ? ASKING[what].busy : ASKING[what].action}
      </button>
    </>
  );
  return (
    <>
      <SharingListView
        data={data}
        invite={invite}
        busy={busy}
        // What was done, or went wrong, on the list; a person's sheet, or the
        // sheet asking to clear, says its own while it is open.
        error={selected || errorAt === 'confirm' ? '' : error}
        notice={selected ? '' : notice}
        damaged={damaged}
        peopleRef={people}
        blockedRef={blockedTitle}
        doneRef={listDone}
        onOpen={openConnection}
        onInvite={async (fromName, theirLabel) => {
          const body = await act('POST', '/api/connections/invite', { from_name: fromName, their_label: theirLabel }, '');
          if (body) setInvite(body);
        }}
        onClearDamaged={() => {
          if (busy || !damaged) return;
          setError('');
          setErrorAt(null);
          setNotice('');
          setClearAsk(damaged);
          setClearOpen(true);
        }}
        onUnblock={(id) => remove(id, null)}
      />
      <ConfirmSheet
        open={clearOpen}
        title="Clear what can’t be read"
        action="Clear"
        busyAction="Clearing…"
        danger
        busy={busy}
        error={clearOpen && confirmFailed ? error : null}
        onConfirm={() => {
          const ids = damaged?.damaged ?? [];
          if (ids.length > 0) clearRecords(ids, 'list');
          else setClearOpen(false);
        }}
        onCancel={() => {
          setClearOpen(false);
          setError('');
          setErrorAt(null);
        }}
      >
        <p>Clear what can’t be read?</p>
        <p className="helper">
          {clearAsk?.maybe_connected ? 'Nothing readable is lost.' : 'It belongs to no one you’re connected with now, and nothing readable is lost.'} This can’t be undone.
        </p>
      </ConfirmSheet>
      {data && (
        <Sheet
          open={!!current}
          title={shown ? (at === 'person' ? shown.label : at === 'preview' ? `What ${shown.label} sees` : ASKING[at].title(shown.label)) : 'Sharing'}
          level={at}
          onClose={closeSheet}
          onBack={
            at === 'person'
              ? undefined
              : at === 'preview'
                ? () => {
                    setPreviewing(false);
                    setLanding('preview');
                  }
                : leaveConfirm
          }
          // A level that asks has its own footer, and no ConnectionView under
          // it: a mounted SheetFooter would put Cancel and Save beside it.
          footer={asks(at) ? askFooter(at) : undefined}
        >
          {shown &&
            (asks(at) ? (
              <div className="stack">
                <p>{ASKING[at].question(shown.label)}</p>
                <p className="helper">{ASKING[at].what}</p>
              </div>
            ) : at === 'preview' ? (
              <PreviewView who={shown.label} expiresAt={shown.expires_at} preview={preview} error={previewError} unsaved={unsaved} />
            ) : (
              <ConnectionView
                data={data}
                current={shown}
                draft={draft}
                viewsDraft={viewsDraft}
                labelDraft={labelDraft}
                endChoice={endChoice}
                endDay={endDay}
                busy={busy}
                saveError={errorAt === 'save' ? error : ''}
                bodyError={errorAt === null ? error : ''}
                notice={notice}
                doneRef={sheetDone}
                onChoose={(id, c) => {
                  setDraft((d) => ({ ...d, [id]: c }));
                  setAllSet(null);
                }}
                allSet={allSet}
                onChooseAll={(ids, c) => {
                  setDraft((d) => ({ ...d, ...Object.fromEntries(ids.map((id) => [id, c])) }));
                  setAllSet(c);
                }}
                onViews={setViewsDraft}
                onLabel={setLabelDraft}
                onEndChoice={setEndChoice}
                onEndDay={setEndDay}
                onSave={async () => {
                  if (!current) return;
                  const id = current.id;
                  const expires_at = endFor(endChoice, endDay);
                  const saved = await act(
                    'PUT',
                    '/api/connections',
                    { id: current.id, label: labelDraft, accounts: draft, views: viewsToSave(viewsDraft), ...(expires_at !== undefined ? { expires_at } : {}) },
                    'Saved.',
                    'save'
                  );
                  if (!saved || openNow.current !== id) return;
                  // What is saved now: a choice like "7 days" isn't sent again with the next save.
                  if (expires_at !== undefined) setEndChoice(expires_at === null ? 'none' : 'keep');
                  setAllSet(null);
                  setLanding('sheet-done');
                }}
                onCancel={closeSheet}
                onRenew={async () => {
                  if (!current) return;
                  const id = current.id;
                  const expires_at = endAfterDays(RENEW_DAYS);
                  const renewed = await act('PUT', '/api/connections', { id, expires_at }, `Renewed until ${endLabel(expires_at)}.`);
                  if (!renewed || openNow.current !== id) return;
                  setEndChoice('keep');
                  setLanding('sheet-done');
                }}
                onPreview={() => {
                  if (!current) return;
                  setNotice('');
                  setError('');
                  setErrorAt(null);
                  openPreview(current.id);
                }}
                records={records && records.id === shown.id ? records.data : null}
                recordsFailed={!!(records && records.id === shown.id && records.failed)}
                onShowAll={() => {
                  if (current) loadRecords(current.id, true);
                }}
                onAsk={ask}
                rowRef={rowRef}
              />
            ))}
        </Sheet>
      )}
    </>
  );
}

/** The list, in place on Settings > Sharing: how sharing works, the invite,
 *  the people (each a row that opens their sheet) and the blocked. What the
 *  list's actions did, or why they failed, is said once at its top, in one
 *  status region. */
export function SharingListView({
  data,
  invite,
  busy,
  error,
  notice,
  damaged,
  peopleRef,
  blockedRef,
  doneRef,
  onOpen,
  onInvite,
  onClearDamaged,
  onUnblock,
}: {
  data: SharingPayload | null;
  invite: Invite;
  busy: boolean;
  error: string;
  notice: string;
  /** My damaged records no connection is matched to, or null when that
   *  isn't known (still loading, or it couldn't be). */
  damaged: DamagedRecords | null;
  /** The People card's title, for focus to land on. */
  peopleRef?: Ref<HTMLHeadingElement>;
  /** The Blocked card's title, for focus to land on. */
  blockedRef?: Ref<HTMLHeadingElement>;
  /** The line saying what was done, for focus to land on. */
  doneRef?: Ref<HTMLDivElement>;
  onOpen: (id: string) => void;
  onInvite: (fromName: string, theirLabel: string) => void;
  /** Asks to clear my unreadable records that belong to no connection now,
   *  in a sheet that confirms. */
  onClearDamaged: () => void;
  onUnblock: (id: string) => void;
}) {
  const [fromName, setFromName] = useState('');
  const [theirLabel, setTheirLabel] = useState('');
  const [sent, setSent] = useState(false);
  if (!data) {
    if (error) return <Notice level="critical">{error}</Notice>;
    return (
      <div className="stack" aria-busy="true">
        <section className="card stack" aria-hidden="true">
          <div className="card-header">
            <h2>
              <span className="skeleton rows-skeleton-title" />
            </h2>
          </div>
          <RowsSkeleton count={2} />
        </section>
        <p className="visually-hidden" role="status">
          Loading
        </p>
      </div>
    );
  }
  if (!data.enabled) return <p className="empty-note">Sharing needs accounts; this app signs in with a shared password.</p>;
  const accounts = data.accounts ?? [];
  const connections = data.connections ?? [];
  const blocked = data.blocked ?? [];
  const unmatched = damaged?.damaged ?? [];
  return (
    <div className="stack">
      <div className="stack tight">
        <p className="helper">They see only the accounts you choose, read-only. Nobody else in the app can find you.</p>
        {unmatched.length > 0 && (
          <div className="notice caution">
            {CAUTION}
            <div className="stack tight">
              <LevelWord level="caution" />
              <p>
                {damaged?.maybe_connected
                  ? unmatched.length === 1
                    ? 'A record of showings can’t be read, and Nya can’t tell whose it is: someone you’re no longer connected with, or someone whose record id can’t be read.'
                    : `${unmatched.length} records of showings can’t be read, and Nya can’t tell whose they are: people you’re no longer connected with, or someone whose record id can’t be read.`
                  : unmatched.length === 1
                    ? 'A record of showings from someone you’re no longer connected with can’t be read.'
                    : `${unmatched.length} records of showings from people you’re no longer connected with can’t be read.`}
              </p>
              <div className="btn-row">
                <button className="btn secondary" onClick={onClearDamaged} disabled={busy}>
                  {unmatched.length === 1 ? 'Clear it' : 'Clear them'}
                </button>
              </div>
            </div>
          </div>
        )}
        {/* What the list's actions did: a failure is an alert as it appears;
            what was done goes in a region always on the page, so a line put
            in it is read out. */}
        {error && (
          <Notice level="critical" role="alert">
            {error}
          </Notice>
        )}
        <div role="status">
          {notice && (
            <div className="notice done" ref={doneRef} tabIndex={-1}>
              {CHECK}
              <div>
                <LevelWord level="done" />
                {notice}
              </div>
            </div>
          )}
        </div>
      </div>
      <section className="card stack" aria-labelledby="sharing-invite-title">
        <div className="card-header">
          <h2 id="sharing-invite-title">Invite someone</h2>
        </div>
        <label className="field">
          Your name, as they’ll see it
          <input value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="Optional" maxLength={40} />
        </label>
        <label className="field">
          What you call them
          <input value={theirLabel} onChange={(e) => setTheirLabel(e.target.value)} placeholder="Optional" maxLength={40} />
        </label>
        <div className="btn-row">
          <button className="btn" onClick={() => onInvite(fromName, theirLabel)} disabled={busy}>
            Create invite link
          </button>
        </div>
        {invite && (
          <>
            <div className="invite-link">
              <input readOnly value={invite.url} aria-label="Invite link" onFocus={(e) => e.target.select()} />
              <button
                className="secondary"
                onClick={async (e) => {
                  const field = e.currentTarget.previousElementSibling as HTMLInputElement | null;
                  const ok = await sendLink(invite.url, field);
                  if (!ok) return;
                  setSent(true);
                  setTimeout(() => setSent(false), 2000);
                }}
              >
                {sent ? (touchShare() ? 'Sent' : 'Copied') : touchShare() ? 'Send' : 'Copy'}
              </button>
            </div>
            <p className="helper">Send it to them yourself. It works once, until {new Date(invite.expires_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.</p>
          </>
        )}
      </section>
      <section className="card stack" aria-labelledby="sharing-people-title">
        <div className="card-header">
          <h2 id="sharing-people-title" ref={peopleRef} tabIndex={-1}>
            People
          </h2>
        </div>
        {connections.length === 0 ? (
          <p className="empty-note">No one yet. Create an invite link and send it to them.</p>
        ) : (
          <ul className="list-rows">
            {connections.map((c) => {
              const seen = accounts.filter((a) => !a.waiting && c.sharing[a.id]).length;
              const sees = seenText(seen, c.views);
              const what =
                sees === null
                  ? 'Sees none of your accounts'
                  : ended(c.expires_at)
                    ? `Ended ${endLabel(c.expires_at!)}`
                    : `Sees ${sees}${c.expires_at ? ` until ${endLabel(c.expires_at)}` : ''}`;
              return (
                <li key={c.id}>
                  <button className="list-row" aria-haspopup="dialog" onClick={() => onOpen(c.id)}>
                    <span className="avatar" aria-hidden="true">
                      {initial(c.label)}
                    </span>
                    <span className="list-row-text">
                      <span className="list-row-title">{c.label}</span>
                      <span className="list-row-sub">
                        {what} · since {shortDate(c.since)}
                      </span>
                    </span>
                    <Chevron />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {blocked.length > 0 && (
        <section className="card stack" aria-labelledby="sharing-blocked-title">
          <div className="card-header">
            <h2 id="sharing-blocked-title" ref={blockedRef} tabIndex={-1}>
              Blocked
            </h2>
          </div>
          <ul className="list-rows">
            {blocked.map((b) => (
              <li key={b.id}>
                {/* Not a button itself: its one action is Unblock, beside it. */}
                <div className="list-row">
                  <span className="avatar small" aria-hidden="true">
                    {initial(b.label)}
                  </span>
                  <span className="list-row-text">
                    <span className="list-row-title">{b.label}</span>
                  </span>
                  <button className="btn secondary" onClick={() => onUnblock(b.id)} disabled={busy}>
                    Unblock
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Sets every account listed here that has a balance to one level at once,
 *  in the draft: Save sends it, as it does one account's choice. A chip per
 *  level, each a button of its own, so the arrow keys never change anything.
 *  A chip is on only while every account it sets is at its level, and
 *  pressing it then changes nothing. An account waiting for its balance keeps
 *  its own choice: the server refuses a new level for a paused share, and one
 *  ended can't begin again until it has a balance. Hidden accounts aren't
 *  listed, so never among them. No class starting "share" (ad blockers hide
 *  those), and not peer-row. */
export function LevelAll({
  who,
  settable,
  waiting,
  draft,
  allSet,
  kinds,
  onChooseAll,
}: {
  who: string;
  /** The listed accounts with a balance: what a press sets. */
  settable: ShareableAccount[];
  /** The listed accounts waiting for their balance, named and left alone. */
  waiting: ShareableAccount[];
  draft: Record<string, Choice>;
  /** The level just set, said until Save. */
  allSet: Choice | null;
  /** The other kinds shared, in words ("your net worth"), or ''. */
  kinds: string;
  onChooseAll: (ids: string[], c: Choice) => void;
}) {
  const noteId = useId();
  const levels = settable.map((a) => draft[a.id] ?? 'none');
  const same = levels.every((l) => l === levels[0]) ? levels[0] : null;
  const names = waiting.map((a) => a.name ?? a.label);
  const but =
    names.length === 0
      ? ''
      : ` but ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}, which ${
          names.length === 1 ? 'waits for its balance and keeps its choice' : 'wait for their balances and keep their choices'
        }`;
  const note = `${same ? '' : 'They’re set differently now, so none is picked. '}A choice sets every account listed here${but}. Save sends it.`;
  const said = allSet
    ? `All ${settable.length} set to ${LEVEL_LABEL[allSet]}. Not saved yet: Save sends it.${allSet === 'none' && kinds ? ` ${who} would still see ${kinds}, under More than accounts.` : ''}`
    : '';
  return (
    <fieldset className="level-all" aria-describedby={noteId}>
      <legend>{`Set all ${settable.length} accounts`}</legend>
      <div className="stack tight">
        <div className="chip-row">
          {(Object.keys(LEVEL_LABEL) as Choice[]).map((c) => (
            <button
              key={c}
              type="button"
              className="chip"
              aria-pressed={same === c}
              onClick={() => {
                if (same !== c) onChooseAll(settable.map((a) => a.id), c);
              }}
            >
              {LEVEL_LABEL[c]}
            </button>
          ))}
        </div>
        <p className="helper" id={noteId}>
          {note}
        </p>
        {/* After a press, what it did: always here, so it is read out. */}
        <p className="helper level-all-said" role="status">
          {said}
        </p>
      </div>
    </fieldset>
  );
}

/** One person, in their sheet: what I call them, what they see of mine and
 *  until when, the way to see exactly that (the sheet's second level), both
 *  records of showings, and Remove and Block, each a row that opens a level
 *  asking first. Cancel and Save are its footer (SheetFooter), so What they
 *  see and the levels that ask don't carry them. What a save, a renewal or a
 *  clear did is said at the top, in a region always there; why Save failed,
 *  beside it in the footer. */
export function ConnectionView({
  data,
  current,
  draft,
  viewsDraft = {},
  labelDraft,
  endChoice,
  endDay,
  busy,
  saveError,
  bodyError = '',
  notice,
  doneRef,
  onChoose,
  allSet = null,
  onChooseAll = () => {},
  onViews = () => {},
  onLabel,
  onEndChoice,
  onEndDay,
  onSave,
  onCancel,
  onRenew,
  onPreview,
  records,
  recordsFailed,
  onShowAll,
  onAsk,
  rowRef,
}: {
  data: SharingPayload;
  /** The connection being looked at. */
  current: Connection;
  draft: Record<string, Choice>;
  /** The other kinds, as being chosen. */
  viewsDraft?: ShareViews;
  labelDraft: string;
  endChoice: EndChoice;
  endDay: string;
  busy: boolean;
  /** Why the last Save failed, said beside it. */
  saveError: string;
  /** Why something else failed (a renewal, reading the list again), said at
   *  the top. */
  bodyError?: string;
  /** What the last save, renewal or clear did. */
  notice: string;
  /** The line saying it, for focus to land on. */
  doneRef?: Ref<HTMLDivElement>;
  onChoose: (id: string, c: Choice) => void;
  /** The level every account was just set to at once, until Save. */
  allSet?: Choice | null;
  /** Sets these accounts to one level, in the draft. */
  onChooseAll?: (ids: string[], c: Choice) => void;
  onViews?: (views: ShareViews) => void;
  onLabel: (label: string) => void;
  onEndChoice: (c: EndChoice) => void;
  onEndDay: (day: string) => void;
  onSave: () => void;
  /** Leaves the sheet, dropping what wasn't saved, as closing it does. */
  onCancel: () => void;
  /** Gives an ended share another RENEW_DAYS, as it was. */
  onRenew: () => void;
  onPreview: () => void;
  /** The open connection's records: null while they load, or when they
   *  couldn't be (recordsFailed). */
  records: ConnectionRecords | null;
  recordsFailed: boolean;
  /** Asks for every day of the open connection's records. */
  onShowAll: () => void;
  /** Opens the level that asks before Remove, Block or Clear the record. */
  onAsk: (what: Asking) => void;
  /** The rows that open the sheet's levels, for focus to come back to. */
  rowRef?: (key: Asking | 'preview') => Ref<HTMLButtonElement>;
}) {
  const accounts = data.accounts ?? [];
  const waitId = useId();
  const failedId = useId();

  // What they can see now: a share on an account I've since hidden, or on
  // one waiting for its balance, is paused. One waiting is listed only
  // where it is shared, to keep or end.
  const seen = accounts.filter((a) => !a.waiting && current.sharing[a.id]).length;
  const listed = accounts.filter((a) => !a.waiting || current.sharing[a.id]);
  // What setting them all at once reaches: those listed with a balance. One
  // waiting keeps its own choice (PR 5 of the Settings plan, LevelAll).
  const settable = listed.filter((a) => !a.waiting);
  // What they can see now, in words: accounts, and the other kinds.
  const sees = seenText(seen, current.views);
  const over = sees !== null && ended(current.expires_at);
  // What Save waits on: the day, once "Until a date you choose" is picked.
  const waits = endChoice === 'date' && endFor('date', endDay) === undefined ? 'To save, choose the last day they can see it.' : null;
  const describedBy = [waits ? waitId : '', saveError ? failedId : ''].filter(Boolean).join(' ') || undefined;
  const canClear = !!(records && records.shown_to_them.days === null && records.shown_to_them.problem === 'unreadable' && records.record_id);
  return (
    <>
      <div className="stack loose">
        <div className="stack tight">
          {bodyError && (
            <Notice level="critical" role="alert">
              {bodyError}
            </Notice>
          )}
          {/* What a save, a renewal or a clear did: a region always here, so
              a line put in it is read out; focus goes to the line. */}
          <div role="status">
            {notice && (
              <Notice level="done" ref={doneRef} tabIndex={-1}>
                {notice}
              </Notice>
            )}
          </div>
          <label className="field">
            What you call them
            <input value={labelDraft} onChange={(e) => onLabel(e.target.value)} maxLength={40} />
          </label>
          <p className="helper">
            {current.introduced_as ? `They introduced themselves as “${current.introduced_as}”. ` : 'They didn’t give a name. '}
            Connected {shortDate(current.since)}.
          </p>
        </div>
        <div className="stack tight">
          <h3 className="section-label">What they can see</h3>
          {over ? (
            // Paused, and needs the person: a caution, with its one action in it.
            <Notice level="caution">
              <div className="stack tight">
                <p>
                  Ended {endLabel(current.expires_at!)}: {current.label} sees {sharedKinds(current.views).length > 0 ? 'nothing of yours' : 'none of your accounts'} now. Your
                  choices below are kept.
                </p>
                <div className="btn-row">
                  <button type="button" className="btn secondary" onClick={onRenew} disabled={busy}>
                    Renew until {endLabel(endAfterDays(RENEW_DAYS))}
                  </button>
                </div>
              </div>
            </Notice>
          ) : (
            <p className="helper">
              {sees === null
                ? `${current.label} can’t see any of your accounts.`
                : `${current.label} can see ${sees}, read-only${current.expires_at ? `, until ${endLabel(current.expires_at)}` : ''}.`}
            </p>
          )}
          {settable.length >= 2 && (
            <LevelAll
              who={current.label}
              settable={settable}
              waiting={listed.filter((a) => a.waiting)}
              draft={draft}
              allSet={allSet}
              // Ended and kept ended by Save, they see nothing of yours at all.
              kinds={over && endChoice === 'keep' ? '' : kindsText(viewsDraft)}
              onChooseAll={onChooseAll}
            />
          )}
          {listed.length === 0 && <p className="empty-note">You have no accounts to share yet.</p>}
          {byInstitution(listed).map(([institution, list]) => (
            <div key={institution} className="institution-group">
              <p className="institution-name">{institution}</p>
              {list.map((a) => (
                <div key={a.id} className="peer-row peer-level-row">
                  <span>
                    {a.name ?? a.label}
                    {a.waiting && <span className="type-tag">Waiting for its balance: shown to them again once it has one</span>}
                  </span>
                  <select value={draft[a.id] ?? 'none'} onChange={(e) => onChoose(a.id, e.target.value as Choice)} aria-label={`What they see of ${a.label}`}>
                    {(a.waiting ? (['none', current.sharing[a.id]] as Choice[]) : (Object.keys(LEVEL_LABEL) as Choice[])).map((c) => (
                      <option key={c} value={c}>
                        {LEVEL_LABEL[c]}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          ))}
        </div>
        <KindsEditor
          views={viewsDraft}
          onChange={onViews}
          goals={data.goals_unreadable ? null : (data.goals ?? [])}
          who={current.label}
          accounts={accounts
            .filter((a) => !a.waiting)
            .map((a) => {
              const c = draft[a.id] ?? 'none';
              return { id: a.id, label: a.label, level: c === 'none' ? null : c, investment: a.investment === true };
            })}
        />
        <EndPicker saved={current.expires_at} choice={endChoice} day={endDay} onChoice={onEndChoice} onDay={onEndDay} />
        <ActionRows rows={[{ key: 'preview', title: `See what ${current.label} sees`, opens: true, ref: rowRef?.('preview'), onSelect: onPreview }]} />
        <div className="stack tight">
          <h3 className="section-label">Shown to them</h3>
          <ShowingsRecord
            key={`them-${current.id}`}
            who={current.label}
            mine
            since={records?.record_since ?? null}
            summary={records?.shown_to_them ?? null}
            failed={recordsFailed}
            busy={busy}
            onClear={canClear ? () => onAsk('clear') : undefined}
            clearRef={rowRef?.('clear')}
            onShowAll={onShowAll}
          />
          <p className="helper">
            Counted each time their app loads what you share, which it does when that part of their Accounts tab comes into view. Kept {ACCESS_LOG_DAYS} days at
            most, and only while you’re connected. They see this same record.
          </p>
        </div>
        <div className="stack tight">
          <h3 className="section-label">Shown to you</h3>
          <ShowingsRecord
            key={`me-${current.id}`}
            who={current.label}
            mine={false}
            since={records?.record_since ?? null}
            summary={records?.shown_to_me ?? null}
            failed={recordsFailed}
            busy={busy}
            onShowAll={onShowAll}
          />
          <p className="helper">{current.label}’s record of each time what they share was shown to you: the same one they see.</p>
        </div>
        <div className="stack tight">
          <ActionRows
            rows={[
              { key: 'remove', title: 'Remove', sub: 'Asks first.', opens: true, neg: true, ref: rowRef?.('remove'), disabled: busy, onSelect: () => onAsk('remove') },
              { key: 'block', title: 'Block', sub: 'Asks first.', opens: true, neg: true, ref: rowRef?.('block'), disabled: busy, onSelect: () => onAsk('block') },
            ]}
          />
          <p className="helper">Either ends everything shared, both ways. Blocking also stops them connecting with you again.</p>
        </div>
      </div>
      {/* Kept in view at the sheet's foot: the way out, then Save, with what
          Save waits on and why it failed beside them. */}
      <SheetFooter>
        {waits && (
          <p className="helper sheet-footer-note" id={waitId}>
            {waits}
          </p>
        )}
        {saveError && (
          <div className="sheet-footer-note" id={failedId}>
            <Notice level="critical" role="alert">
              {saveError}
            </Notice>
          </div>
        )}
        <button type="button" className="btn secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn" onClick={onSave} disabled={busy || waits !== null} aria-describedby={describedBy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </SheetFooter>
    </>
  );
}

/** "What they see": the card they get on their Accounts tab, from the same
 *  projection, as it is saved now. Only their name for me is left out: it is
 *  theirs, so the card says "you". */
export function PreviewView({
  who,
  expiresAt,
  preview,
  error,
  unsaved,
}: {
  /** What I call them. */
  who: string;
  /** When what I share with them ends, as saved: to say why they see nothing. */
  expiresAt: string | null;
  preview: SharePreview | null;
  error: string;
  /** The settings have changes not saved yet, which this doesn't show. */
  unsaved: boolean;
}) {
  if (!preview && error)
    return (
      <Notice level="critical" role="alert">
        {error}
      </Notice>
    );
  const nothing = preview?.unreadable
    ? `Some of what you share can’t be read right now, so ${who} sees nothing of yours.`
    : ended(expiresAt)
      ? `Your share ended ${endLabel(expiresAt!)}, so ${who} sees nothing of yours.`
      : `${who} sees nothing of yours.`;
  return (
    <div className="stack">
      <p className="helper">
        Exactly what {who} sees of yours right now, read-only, on their Accounts tab. Their card carries their name for you, and shows its dates in their own
        time zone, so one can fall a day apart from here.
      </p>
      {unsaved && <Notice level="caution">You have changes you haven’t saved. This shows what is saved.</Notice>}
      {/* While it is read: their card as it will be, the words above it
          already there (components/LoadingSkeletons.tsx). */}
      {!preview ? (
        <SharePreviewSkeleton who={who} />
      ) : preview.view ? (
        <>
          <SharedCard
            name="you"
            view={preview.view}
            note={
              <p className="helper incoming-note">
                {preview.view.expires_at ? `Shared until ${endLabel(preview.view.expires_at)}. ` : ''}You see each time this is shown to them, and so do they, in
                Sharing.
              </p>
            }
          />
          {/* What they could work out from all of it: every warning needs another kind shared. */}
          {preview.inferences_unavailable ? (
            <Notice level="caution">What they could work out from all of this couldn’t be worked out just now. Try again later.</Notice>
          ) : (
            preview.view.views && <InferenceNotes found={preview.inferences ?? []} />
          )}
        </>
      ) : (
        <p className="empty-note">{nothing}</p>
      )}
    </div>
  );
}
