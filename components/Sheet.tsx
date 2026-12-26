'use client';

// A drawer: a sheet up from the bottom on phones, a panel from the right on
// wider screens (styles in app/globals.css). Closes on the backdrop or the
// close button; Escape and the system's Back (components/back-step.ts) go
// back a level if there is one, else close it. On phones its handle or header
// dragged down closes it too (components/sheet-drag.ts). While
// open the page behind it doesn't scroll, focus moves into it, Tab and
// Shift+Tab stay inside it, and focus goes back to where it was when it
// closes (if that is still on the page; if not, to what the control's owner
// named instead, focusInsteadOf). A window in a frame that opened over it
// and took focus (Plaid Link, over the Add account sheet) keeps it.

import { Children, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { backStack } from '@/lib/back-stack';
import { useBackStep } from './back-step';
import { useSheetDrag } from './sheet-drag';

// The slide-out transition: --dur-base in app/globals.css (the guard checks
// they match), so it comes off the page as it finishes sliding.
const CLOSE_MS = 220;

// Where focus goes when the control a sheet was opened from has left the
// page by the time the sheet closes (a save read the list again and drew
// its card anew, the control with it), as the control's owner names it
// (Menu's focusInstead). Held weakly, so a control gone for good takes its
// entry with it.
const insteadOf = new WeakMap<Element, () => HTMLElement | null>();

const CONTROLS = new Set(['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);

/** Whether the page draws it: not display: none (nor anything inside it). */
const drawn = (el: Element) => window.getComputedStyle(el).display !== 'none';

/** Whether Tab can land on the element: a link, an enabled control (none
 *  in a disabled fieldset, whatever its tab stop), a summary, or anything
 *  given a tab stop of its own; never one made invisible. */
function tabbable(el: Element, offFieldset: boolean): boolean {
  if (CONTROLS.has(el.tagName) && (offFieldset || el.hasAttribute('disabled'))) return false;
  if (window.getComputedStyle(el).visibility === 'hidden') return false;
  if (el.hasAttribute('tabindex')) return el.getAttribute('tabindex') !== '-1';
  switch (el.tagName) {
    case 'A':
      return el.hasAttribute('href');
    case 'INPUT':
      return el.getAttribute('type') !== 'hidden';
    case 'BUTTON':
    case 'SELECT':
    case 'TEXTAREA':
      return true;
    case 'SUMMARY':
      return true;
    default:
      return false;
  }
}

const isRadio = (el: Element) => el.tagName === 'INPUT' && el.getAttribute('type') === 'radio';
const isChecked = (el: Element) => (el as HTMLInputElement).checked === true;

/** The panel's controls in the order Tab stops on them, leaving out any
 *  under a hidden, inert or undrawn part (a closed level), a closed details' body
 *  (its summary stays), and all but one radio of a group: the checked one,
 *  or the first while none is (a radio with no name is a group of its own). */
function tabbables(panel: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  const checkedGroups = new Set<string>();
  const seenGroups = new Set<string>();
  const walk = (n: Element, offFieldset: boolean, visit: (c: Element, off: boolean) => void) => {
    const closed = n.tagName === 'DETAILS' && !n.hasAttribute('open');
    for (const node of Array.from(n.childNodes)) {
      if (node.nodeType !== 1) continue;
      const c = node as Element;
      if (c.hasAttribute('hidden') || c.hasAttribute('inert') || !drawn(c)) continue;
      if (closed && c.tagName !== 'SUMMARY') continue;
      const off = offFieldset || (c.tagName === 'FIELDSET' && c.hasAttribute('disabled'));
      visit(c, off);
      walk(c, off, visit);
    }
  };
  walk(panel, false, (c) => {
    const group = c.getAttribute('name');
    if (group !== null && isRadio(c) && isChecked(c)) checkedGroups.add(group);
  });
  walk(panel, false, (c, off) => {
    if (!tabbable(c, off)) return;
    const group = c.getAttribute('name');
    if (group !== null && isRadio(c)) {
      if (seenGroups.has(group) || (checkedGroups.has(group) && !isChecked(c))) return;
      seenGroups.add(group);
    }
    out.push(c as HTMLElement);
  });
  return out;
}

/** Keeps Tab inside the panel: from its last control to its first, and
 *  Shift+Tab from its first (or the panel itself) to its last. Focus that has
 *  left for the page behind comes back in. Focus in another dialog (a sheet
 *  or the receipt viewer this one opened) is kept inside that dialog the same
 *  way; a sheet's own listener that got there first has already done it. */
function trapTab(e: KeyboardEvent, sheet: HTMLElement) {
  if (e.defaultPrevented) return;
  const at = document.activeElement as HTMLElement | null;
  let panel = sheet;
  if (at && !sheet.contains(at)) {
    for (let n: Element | null = at; n; n = n.parentElement) {
      if (n.getAttribute('role') === 'dialog') {
        panel = n as HTMLElement;
        break;
      }
    }
  }
  const items = tabbables(panel);
  if (!at || !panel.contains(at)) {
    e.preventDefault();
    (items[0] ?? panel).focus();
    return;
  }
  if (items.length === 0) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && (at === first || at === panel)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && at === last) {
    e.preventDefault();
    first.focus();
  }
}

/** Focus goes to what `to` gives, then, when a sheet opened from `opener`
 *  closes after `opener` has left the page, rather than to nothing. */
export function focusInsteadOf(opener: Element, to: () => HTMLElement | null) {
  insteadOf.set(opener, to);
}

/** A form drawn as a level of another object's sheet rather than as a sheet
 *  of its own (a transaction's Split, in components/TransactionSheet.tsx):
 *  its body in the sheet's, its buttons in the sheet's footer (SheetFooter),
 *  its title and back arrow in the sheet's header. `onBack` is its way out
 *  (Cancel), back to the level it came from; `onDone` ends it once it has
 *  saved, closing the sheet; `onState` tells the sheet its title and whether
 *  a save is out, so the sheet's back arrow and close wait for it as the
 *  form's own buttons do. */
export type SheetLevel = { onBack: () => void; onDone: () => void; onState: (title: string, busy: boolean) => void };

/** A sheet's footer, as its body's levels see it: where to draw, and a way to
 *  ask the sheet for one. */
type FooterSlot = { node: HTMLDivElement | null; claim: () => () => void };
const FooterSlotContext = createContext<FooterSlot | null>(null);

/** A footer given from inside a sheet's body: a level drawn deep in a sheet
 *  it shares (the Plan's drawer) whose buttons, and what it says of them, sit
 *  in the footer. The sheet draws its footer while one is mounted, and it is
 *  claimed before the first paint, so no frame shows the level without it.
 *  Outside a sheet (a level drawn on its own) it is drawn in place, footer and
 *  all. A sheet given `footer` too draws this after it. With nothing in it
 *  (each child false or null), it draws no footer. Inside a sheet its buttons
 *  leave the level's markup for the footer, so no form or fieldset around the
 *  level holds them: a button acts by its own onClick. */
export function SheetFooter({ children }: { children: ReactNode }) {
  const slot = useContext(FooterSlotContext);
  const claim = slot?.claim;
  const any = Children.toArray(children).length > 0;
  useLayoutEffect(() => (any ? claim?.() : undefined), [claim, any]);
  if (!any) return null;
  if (!slot) return <div className="sheet-footer">{children}</div>;
  return slot.node ? createPortal(children, slot.node) : null;
}

export function Sheet({
  open,
  title,
  onClose,
  onBack,
  backLabel = 'Back',
  level: levelName,
  footer,
  wide = false,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  /** Shows a back arrow before the title (a second level inside the drawer). */
  onBack?: () => void;
  /** The back arrow's name, where "Back" alone wouldn't say to what ("Back
   *  to Add to your Timeline"). */
  backLabel?: string;
  /** Which level is shown, for a sheet with more than one inside it (a
   *  budget's: its rollover, then the reset under that), so a step from one
   *  inner level to another moves focus too. Left out, the levels are the
   *  first and any with a back arrow. */
  level?: string;
  /** Its buttons, kept in view at the foot while the body scrolls. A level
   *  inside the body can give them instead, with SheetFooter. */
  footer?: ReactNode;
  /** Uses a wider right-side drawer on desktop (e.g. side-by-side plan compare). */
  wide?: boolean;
  children: ReactNode;
}) {
  // Stays mounted while it slides out, and slides in one frame after mounting.
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const dragged = useSheetDrag({ open, onClose, panel, backdrop });

  // A footer the body's levels give (SheetFooter): drawn while one claims it.
  const [claims, setClaims] = useState(0);
  const [footNode, setFootNode] = useState<HTMLDivElement | null>(null);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const slot = useMemo(() => ({ node: footNode, claim }), [footNode, claim]);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    // Closed by a Back the browser drew itself (iOS's edge swipe): already
    // slid away, so it doesn't slide again.
    if (backStack()?.drawn()) {
      setMounted(false);
      return;
    }
    const timer = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  // Escape, read through a ref so the listener isn't re-added each render.
  const escape = useRef(onClose);
  escape.current = onBack ?? onClose;
  // Back does as Escape does, so a sheet that won't close (saving) stays.
  useBackStep(open, () => escape.current(), { steps: onBack ? 2 : 1 });

  // Once it is on the page: lock the page behind, take focus, listen for
  // Escape and Tab.
  const active = open && mounted;
  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        escape.current();
      } else if (e.key === 'Tab' && panel.current) trapTab(e, panel.current);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      root.style.overflow = overflow;
      // Opened from a control that has since left the page: what its owner
      // named instead (a menu that has since closed names nothing, and
      // focus stays where it falls).
      const back = !before || before.isConnected ? before : (insteadOf.get(before)?.() ?? null);
      const framed = document.activeElement?.tagName === 'IFRAME';
      if (back?.isConnected && !framed) back.focus({ preventScroll: true });
    };
  }, [active]);

  // A new level (back or forward) starts at the top with focus on the panel,
  // not lost with the button that went away. Reset scroll in useLayoutEffect
  // so a level that restores its own scroll position in useEffect (PlanTune)
  // can still win on Back.
  const level = levelName ?? (onBack ? 'inner' : 'top');
  const prevLevel = useRef(level);
  useLayoutEffect(() => {
    if (active && prevLevel.current !== level && bodyRef.current) bodyRef.current.scrollTop = 0;
    prevLevel.current = level;
  }, [level, active]);
  useEffect(() => {
    if (active) panel.current?.focus({ preventScroll: true });
  }, [level, active]);

  if (!mounted) return null;
  return (
    <>
      <div className="sheet-backdrop" data-open={shown} onClick={onClose} aria-hidden="true" ref={backdrop} />
      <div className={wide ? "sheet sheet-wide" : "sheet"} data-open={shown} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
        <div className="sheet-handle" aria-hidden="true" {...dragged} />
        <div className="sheet-header" {...dragged}>
          {onBack && (
            <button className="sheet-icon-btn" onClick={onBack} aria-label={backLabel}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
          )}
          <h2>{title}</h2>
          <button className="sheet-icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <FooterSlotContext.Provider value={slot}>
          <div className="sheet-body" ref={bodyRef}>{children}</div>
        </FooterSlotContext.Provider>
        {(footer || claims > 0) && (
          <div className="sheet-footer">
            {footer}
            {/* Its own node, so a level's footer always follows the sheet's
                (a portal adds to the end of the node it is given). */}
            {claims > 0 && <div className="sheet-footer-slot" ref={setFootNode} />}
          </div>
        )}
      </div>
    </>
  );
}
