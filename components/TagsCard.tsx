'use client';

// Your tags, in Settings, Transactions (#40): how many there are, and
// a drawer to make one, rename it, give it another color or delete it. Each
// change is sent on its own (app/api/tags), and the drawer shows the tags as
// the server answers, so a change made on another device is never shown as
// undone. Deleting a tag takes it off every transaction it is on and out of
// every rule that adds it (lib/tag-delete.ts), which the drawer says first.
// Tags are put on a transaction from its detail on the Activity tab, or by a
// rule. That detail's Rename or delete tags opens Settings here (`focus`),
// scrolled to this card with the drawer open on the list; closing it leaves
// focus on Edit tags, as when it was pressed.
//
// A tag's level lists its actions as rows (components/ActionRows.tsx):
// Rename and Change color each open a level of their own with one field and
// Save in the footer; Delete tag, the last row, opens a level that asks.
// Those levels are the tag's level asking (`asking`), so what was typed is
// kept on Back, and focus goes back to the row that opened it. A save says
// so in the drawer, focus on the line (docs/design/guidelines.md#after-save).

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Sheet } from './Sheet';
import TagChips from './TagChips';
import ActionRows from './ActionRows';
import { chevron, RIGHT } from './MonthStepper';
import { TAG_COLORS, TAG_NAME_MAX, shownColor, type Tag } from '@/lib/tags';
import { Notice } from './TotalCaveats';

type Level = { at: 'list' } | { at: 'tag'; id: string } | { at: 'add' };
/** A tag's action, asked in a level over the tag's own. */
type Asking = 'rename' | 'color' | 'delete';

const ASKING_TITLE: Record<Asking, string> = { rename: 'Rename tag', color: 'Change color', delete: 'Delete tag' };

/** The color an arrow key moves a radio group's choice to, around the
 *  colors, or null for any other key. */
export function colorAfterKey(color: string, key: string): string | null {
  const by = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (by === 0) return null;
  const at = Math.max(0, TAG_COLORS.indexOf(color as (typeof TAG_COLORS)[number]));
  return TAG_COLORS[(at + by + TAG_COLORS.length) % TAG_COLORS.length];
}

/** Sends one change; the tags and counts as they are after it, or why not. */
async function change(body: Record<string, unknown>): Promise<{ ok: true; data: any } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/tags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data };
    return { ok: false, error: typeof data?.error === 'string' ? data.error : 'That change couldn’t be made. Try again.' };
  } catch {
    return { ok: false, error: 'Nya could not be reached. Check your connection and try again.' };
  }
}

export default function TagsCard({
  tags,
  ruleUses = {},
  onChanged,
  focus = false,
  onFocused,
}: {
  tags: readonly Tag[];
  /** How many rules add each tag, by id, where known. */
  ruleUses?: Readonly<Record<string, number>>;
  /** A change made: the tags as the server answered them. */
  onChanged: (set: unknown) => void;
  /** Opened from elsewhere (a transaction's Rename or delete tags): the
   *  drawer opens on the list, then `onFocused`. */
  focus?: boolean;
  onFocused?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLElement>(null);
  const editTags = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const errorId = useId();
  // A frame later, once Settings has put focus on its heading: on Edit tags,
  // which the drawer gives focus back to as it closes, then the drawer.
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      card.current?.scrollIntoView?.({ block: 'start' });
      editTags.current?.focus({ preventScroll: true });
      setOpen(true);
      onFocused?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, onFocused]);
  const [level, setLevel] = useState<Level>({ at: 'list' });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>('gray');
  // What the last save did, said where the drawer is.
  const [done, setDone] = useState<{ text: string } | null>(null);
  // Why the tags couldn't be read as the drawer opened, so an empty list is
  // never shown as no tags.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Where focus goes once a level has drawn (after the sheet's own focus on
  // its panel): the asking level's Cancel, the row that opened a level just
  // left, or the line saying what a save did.
  const safe = useRef<HTMLButtonElement>(null);
  const rows = useRef<Partial<Record<Asking, HTMLButtonElement | null>>>({});
  const doneRef = useRef<HTMLDivElement>(null);
  const focusTo = useRef<'safe' | 'done' | Asking | null>(null);
  useEffect(() => {
    const to = focusTo.current;
    focusTo.current = null;
    if (to === 'safe') safe.current?.focus({ preventScroll: true });
    else if (to === 'done') doneRef.current?.focus({ preventScroll: true });
    else if (to) rows.current[to]?.focus({ preventScroll: true });
  }, [level, asking, done]);

  // The counts of what each tag is on, read as the drawer opens.
  useEffect(() => {
    if (!open) {
      setLevel({ at: 'list' });
      setAsking(null);
      setDone(null);
      setError(null);
      return;
    }
    let live = true;
    setLoadError(null);
    void fetch('/api/tags')
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!live) return;
        if (!res.ok || !data) {
          setLoadError(typeof data?.error === 'string' ? data.error : 'Your tags couldn’t be loaded. Try again later.');
          return;
        }
        if (data.counts && typeof data.counts === 'object') setCounts(data.counts);
        onChanged(data.tags);
      })
      .catch(() => {
        if (live) setLoadError('Nya could not be reached to load your tags. Check your connection and try again.');
      });
    return () => {
      live = false;
    };
  }, [open, onChanged]);

  // To another level: each starts from the tag as it is, saying nothing yet.
  const go = (next: Level) => {
    setLevel(next);
    setAsking(null);
    setError(null);
    setDone(null);
    if (next.at === 'tag') {
      const t = tags.find((x) => x.id === next.id);
      setName(t?.name ?? '');
      setColor(t ? shownColor(t.color) : 'gray');
    } else if (next.at === 'add') {
      setName('');
      setColor(TAG_COLORS[(tags.length % (TAG_COLORS.length - 1)) + 1]);
    }
  };
  // Into an action's level, or back out of it to the tag's: what was typed
  // stays; what the last try said was about the other.
  const ask = (to: Asking | null) => {
    if (busy) return;
    focusTo.current = to === null ? asking : to === 'delete' ? 'safe' : null;
    setError(null);
    setDone(null);
    setAsking(to);
  };

  /** Sends a change; true once the server has it, else why is said. */
  async function send(body: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const r = await change(body);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    if (r.data?.counts) setCounts(r.data.counts);
    onChanged(r.data?.tags);
    return true;
  }
  /** Saved: the line saying so, focus on it, on `to` (the tag's level if
   *  left out). */
  const said = (text: string, to?: Level) => {
    if (to) go(to);
    else setAsking(null);
    setDone({ text });
    focusTo.current = 'done';
  };

  // A radio group as the keyboard expects one: Tab reaches the chosen color,
  // and the arrow keys move the choice (and the focus) around the colors.
  const onColorKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const next = colorAfterKey(color, e.key);
    if (next === null || busy) return;
    e.preventDefault();
    setColor(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-color="${next}"]`)?.focus();
  };
  const colorChoice = (
    <div className="tag-colors" role="radiogroup" aria-label="Color" onKeyDown={onColorKey}>
      {TAG_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={color === c}
          aria-label={c}
          data-color={c}
          tabIndex={color === c ? 0 : -1}
          className={`tag-color tag-${c}${color === c ? ' chosen' : ''}`}
          onClick={() => setColor(c)}
          disabled={busy}
        />
      ))}
    </div>
  );

  // What the last save did: focus goes to it.
  const saidLine = done && (
    <div role="status">
      <Notice level="done" ref={doneRef} tabIndex={-1}>
        {done.text}
      </Notice>
    </div>
  );
  // Why the last try failed, beside the buttons, which it describes.
  const failed = error ? errorId : undefined;
  const errorNote = error && (
    <div className="sheet-footer-note" id={errorId}>
      <Notice level="critical" role="alert">
        {error}
      </Notice>
    </div>
  );

  const t = level.at === 'tag' ? tags.find((x) => x.id === level.id) : undefined;
  let body: ReactNode;
  let footer: ReactNode = undefined;
  if (level.at === 'list') {
    body = (
      <div className="stack">
        {saidLine}
        <p className="helper">Put tags on transactions from their detail on the Activity tab, or have a rule add them. Renaming a tag renames it everywhere at once.</p>
        {tags.length > 0 ? (
          <ul className="card list-rows">
            {tags.map((x) => (
              <li key={x.id}>
                <button type="button" className="list-row" aria-haspopup="dialog" onClick={() => go({ at: 'tag', id: x.id })}>
                  <span className="list-row-text">
                    <span className="list-row-title">
                      <TagChips ids={[x.id]} tags={tags} />
                    </span>
                    <span className="list-row-sub">
                      {counts[x.id] ?? 0} by hand{ruleUses[x.id] ? `, ${ruleUses[x.id]} rule${ruleUses[x.id] === 1 ? '' : 's'}` : ''}
                    </span>
                  </span>
                  {chevron(RIGHT)}
                </button>
              </li>
            ))}
          </ul>
        ) : loadError ? (
          <Notice level="critical" role="alert">
            {loadError}
          </Notice>
        ) : (
          <p className="empty-note">No tags yet.</p>
        )}
      </div>
    );
    footer = (
      <button type="button" className="btn" onClick={() => go({ at: 'add' })}>
        Add a tag
      </button>
    );
  } else if (level.at === 'add') {
    body = (
      <div className="sheet-form stack">
        <label className="field">
          Name
          <input value={name} maxLength={TAG_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="e.g. Reimbursable" disabled={busy} />
        </label>
        {colorChoice}
      </div>
    );
    footer = (
      <>
        {errorNote}
        <button type="button" className="btn secondary" onClick={() => go({ at: 'list' })} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await send({ action: 'add', name, color })) said(`Added ${name.trim()}.`, { at: 'list' });
          }}
          disabled={busy || !name.trim()}
          aria-describedby={failed}
        >
          {busy ? 'Adding…' : 'Add tag'}
        </button>
      </>
    );
  } else if (!t) {
    body = <p className="empty-note">That tag no longer exists.</p>;
  } else if (asking === 'rename') {
    body = (
      <div className="sheet-form stack">
        <label className="field">
          Name
          <input value={name} maxLength={TAG_NAME_MAX} onChange={(e) => setName(e.target.value)} disabled={busy} />
        </label>
      </div>
    );
    footer = (
      <>
        {errorNote}
        <button type="button" className="btn secondary" onClick={() => ask(null)} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await send({ action: 'rename', id: t.id, name })) said(`Renamed to ${name.trim()}.`);
          }}
          disabled={busy || !name.trim() || name.trim() === t.name}
          aria-describedby={failed}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </>
    );
  } else if (asking === 'color') {
    body = <div className="sheet-form stack">{colorChoice}</div>;
    footer = (
      <>
        {errorNote}
        <button type="button" className="btn secondary" onClick={() => ask(null)} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await send({ action: 'recolor', id: t.id, color })) said(`Color changed to ${color}.`);
          }}
          disabled={busy || color === shownColor(t.color)}
          aria-describedby={failed}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </>
    );
  } else if (asking === 'delete') {
    const n = counts[t.id] ?? 0;
    const r = ruleUses[t.id] ?? 0;
    body = (
      <div className="stack">
        <p>
          {t.name} comes off every transaction it is on ({n} put on by hand){r > 0 ? ` and out of the ${r} rule${r === 1 ? '' : 's'} that add it` : ''}. This can’t be
          undone.
        </p>
      </div>
    );
    footer = (
      <>
        {errorNote}
        <button type="button" ref={safe} className="btn secondary" onClick={() => ask(null)} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="btn danger"
          onClick={async () => {
            if (await send({ action: 'delete', id: t.id })) said(`Deleted ${t.name}.`, { at: 'list' });
          }}
          disabled={busy}
          aria-describedby={failed}
        >
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </>
    );
  } else {
    const rowRef = (key: Asking) => (el: HTMLButtonElement | null) => {
      rows.current[key] = el;
    };
    body = (
      <div className="stack">
        {saidLine}
        <ActionRows
          rows={[
            { key: 'rename', title: 'Rename', opens: true, ref: rowRef('rename'), disabled: busy, onSelect: () => ask('rename') },
            { key: 'color', title: 'Change color', opens: true, ref: rowRef('color'), disabled: busy, onSelect: () => ask('color') },
            { key: 'delete', title: 'Delete tag', sub: 'Asks first.', opens: true, neg: true, ref: rowRef('delete'), disabled: busy, onSelect: () => ask('delete') },
          ]}
        />
      </div>
    );
  }

  const title = level.at === 'list' ? 'Tags' : level.at === 'add' ? 'Add a tag' : asking ? ASKING_TITLE[asking] : (t?.name ?? 'Tag');
  const back = level.at === 'list' ? undefined : () => !busy && (level.at === 'tag' && asking ? ask(null) : go({ at: 'list' }));

  return (
    <section className="card stack" ref={card} aria-labelledby={titleId}>
      <div className="card-header">
        <h2 id={titleId}>Tags</h2>
        {tags.length > 0 && <span className="badge">{tags.length}</span>}
      </div>
      <p className="helper">
        {tags.length === 0
          ? 'Tags cut across categories: "reimbursable", "vacation 2026", "tax deductible". A transaction can carry several.'
          : `${tags.length} tag${tags.length === 1 ? '' : 's'}. A transaction can carry several; spending by tag is on the Activity tab.`}
      </p>
      <div className="btn-row">
        <button type="button" className="btn secondary" ref={editTags} onClick={() => setOpen(true)}>
          {tags.length === 0 ? 'Add tags' : 'Edit tags'}
        </button>
      </div>
      <Sheet
        open={open}
        title={title}
        level={level.at === 'tag' ? `tag:${asking ?? ''}` : level.at}
        onClose={() => !busy && setOpen(false)}
        onBack={back}
        footer={footer}
      >
        {body}
      </Sheet>
    </section>
  );
}
