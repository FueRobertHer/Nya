'use client';

// What a component open over the page gives the system's Back: its own step
// back (lib/back-stack.ts says how, and why it can't wedge). Used by Sheet,
// so by every sheet and its levels, by Settings (the dashboard) and by the
// receipt viewer. The root layout renders BackSteps.

import { useEffect, useLayoutEffect, useRef } from 'react';
import { backStack, type BackLayer } from '@/lib/back-stack';

/** Starts watching for Back before Next's router does (lib/back-stack.ts says
 *  why), on every page of the app. */
export function BackSteps() {
  useEffect(() => void backStack(), []);
  return null;
}

/** While `open`, Back runs `back` once instead of leaving the page. `back` is
 *  what the arrow or the close button on screen does, with what those refuse;
 *  `steps` how many times it can be pressed before nothing is left open, as
 *  far as it knows; `under` keeps it behind every sheet. */
export function useBackStep(open: boolean, back: () => void, { steps = 1, under = false }: { steps?: number; under?: boolean } = {}) {
  const now = useRef(back);
  now.current = back;
  const layer = useRef<BackLayer | null>(null);
  layer.current ??= { back: () => now.current(), steps, under };

  // Closed too: it says the page is drawn, after a reload with a sheet open.
  useEffect(() => backStack()?.begin(), []);
  useLayoutEffect(() => (open ? backStack()?.add(layer.current!) : undefined), [open]);
  useLayoutEffect(() => {
    layer.current!.steps = steps;
    if (open) backStack()?.changed();
  }, [open, steps]);
}
