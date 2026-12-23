import type { ReactNode } from 'react';
import s from './home.module.css';
import { percent } from './plot';

/** What a drawing says of the point a visitor is at, over that point: `x` and
 *  `y` are shares of the drawing, across and up. It leans in from either side,
 *  so it never passes the drawing's edges. */
export function Hint({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return (
    <p className={s.hint} style={{ left: percent(x), bottom: `min(${percent(y)} + 18px, 100% - 66px)`, '--x': x } as React.CSSProperties}>
      {children}
    </p>
  );
}
