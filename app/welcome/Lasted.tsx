'use client';

import { memo, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { FIGURES, REPLAY_TO, REPLAY_TOP, STOPS, STOPS_AT, type Start, type Verdict } from './alex';
import s from './home.module.css';
import { Hint } from './Hint';
import { Paths, trail } from './Paths';
import { PLOT } from './plot';
import { MONTHS, count } from './words';

// "Would it have lasted?": Alex stopping work in every month on file that has
// the years to 95 after it. A line for each year, its hardest month's.
//
// The page comes with the first age's lines (`children`, drawn by the server).
// The rest, and what pointing at a line says, need starts.ts, which is large:
// it is fetched as this part comes near, and the ages are off until it is
// here, so an age is never chosen that can't be drawn.

const Drawn = memo(Paths);

/** How near a line the pointer has to be, in pixels. */
const NEAR = 70;

/** What came of it, in two sentences. */
function said(age: number, { total, lasted, worst }: Verdict): [string, string] {
  if (!worst) return [`All ${count(total)} starts lasted to ${REPLAY_TO}.`, 'Even the one that began in September 1929.'];
  const month = `${MONTHS[worst.month - 1]} ${worst.year}`;
  return [
    `${count(lasted)} of ${count(total)} starts lasted to ${REPLAY_TO}.`,
    total - lasted === 1 ? `Only ${month} ran out, at ${age + worst.out}.` : `The worst began in ${month}. It ran out at ${age + worst.out}.`,
  ];
}

export function Lasted({ children }: { children: ReactNode }) {
  const section = useRef<HTMLElement>(null);
  const [all, setAll] = useState<Record<string, Start[]> | null>(null);
  const [age, setAge] = useState(STOPS_AT);
  /** The start pointed at, and the year of it the pointer is over. */
  const [at, setAt] = useState<{ start: Start; year: number } | null>(null);

  useEffect(() => {
    let here = true;
    const near = new IntersectionObserver(
      (seen) => {
        if (!seen.some((x) => x.isIntersecting)) return;
        import('./starts').then(
          ({ STARTS }) => {
            near.disconnect();
            if (here) setAll(STARTS);
          },
          // Asked for again the next time this part comes near.
          () => {}
        );
      },
      { rootMargin: '100% 0px' }
    );
    near.observe(section.current!);
    return () => {
      here = false;
      near.disconnect();
    };
  }, []);

  const years = REPLAY_TO - age;
  const [verdict, worst] = said(age, FIGURES.verdicts[age]);

  const point = (e: PointerEvent<HTMLDivElement>) => {
    if (!all) return;
    const plot = (e.currentTarget.firstChild as Element).getBoundingClientRect();
    const year = Math.round(Math.min(1, Math.max(0, (e.clientX - plot.left) / plot.width)) * years);
    let start: Start | null = null;
    let nearest = NEAR;
    for (const x of all[age]) {
      if (year >= x.balances.length) continue;
      const off = Math.abs(plot.bottom - (x.balances[year] / REPLAY_TOP) * plot.height - e.clientY);
      if (off < nearest) [start, nearest] = [x, off];
    }
    setAt(start && { start, year });
  };
  const leave = () => setAt(null);

  return (
    <section className={s.lasted} ref={section}>
      <div className={`${s.wrap} ${s.top}`}>
        <div>
          <h2>Would it have lasted?</h2>
          <p>Averages hide crashes, so Nya tests your plan with Monte Carlo and by replaying every month of US markets since 1871. Below is the historical replay: each line is a start in a different year, followed to age {REPLAY_TO}.</p>
        </div>
        <div>
          <fieldset disabled={!all}>
            <legend>Alex stops working at</legend>
            <div className={s.ages}>
              {STOPS.map((x) => (
                <label key={x}>
                  <input
                    type="radio"
                    name="stop"
                    value={x}
                    checked={x === age}
                    onChange={() => {
                      setAge(x);
                      leave();
                    }}
                  />
                  <span>{x}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className={s.verdict} aria-live="polite" aria-atomic="true">
            <b>{verdict}</b>
            <span>{worst}</span>
          </p>
        </div>
      </div>
      <div className={s.paths} onPointerMove={point} onPointerDown={point} onPointerLeave={leave} onPointerCancel={leave}>
        {all ? <Drawn age={age} starts={all[age]} /> : children}
        {at && (
          <div className={s.pathsPlot} aria-hidden="true">
            <svg viewBox={`0 0 ${years} ${PLOT}`} preserveAspectRatio="none">
              <path className={s.hot} d={trail(at.start)} />
            </svg>
            <Hint x={at.year / years} y={at.start.balances[at.year] / REPLAY_TOP}>
              <b>
                {MONTHS[at.start.month - 1]} {at.start.year}
              </b>
              {at.start.out === null ? `lasted to ${REPLAY_TO}` : `ran out at ${age + at.start.out}`}
            </Hint>
          </div>
        )}
      </div>
    </section>
  );
}
