'use client';

// The Categories screen (in Settings, Transactions): your categories in
// their groups (lib/categories.ts), and every change to them, one drawer with
// a level per thing being changed, built for a phone. Each change is sent on
// its own (app/api/categories) and the drawer shows the set as the server
// answers it, so a change made on another device is never shown as undone;
// one refused says why, with what to do instead (a category in use can't be
// deleted: merge or archive it).
//
//   - a category: rename it, give it an icon, move it to another group (one of
//     another kind changes how its transactions count, which is said first),
//     archive it (hidden from the lists to choose from, still on every
//     transaction in it), merge it into another of the same kind (its
//     transactions and budget go with it, added to that one's), or delete it
//     if nothing uses it;
//   - a group: rename it, move it up or down, or delete it once empty;
//   - add a category, in a group, or a group, of a kind.
//
// A category's or a group's level lists its actions as rows
// (components/ActionRows.tsx). Rename, Set icon, Move to group and Merge each
// open a level of their own with one field and the action in the footer, so
// each sends one change; Merge can't be undone, which its level says, and its
// .btn.danger confirms. Delete, the last row, opens a level that asks. Those
// levels are the object's level asking (`asking`), so what was typed is kept
// on Back, and focus goes back to the row that opened it. Archive acts in
// place and ends on a done notice whose Undo puts it back; every save that
// keeps the drawer open says so, focus on the line
// (docs/design/guidelines.md#after-save).

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Sheet } from './Sheet';
import ActionRows, { type SheetAction } from './ActionRows';
import CategoryPicker from './CategoryPicker';
import CategoryTemplates from './CategoryTemplates';
import { chevron, RIGHT } from './MonthStepper';
import {
  categoriesIn,
  displayName,
  groupOf,
  indexTaxonomy,
  sortedGroups,
  ICON_MAX,
  KIND_WORDS,
  NAME_MAX,
  type Category,
  type CategoryGroup,
  type CategoryKind,
  type Taxonomy,
} from '@/lib/categories';
import { Notice } from './TotalCaveats';

type Level =
  | { at: 'list' }
  | { at: 'category'; id: string }
  | { at: 'group'; id: string }
  | { at: 'add-category'; group: string | null }
  | { at: 'add-group' }
  | { at: 'templates' };

/** An action on a category or a group, asked in a level over its own. */
type Asking = 'rename' | 'icon' | 'move' | 'merge' | 'delete';

const CATEGORY_ASKING: Record<Asking, string> = {
  rename: 'Rename category',
  icon: 'Set icon',
  move: 'Move to group',
  merge: 'Merge into another',
  delete: 'Delete category',
};
const GROUP_ASKING: Partial<Record<Asking, string>> = { rename: 'Rename group', delete: 'Delete group' };

/** How a group's kind is said on the screen. */
const KIND_LABEL: Record<CategoryKind, string> = { expense: 'Spending', income: 'Income', transfer: 'Transfers' };

/** What the last save did, and what its Undo sends and then says. */
type Done = { text: string; undo?: { body: Record<string, unknown>; text: string } };

/** Sends one change; the set as it is after it, or why it wasn't made. */
async function change(body: Record<string, unknown>): Promise<{ ok: true; taxonomy: unknown } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (res.ok) return { ok: true, taxonomy: data?.categories };
    return { ok: false, error: typeof data?.error === 'string' ? data.error : 'That change couldn’t be made. Try again.' };
  } catch {
    return { ok: false, error: 'Nya could not be reached. Check your connection and try again.' };
  }
}

export default function CategoryManager({
  open,
  onClose,
  taxonomy,
  onTaxonomy,
}: {
  open: boolean;
  onClose: () => void;
  taxonomy: Taxonomy;
  /** A change made: the set as the server answered it. */
  onTaxonomy: (t: unknown) => void;
}) {
  const [level, setLevel] = useState<Level>({ at: 'list' });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Each level's form, filled in as it opens.
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [group, setGroup] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [into, setInto] = useState('');
  const [refusedDelete, setRefusedDelete] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const errorId = useId();
  const noteId = useId();

  // Where focus goes once a level has drawn (after the sheet's own focus on
  // its panel): the asking level's Cancel, the row that opened a level just
  // left, the line saying what a save did, or Undo again once it is refused.
  const safe = useRef<HTMLButtonElement>(null);
  const rows = useRef<Partial<Record<string, HTMLButtonElement | null>>>({});
  const doneRef = useRef<HTMLDivElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const focusTo = useRef<string | null>(null);
  useEffect(() => {
    const to = focusTo.current;
    focusTo.current = null;
    if (to === 'safe') safe.current?.focus({ preventScroll: true });
    else if (to === 'done') doneRef.current?.focus({ preventScroll: true });
    else if (to === 'undo') undoRef.current?.focus({ preventScroll: true });
    else if (to) rows.current[to]?.focus({ preventScroll: true });
  }, [level, asking, done, error]);

  // Closed: it opens again on the list, saying nothing of the last visit.
  useEffect(() => {
    if (open) return;
    setLevel({ at: 'list' });
    setAsking(null);
    setDone(null);
    setError(null);
    setRefusedDelete(false);
  }, [open]);

  const ix = indexTaxonomy(taxonomy);
  // To another level: each starts from the thing as it is, saying nothing yet.
  const go = (next: Level) => {
    setLevel(next);
    setAsking(null);
    setError(null);
    setDone(null);
    setRefusedDelete(false);
    setInto('');
    if (next.at === 'category') {
      const c = ix.byId.get(next.id);
      setName(c?.name ?? '');
      setIcon(c?.icon ?? '');
      setGroup(c?.group ?? '');
    } else if (next.at === 'group') {
      setName(ix.groupById.get(next.id)?.name ?? '');
    } else if (next.at === 'add-category') {
      setName('');
      setIcon('');
      setGroup(next.group ?? ix.byId.get(taxonomy.uncategorized)?.group ?? '');
    } else if (next.at === 'add-group') {
      setName('');
      setKind('expense');
    }
  };
  const back = () => go({ at: 'list' });
  // Into an action's level, or back out of it to the category's or group's:
  // what was typed stays; what the last try said was about the other.
  const ask = (to: Asking | null) => {
    if (busy) return;
    focusTo.current = to === null ? asking : to === 'delete' ? 'safe' : null;
    setError(null);
    setDone(null);
    setRefusedDelete(false);
    setAsking(to);
  };

  /** Sends a change: true once the server has it; false, why said, when it
   *  refuses; null when another is still out, so nothing was sent. */
  async function send(body: Record<string, unknown>): Promise<boolean | null> {
    if (busy) return null;
    setBusy(true);
    setError(null);
    const r = await change(body);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    onTaxonomy(r.taxonomy);
    return true;
  }
  /** Saved: the line saying so, focus on it, on `to` (the level it was
   *  made from if left out). */
  const said = (text: string, undo?: Done['undo'], to?: Level) => {
    if (to) go(to);
    else setAsking(null);
    setDone({ text, undo });
    focusTo.current = 'done';
  };
  /** The last save's Undo: once done the line says so; refused, why is said
   *  under Undo, which stays, focus back on it. */
  const undo = async () => {
    const was = done;
    if (!was?.undo) return;
    const ok = await send(was.undo.body);
    if (ok) said(was.undo.text);
    else if (ok === false) focusTo.current = 'undo';
  };

  const groups = sortedGroups(taxonomy);
  const rowRef = (key: string) => (el: HTMLButtonElement | null) => {
    rows.current[key] = el;
  };
  const failed = error ? errorId : undefined;
  // Why an action in a level's footer failed, beside its buttons.
  const errorNote = error && (
    <div className="sheet-footer-note" id={errorId}>
      <Notice level="critical" role="alert">
        {error}
      </Notice>
    </div>
  );
  // What the last save did, its Undo under it, and why an action that acts
  // in place (or Undo) failed.
  const saidLines = (
    <>
      {done && (
        <div className="stack tight">
          <div role="status">
            <Notice level="done" ref={doneRef} tabIndex={-1}>
              {done.text}
            </Notice>
          </div>
          {done.undo && (
            <div>
              <button type="button" className="btn ghost" ref={undoRef} onClick={() => void undo()} disabled={busy} aria-describedby={failed}>
                {busy ? 'Undoing…' : 'Undo'}
              </button>
            </div>
          )}
        </div>
      )}
      {error && (
        <div id={errorId}>
          <Notice level="critical" role="alert">
            {error}
          </Notice>
        </div>
      )}
    </>
  );
  // A level's way back and its action, in the footer, why it failed above them.
  const actionFooter = (action: ReactNode, cancel: () => void, note?: ReactNode) => (
    <>
      {note}
      {errorNote}
      <button type="button" className="btn secondary" onClick={cancel} disabled={busy}>
        Cancel
      </button>
      {action}
    </>
  );

  let body: ReactNode;
  let footer: ReactNode = undefined;
  let title = 'Categories';
  if (level.at === 'list') {
    body = (
      <div className="stack">
        {saidLines}
        <p className="helper">
          Transactions are filed into these. Renaming one renames it everywhere at once, budgets included; a group’s kind decides how its categories count:
          spending, income, or transfers, which the month’s totals and budgets leave out.
        </p>
        {/* Starter sets (lib/category-templates.ts): a ready-made set to start from. */}
        <ActionRows rows={[{ key: 'templates', title: 'Start from a starter set', opens: true, onSelect: () => go({ at: 'templates' }) }]} />
        {groups.map((g) => {
          const inside = categoriesIn(taxonomy, g.id);
          return (
            <div className="stack tight" key={g.id}>
              <button
                type="button"
                className="cat-manage-group"
                aria-haspopup="dialog"
                aria-label={`${g.name}, ${KIND_LABEL[g.kind]}: edit the group`}
                onClick={() => go({ at: 'group', id: g.id })}
              >
                <span className="cat-manage-group-name">{g.name}</span>
                <span className="badge">{KIND_LABEL[g.kind]}</span>
                {chevron(RIGHT)}
              </button>
              {inside.length > 0 ? (
                <ul className="card list-rows">
                  {inside.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="list-row" aria-haspopup="dialog" onClick={() => go({ at: 'category', id: c.id })}>
                        <span className="list-row-text">
                          <span className="list-row-title">
                            {c.icon ? `${c.icon} ` : ''}
                            {displayName(c.name)}
                          </span>
                          {c.archived && <span className="list-row-sub">Archived</span>}
                          {c.id === taxonomy.uncategorized && <span className="list-row-sub">Uncategorized</span>}
                        </span>
                        {chevron(RIGHT)}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-note">No categories in it.</p>
              )}
            </div>
          );
        })}
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn secondary" onClick={() => go({ at: 'add-group' })}>
          Add a group
        </button>
        <button type="button" className="btn" onClick={() => go({ at: 'add-category', group: null })}>
          Add a category
        </button>
      </>
    );
  } else if (level.at === 'category') {
    const c = ix.byId.get(level.id);
    if (!c) {
      title = 'Category';
      body = <p className="empty-note">That category no longer exists.</p>;
    } else categoryLevel(c);
  } else if (level.at === 'group') {
    const g = ix.groupById.get(level.id);
    if (!g) {
      title = 'Group';
      body = <p className="empty-note">That group no longer exists.</p>;
    } else groupLevel(g);
  } else if (level.at === 'templates') {
    title = 'Starter sets';
    body = <CategoryTemplates onTaxonomy={onTaxonomy} />;
  } else if (level.at === 'add-category') {
    title = 'Add a category';
    body = (
      <div className="sheet-form stack">
        <label className="field">
          Name
          <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="e.g. Coffee" disabled={busy} />
        </label>
        <label className="field">
          Group
          <select value={group} onChange={(e) => setGroup(e.target.value)} disabled={busy}>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({KIND_LABEL[g.kind].toLowerCase()})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Icon (optional)
          <input value={icon} maxLength={ICON_MAX} onChange={(e) => setIcon(e.target.value)} placeholder="An emoji" disabled={busy} />
        </label>
      </div>
    );
    footer = actionFooter(
      <button
        type="button"
        className="btn"
        onClick={async () => {
          if (await send({ action: 'add-category', name, group, icon })) said(`Added ${displayName(name.trim())}.`, undefined, { at: 'list' });
        }}
        disabled={busy || !name.trim()}
        aria-describedby={failed}
      >
        {busy ? 'Adding…' : 'Add category'}
      </button>,
      back
    );
  } else {
    title = 'Add a group';
    body = (
      <div className="sheet-form stack">
        <label className="field">
          Name
          <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kids" disabled={busy} />
        </label>
        <label className="field">
          Its categories count as
          <select value={kind} onChange={(e) => setKind(e.target.value as CategoryKind)} disabled={busy}>
            <option value="expense">Spending</option>
            <option value="income">Income</option>
            <option value="transfer">Transfers (left out of totals)</option>
          </select>
        </label>
        <p className="helper">A group keeps its kind; to count a category another way, move it into a group of that kind.</p>
      </div>
    );
    footer = actionFooter(
      <button
        type="button"
        className="btn"
        onClick={async () => {
          if (await send({ action: 'add-group', name, kind })) said(`Added ${name.trim()}.`, undefined, { at: 'list' });
        }}
        disabled={busy || !name.trim()}
        aria-describedby={failed}
      >
        {busy ? 'Adding…' : 'Add group'}
      </button>,
      back
    );
  }

  function categoryLevel(c: Category) {
    const shown = displayName(c.name);
    const kindNow = groupOf(ix, c).kind;
    const uncategorized = c.id === taxonomy.uncategorized;
    // Its own level is titled by its name; an action's level, by the action.
    const asked = asking && (uncategorized ? asking !== 'merge' && asking !== 'delete' : true) ? asking : null;
    title = asked ? CATEGORY_ASKING[asked] : `${c.icon ? `${c.icon} ` : ''}${shown}`;
    const cancel = () => ask(null);

    if (asking === 'rename') {
      body = (
        <div className="sheet-form stack">
          <label className="field">
            Name
            <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
        </div>
      );
      footer = actionFooter(
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await send({ action: 'rename-category', id: c.id, name })) said(`Renamed to ${displayName(name.trim())}.`);
          }}
          disabled={busy || !name.trim() || name.trim() === c.name}
          aria-describedby={failed}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>,
        cancel
      );
      return;
    }

    if (asking === 'icon') {
      body = (
        <div className="sheet-form stack">
          <label className="field">
            Icon
            <input value={icon} maxLength={ICON_MAX} onChange={(e) => setIcon(e.target.value)} placeholder="An emoji, or none" disabled={busy} />
          </label>
        </div>
      );
      footer = actionFooter(
        <button
          type="button"
          className="btn"
          onClick={async () => {
            const to = icon.trim();
            if (await send({ action: 'set-icon', id: c.id, icon })) said(to ? `Icon set to ${to}.` : 'Icon cleared.');
          }}
          disabled={busy || icon.trim() === (c.icon ?? '')}
          aria-describedby={failed}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>,
        cancel
      );
      return;
    }

    if (asking === 'move') {
      const target = ix.groupById.get(group);
      const changesKind = !!target && target.kind !== kindNow;
      body = (
        <div className="sheet-form stack">
          <label className="field">
            Group
            <select value={group} onChange={(e) => setGroup(e.target.value)} disabled={busy}>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({KIND_LABEL[g.kind].toLowerCase()})
                </option>
              ))}
            </select>
          </label>
        </div>
      );
      // What moving it does to how it counts, said beside Save, which it describes.
      const describedBy = [changesKind ? noteId : null, failed].filter(Boolean).join(' ') || undefined;
      footer = actionFooter(
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await send({ action: 'move-category', id: c.id, group })) said(`Moved to ${target?.name ?? 'another group'}.`);
          }}
          disabled={busy || group === c.group}
          aria-describedby={describedBy}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>,
        cancel,
        changesKind && (
          <p className="helper sheet-footer-note" id={noteId}>
            Its transactions will count as {KIND_WORDS[target.kind]} instead of {KIND_WORDS[kindNow]}, in every total and budget.
          </p>
        )
      );
      return;
    }

    if (asking === 'merge' && !uncategorized) {
      // Merging is only into another category of the same kind, not archived.
      const sameKind: Taxonomy = {
        ...taxonomy,
        categories: taxonomy.categories.filter((x) => x.id !== c.id && !x.archived && groupOf(ix, x).kind === kindNow),
      };
      const intoCategory = ix.byId.get(into);
      const intoName = intoCategory?.name;
      const intoGroup = intoCategory ? groupOf(ix, intoCategory) : null;
      body = (
        <div className="sheet-form stack">
          <label className="field">
            Merge {shown} into
            <CategoryPicker taxonomy={sameKind} value={into} none="Choose a category…" onChange={setInto} disabled={busy} />
          </label>
          {intoName ? (
            <p>
              Every transaction filed under {shown} will be filed under {displayName(intoName)}, its budget is added to {displayName(intoName)}’s, and {shown} goes.
              {intoGroup && intoGroup.id !== c.group ? ` Its spending moves from ${groupOf(ix, c).name} to ${intoGroup.name}, which can change both groups’ limits.` : ''} This
              can’t be undone.
            </p>
          ) : (
            <p>
              Every transaction filed under {shown} will be filed under the category you choose, its budget is added to that one’s, and {shown} goes. This can’t be
              undone.
            </p>
          )}
        </div>
      );
      footer = actionFooter(
        <button
          type="button"
          className="btn danger"
          onClick={async () => {
            if (await send({ action: 'merge', id: c.id, into })) said(`Merged ${shown} into ${displayName(intoName ?? '')}.`, undefined, { at: 'list' });
          }}
          disabled={busy || !intoName}
          aria-describedby={failed}
        >
          {busy ? 'Merging…' : 'Merge'}
        </button>,
        cancel
      );
      return;
    }

    if (asking === 'delete' && !uncategorized) {
      body = (
        <div className="stack">
          <p>Delete {shown}? It can’t be undone. Only a category nothing uses can be deleted.</p>
          {refusedDelete && <p className="helper">Merge it into another category to keep its transactions together, or archive it to hide it from the lists.</p>}
        </div>
      );
      footer = (
        <>
          {errorNote}
          <button type="button" ref={safe} className="btn secondary" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={async () => {
              const ok = await send({ action: 'delete-category', id: c.id });
              if (ok) said(`Deleted ${shown}.`, undefined, { at: 'list' });
              else if (ok === false) setRefusedDelete(true);
            }}
            disabled={busy}
            aria-describedby={failed}
          >
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </>
      );
      return;
    }

    // Archive acts in place; its done notice's Undo puts it back. Refused,
    // why is said above the rows, focus back on it.
    const archive = async () => {
      const to = !c.archived;
      const archivedText = `${shown} is archived: hidden from the lists to choose from, still shown on every transaction in it.`;
      const backText = `${shown} is back in the lists to choose from.`;
      setDone(null);
      const ok = await send({ action: 'archive', id: c.id, archived: to });
      if (ok) said(to ? archivedText : backText, { body: { action: 'archive', id: c.id, archived: !to }, text: to ? backText : archivedText });
      else if (ok === false) focusTo.current = 'archive';
    };
    const actions: SheetAction[] = [
      { key: 'rename', title: 'Rename', opens: true, ref: rowRef('rename'), disabled: busy, onSelect: () => ask('rename') },
      { key: 'icon', title: 'Set icon', opens: true, ref: rowRef('icon'), disabled: busy, onSelect: () => ask('icon') },
      {
        key: 'move',
        title: 'Move to group',
        sub: `In ${groupOf(ix, c).name} (${KIND_LABEL[kindNow].toLowerCase()})`,
        opens: true,
        ref: rowRef('move'),
        disabled: busy,
        onSelect: () => ask('move'),
      },
    ];
    if (!uncategorized)
      actions.push(
        { key: 'merge', title: 'Merge into another', sub: 'Its transactions and budget go with it.', opens: true, ref: rowRef('merge'), disabled: busy, onSelect: () => ask('merge') },
        { key: 'archive', title: c.archived ? 'Unarchive' : 'Archive', ref: rowRef('archive'), disabled: busy, onSelect: () => void archive() },
        { key: 'delete', title: 'Delete category', sub: 'Asks first.', opens: true, neg: true, ref: rowRef('delete'), disabled: busy, onSelect: () => ask('delete') }
      );
    body = (
      <div className="stack">
        {saidLines}
        <ActionRows rows={actions} />
        <p className="helper">
          {uncategorized
            ? 'Transactions that say nothing about their category are filed here. It can be renamed and moved to another spending group, but not archived, merged away or deleted.'
            : 'Archived, it is hidden from the lists to choose from and still shown on every transaction in it. Only a category nothing uses can be deleted.'}
        </p>
      </div>
    );
  }

  function groupLevel(g: CategoryGroup) {
    const at = groups.findIndex((x) => x.id === g.id);
    const inside = categoriesIn(taxonomy, g.id).length;
    const asked = asking === 'rename' || (asking === 'delete' && inside === 0) ? asking : null;
    title = asked ? GROUP_ASKING[asked]! : g.name;
    const cancel = () => ask(null);

    if (asking === 'rename') {
      body = (
        <div className="sheet-form stack">
          <label className="field">
            Name
            <input value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
        </div>
      );
      footer = actionFooter(
        <button
          type="button"
          className="btn"
          onClick={async () => {
            if (await send({ action: 'rename-group', id: g.id, name })) said(`Renamed to ${name.trim()}.`);
          }}
          disabled={busy || !name.trim() || name.trim() === g.name}
          aria-describedby={failed}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>,
        cancel
      );
      return;
    }

    if (asking === 'delete' && inside === 0) {
      body = (
        <div className="stack">
          <p>Delete {g.name}? It can’t be undone.</p>
        </div>
      );
      footer = (
        <>
          {errorNote}
          <button type="button" ref={safe} className="btn secondary" onClick={cancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={async () => {
              if (await send({ action: 'delete-group', id: g.id })) said(`Deleted ${g.name}.`, undefined, { at: 'list' });
            }}
            disabled={busy}
            aria-describedby={failed}
          >
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </>
      );
      return;
    }

    // Up and down act in place; the other moves it back. Refused, why is
    // said above the rows, focus back on the row pressed.
    const swap = async (to: number, key: 'up' | 'down', text: string) => {
      const ids = groups.map((x) => x.id);
      [ids[at], ids[to]] = [ids[to], ids[at]];
      setDone(null);
      const ok = await send({ action: 'order-groups', ids });
      if (ok) said(text);
      else if (ok === false) focusTo.current = key;
    };
    body = (
      <div className="stack">
        {saidLines}
        <p className="helper">Its categories count as {KIND_WORDS[g.kind]}.</p>
        <ActionRows
          rows={[
            { key: 'rename', title: 'Rename', opens: true, ref: rowRef('rename'), disabled: busy, onSelect: () => ask('rename') },
            { key: 'up', title: 'Move up', ref: rowRef('up'), disabled: busy || at <= 0, onSelect: () => void swap(at - 1, 'up', 'Moved up.') },
            { key: 'down', title: 'Move down', ref: rowRef('down'), disabled: busy || at >= groups.length - 1, onSelect: () => void swap(at + 1, 'down', 'Moved down.') },
            { key: 'add', title: 'Add a category to it', opens: true, disabled: busy, onSelect: () => go({ at: 'add-category', group: g.id }) },
            { key: 'delete', title: 'Delete group', sub: 'Asks first.', opens: true, neg: true, ref: rowRef('delete'), disabled: busy || inside > 0, onSelect: () => ask('delete') },
          ]}
        />
        {inside > 0 && <p className="helper">Move or merge its {inside === 1 ? 'category' : `${inside} categories`} into other groups to delete it.</p>}
      </div>
    );
  }

  const onBack =
    level.at === 'list'
      ? undefined
      : () => {
          if (busy) return;
          if ((level.at === 'category' || level.at === 'group') && asking) ask(null);
          else back();
        };

  return (
    <Sheet open={open} title={title} level={`${level.at}:${asking ?? ''}`} onClose={() => !busy && onClose()} onBack={onBack} footer={footer}>
      {body}
    </Sheet>
  );
}
