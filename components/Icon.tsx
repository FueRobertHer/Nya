// components/Icon.tsx
//
// The app's own icons (docs/design/design-system.md "Icons"): solid, blocky
// shapes with square ends, as the logo's bars are, on a 24px grid. One way to
// draw them, and the shapes the dashboard's frame needs: the header's, the ⋯
// and the empty screens'. A tab's are in tab-icons.ts, a transaction's
// category's in category-icons.ts, so each loads with what shows it.
//
// An icon is never the only thing that says something: it is hidden from a
// screen reader, and the words beside it (or its button's name) say the same.
// Not a client module, so a server page can draw one.

/** A shape's parts: a filled path, or with `line` a stroke that wide. */
export type Shape = readonly { readonly d: string; readonly line?: number }[];

export function Icon({ shape, className }: { shape: Shape; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true">
      {shape.map(({ d, line }) =>
        line ? <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth={line} strokeLinejoin="round" /> : <path key={d} d={d} />
      )}
    </svg>
  );
}

// ---- The header's and a card's buttons ----

/** Refresh: a circling arrow. */
export const REFRESH: Shape = [{ d: 'M19.5 14.5A8 8 0 1 1 17.7 6.3', line: 2 }, { d: 'M20.29 2.21c0.12 -0.12 0.21 -0.08 0.21 0.09v7.4c0 0.17 -0.13 0.3 -0.3 0.3h-7.4c-0.17 0 -0.21 -0.09 -0.09 -0.21z' }];

/** Hide amounts: an eye, and the same eye crossed out while they are hidden. */
export const EYE: Shape = [{ d: 'M1.5 12Q6 5 12 5Q18 5 22.5 12Q18 19 12 19Q6 19 1.5 12Z', line: 2 }, { d: 'M8.6 12c0 -1.88 1.52 -3.4 3.4 -3.4c1.88 0 3.4 1.52 3.4 3.4c0 1.88 -1.52 3.4 -3.4 3.4c-1.88 0 -3.4 -1.52 -3.4 -3.4z' }];
export const EYE_OFF: Shape = [{ d: 'M10.08 5.19Q11.02 5 12 5Q18 5 22.5 12Q21.33 13.82 20.06 15.16M17.27 17.47Q14.8 19 12 19Q6 19 1.5 12Q3.8 8.43 6.48 6.68', line: 2 }, { d: 'M9.5 9.7A3.4 3.4 0 0 0 14.3 14.5Z' }, { d: 'M3 3.2L20.6 20.8', line: 2.4 }];

/** A menu's button: ⋯. */
export const MORE: Shape = [{ d: 'M3 10.5c0 -0.28 0.22 -0.5 0.5 -0.5h3c0.28 0 0.5 0.22 0.5 0.5v3c0 0.28 -0.22 0.5 -0.5 0.5h-3c-0.28 0 -0.5 -0.22 -0.5 -0.5zM10 10.5c0 -0.28 0.22 -0.5 0.5 -0.5h3c0.28 0 0.5 0.22 0.5 0.5v3c0 0.28 -0.22 0.5 -0.5 0.5h-3c-0.28 0 -0.5 -0.22 -0.5 -0.5zM17 10.5c0 -0.28 0.22 -0.5 0.5 -0.5h3c0.28 0 0.5 0.22 0.5 0.5v3c0 0.28 -0.22 0.5 -0.5 0.5h-3c-0.28 0 -0.5 -0.22 -0.5 -0.5z' }];

// ---- Empty screens' (components/EmptyState.tsx) ----
// Budgets' is its tab's (tab-icons.ts).

/** Goals: a target. */
export const TARGET: Shape = [{ d: 'M1.5 12c0 -5.8 4.7 -10.5 10.5 -10.5c5.8 0 10.5 4.7 10.5 10.5c0 5.8 -4.7 10.5 -10.5 10.5c-5.8 0 -10.5 -4.7 -10.5 -10.5zM12 3.7c-4.58 0 -8.3 3.72 -8.3 8.3c0 4.58 3.72 8.3 8.3 8.3c4.58 0 8.3 -3.72 8.3 -8.3c0 -4.58 -3.72 -8.3 -8.3 -8.3zM8 12c0 -2.21 1.79 -4 4 -4c2.21 0 4 1.79 4 4c0 2.21 -1.79 4 -4 4c-2.21 0 -4 -1.79 -4 -4z' }];

/** The Plan's Timeline: a flag. */
export const FLAG: Shape = [{ d: 'M3 2.5A0.5 0.5 0 0 1 3.5 2L5.5 2A0.5 0.5 0 0 1 6 2.5L6 21.5A0.5 0.5 0 0 1 5.5 22L3.5 22A0.5 0.5 0 0 1 3 21.5ZM8 3.5A0.5 0.5 0 0 1 8.5 3L20.52 3A0.5 0.5 0 0 1 20.92 3.79L17.71 8.21A0.5 0.5 0 0 0 17.71 8.79L20.92 13.21A0.5 0.5 0 0 1 20.52 14L8.5 14A0.5 0.5 0 0 1 8 13.5Z' }];

/** Bank connections: a bank. */
export const BANK: Shape = [{ d: 'M11.57 1.25c0.24 -0.14 0.63 -0.14 0.87 0l9.63 5.5c0.24 0.14 0.43 0.47 0.43 0.75v1.5c0 0.28 -0.22 0.5 -0.5 0.5h-1v9c0 0.28 -0.22 0.5 -0.5 0.5h1.5c0.28 0 0.5 0.22 0.5 0.5v2c0 0.28 -0.22 0.5 -0.5 0.5h-20c-0.28 0 -0.5 -0.22 -0.5 -0.5v-2c0 -0.28 0.22 -0.5 0.5 -0.5h1.5c-0.28 0 -0.5 -0.22 -0.5 -0.5v-9h-1c-0.28 0 -0.5 -0.22 -0.5 -0.5v-1.5c0 -0.28 0.19 -0.61 0.43 -0.75zM18.5 19c-0.28 0 -0.5 -0.22 -0.5 -0.5v-9h-4.5v9c0 0.28 -0.22 0.5 -0.5 0.5zM11 19c-0.28 0 -0.5 -0.22 -0.5 -0.5v-9h-4.5v9c0 0.28 -0.22 0.5 -0.5 0.5z' }];

/** Shared: two people. */
export const PEOPLE: Shape = [{ d: 'M3.6 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0ZM1 16A3 3 0 0 1 4 13L11.2 13A3 3 0 0 1 14.2 16L14.2 21A0.5 0.5 0 0 1 13.7 21.5L1.5 21.5A0.5 0.5 0 0 1 1 21ZM14.4 8a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0ZM16.2 13L20 13L20 13A3 3 0 0 1 23 16L23 19A0.5 0.5 0 0 1 22.5 19.5L16.7 19.5A0.5 0.5 0 0 1 16.2 19Z' }];
