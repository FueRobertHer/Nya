'use client';

// Dragging a sheet down to close it, on phones (components/Sheet.tsx): by its
// handle or its header, never its body, which scrolls and holds charts and
// fields that take a drag of their own, and never by a button in the header.
// The sheet follows the finger down, its scrim fading with it. Let go far
// enough down, or flicked, it closes as its close button does, with what that
// refuses; else it springs back. The close button does the same for anyone
// who doesn't drag. How far and how fast is Card Mode's (components/swipe.ts),
// turned on its side.
//
// The pointer is the page's until it has gone down more than sideways. The
// two parts take no scroll of the browser's (touch-action in app/globals.css),
// only its pinch, and a second finger ends the drag. A mouse and a panel at
// the side (720px and up) are left alone.
//
// Drawn on the elements themselves, not through React, so a long form isn't
// drawn again at every move. Letting go only takes the drag's own styles off:
// the sheet's transition then carries it from where it is, open or closed, and
// with reduced motion, which has none, it is there at once.

import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { SLOP, swipeMove, swipeOffset, swipeRelease, swipeStart, type Point, type Swipe } from './swipe';

/** The screen a sheet is a panel at the side on (app/globals.css). */
const WIDE = '(min-width: 720px)';
/** How much of a tall sheet counts: a share of all of it would be a long way
 *  for a thumb. */
const REACH = 400;

const at = (e: PointerEvent): Point => ({ x: e.clientY, y: e.clientX, t: e.timeStamp });

/** Handlers for the sheet's handle and header. */
export function useSheetDrag({ open, onClose, panel, backdrop }: { open: boolean; onClose: () => void; panel: RefObject<HTMLElement | null>; backdrop: RefObject<HTMLElement | null> }) {
  const drag = useRef<{ id: number; swipe: Swipe } | null>(null);

  /** Drawn `by` px down, or where it belongs for null. */
  const draw = (by: number | null) => {
    const sheet = panel.current;
    const scrim = backdrop.current;
    if (!sheet || !scrim) return;
    const still = by === null ? '' : 'none';
    sheet.style.transition = still;
    scrim.style.transition = still;
    sheet.style.transform = by === null ? '' : `translateY(${by}px)`;
    scrim.style.opacity = by === null ? '' : String(Math.max(0, 1 - by / (sheet.offsetHeight || 1)));
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    draw(null);
  };

  // Closed under the finger (by Back, or a save that ends): slides out from
  // where it is.
  useEffect(() => {
    if (!open) end();
  });

  return {
    onPointerDown: (e: PointerEvent) => {
      if (!e.isPrimary) return end();
      if (!open || e.pointerType === 'mouse' || (e.target as Element).closest('button, a, input, select, textarea, [role="slider"]') || window.matchMedia(WIDE).matches) return;
      drag.current = { id: e.pointerId, swipe: swipeStart(at(e)) };
    },
    onPointerMove: (e: PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const before = d.swipe.axis;
      d.swipe = swipeMove(d.swipe, at(e));
      // Sideways first: nothing of the sheet's.
      if (d.swipe.axis === 'y') return end();
      if (d.swipe.axis === null) return;
      if (before === null) e.currentTarget.setPointerCapture(e.pointerId);
      // From where the drag was taken for one, so it never jumps.
      draw(Math.max(0, swipeOffset(d.swipe) - SLOP));
    },
    onPointerUp: (e: PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const height = panel.current?.offsetHeight || REACH;
      const down = swipeRelease(d.swipe, at(e), Math.min(height, REACH)) === 'right';
      end();
      if (down) onClose();
    },
    onPointerCancel: (e: PointerEvent) => {
      if (drag.current?.id === e.pointerId) end();
    },
  };
}
