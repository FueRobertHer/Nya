import { useId } from 'react';

/** The wash under a chart's one line (the net worth charts, Your path): the
 *  area from the line down to the plot's floor, in --data-wash at the area's
 *  top and fading to nothing at its floor, so the line is what reads and the
 *  area never looks like a second figure. Decoration alone: a band that is
 *  data (the Plan's fan) stays flat. */
export function ChartWash({ d }: { d: string }) {
  const id = useId();
  return (
    <>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--data-wash)" />
        <stop offset="1" stopColor="var(--data-wash)" stopOpacity="0" />
      </linearGradient>
      <path d={d} fill={`url(#${id})`} />
    </>
  );
}
