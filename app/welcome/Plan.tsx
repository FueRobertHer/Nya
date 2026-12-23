'use client';

import { useEffect, useRef, useState } from 'react';
import { ALEX, AS_IS, CHANGES, FIGURES, type Life } from './alex';
import s from './home.module.css';
import { useLive } from './live';
import { PLOT, line, percent, share, under, type Point } from './plot';
import { apart, millions } from './words';

// "Planning without the homework.": Alex's path ahead, and what changes it.
// It starts with the first change made, over the path as things are, so it
// shows what the boxes do before one is pressed.

/** The first change alone (CHANGES). */
const AT_REST = 1;

/** The drawing's right edge and top. A narrow screen shows less of it. */
const TO = 48.6;
const TOP = 1_950_000;
const put = (age: number, v: number): Point => [share(age, ALEX.age, TO), v / TOP];
const path = (balances: number[]) => balances.map((v, i) => put(ALEX.age + i, v));

/** The ages named under the ground, the last only where there is room. */
const AGES = [32, 35, 38, 41, 44, 47];

/** How long one life takes to become another, in milliseconds. */
const GLIDE = 520;

/** Part of the way from one life to another. */
function between(a: Life, b: Life, part: number): Life {
  const mix = (p: number, q: number) => p + (q - p) * part;
  return { enough: mix(a.enough, b.enough), age: mix(a.age, b.age), path: a.path.map((v, i) => mix(v, b.path[i])) };
}

/** `life` as it is drawn: moving to it from whatever is drawn now, or there at
 *  once for someone who asked their device for less motion. */
function useGlide(life: Life): Life {
  const [drawn, setDrawn] = useState(life);
  const last = useRef(life);
  useEffect(() => {
    const from = last.current;
    if (from === life) return;
    const draw = (next: Life) => {
      last.current = next;
      setDrawn(next);
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return draw(life);
    const began = performance.now();
    const step = () => {
      const part = (performance.now() - began) / GLIDE;
      if (part >= 1) return draw(life);
      draw(between(from, life, 1 - (1 - part) ** 3));
      frame = requestAnimationFrame(step);
    };
    let frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [life]);
  return drawn;
}

/** The path ahead, over the path as things are when something is changed. */
function Ahead({ life, changed }: { life: Life; changed: boolean }) {
  const drawn = useGlide(life);
  const [x, y] = put(drawn.age, drawn.enough);
  const [wasX, wasY] = put(AS_IS.age, AS_IS.enough);
  return (
    <div className={s.lifeBox}>
      <div className={s.lifePlot}>
        <svg viewBox={`0 0 ${PLOT} ${PLOT}`} preserveAspectRatio="none" aria-hidden="true">
          <path className={s.mass} d={under(path(drawn.path))} />
          {changed && <path className={s.before} d={line(path(AS_IS.path))} />}
          <path className={s.now} d={line(path(drawn.path))} />
          <path className={s.level} d={line([[0, y], [x, y]])} />
          <path className={`${s.level} ${s.drop}`} d={line([[x, y], [x, 0]])} />
        </svg>
        {changed && <i className={`${s.dot} ${s.hollow}`} style={{ left: percent(wasX), bottom: percent(wasY) }} />}
        <i className={`${s.dot} ${s.onGold}`} style={{ left: percent(x), bottom: percent(y) }} />
        {AGES.map((age) => (
          <span key={age} className={age === AGES[AGES.length - 1] ? s.wide : undefined} aria-hidden="true" style={{ left: percent(share(age, ALEX.age, TO)) }}>
            {age}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Plan() {
  const live = useLive();
  const [made, setMade] = useState(AT_REST);
  const life = FIGURES.lives[made];
  const later = Math.round(life.age) - Math.round(AS_IS.age);
  // What is enough covers a year of what Alex spends for good. A child costs
  // for 18 years, some of them after Alex stops, and those aren't in it.
  const child = CHANGES.some((x, i) => x.child && (made >> i) & 1);
  const when = child
    ? `${later === 0 ? 'About the same age' : apart(later)}, not counting the child’s later costs.`
    : `${later === 0 ? 'About the same age as' : `${apart(later)} than`} Alex’s plan now.`;
  return (
    <section className={s.next}>
      <div className={`${s.wrap} ${s.grid}`}>
        <div className={s.ask}>
          <h2>Planning without the homework.</h2>
          <p>Nya projects your path from numbers it already has: what you spend, what you save and what you’ve invested. Add your age and when you’d like to stop, and the plan is there.</p>
          <fieldset disabled={!live}>
            <legend>Now change Alex’s life</legend>
            {CHANGES.map(({ label }, i) => (
              <label key={label}>
                <input type="checkbox" checked={((made >> i) & 1) === 1} onChange={() => setMade((was) => was ^ (1 << i))} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </div>
      </div>
      <div className={s.lifeField}>
        <p className={s.answer} aria-live="polite" aria-atomic="true">
          <b>
            {millions(life.enough)}, around{'\u00a0'}age{'\u00a0'}
            {Math.round(life.age)}
          </b>
          <span>{made === 0 ? 'That’s enough for Alex as things are.' : when}</span>
        </p>
        <Ahead life={life} changed={made !== 0} />
        <p className={s.fine}>Hypothetical, not advice: what Alex has and saves, growing 5% a year after inflation, before tax.</p>
      </div>
    </section>
  );
}
