'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { AHEAD, ALEX, PAST, PAST_FROM } from './alex';
import s from './home.module.css';
import { Hint } from './Hint';
import { useLive } from './live';
import { heightAt, percent, share } from './plot';
import { dollars } from './words';

// Alex's money at any age, over the first screen's drawing (Hero.tsx): where a
// pointer is along it, or by the arrow keys.

const MONEY = [...PAST, ...AHEAD];

/** `to` and `top` are the age at the drawing's right edge and the money at its
 *  top. */
export function Scrub({ to, top }: { to: number; top: number }) {
  const live = useLive();
  const [age, setAge] = useState(ALEX.age);
  /** The last age this screen shows: a narrow one cuts the drawing off. */
  const [last, setLast] = useState(to);
  const [shown, setShown] = useState(false);
  if (!live) return null;

  const show = (el: HTMLElement, at: (last: number) => number) => {
    const plot = el.parentElement!;
    const seen = Math.min(1, plot.parentElement!.clientWidth / plot.clientWidth) || 1;
    const end = PAST_FROM + seen * (to - PAST_FROM);
    setLast(end);
    setAge(Math.max(PAST_FROM, Math.min(end, at(end))));
    setShown(true);
  };
  const point = (e: PointerEvent<HTMLElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    show(e.currentTarget, () => PAST_FROM + ((e.clientX - left) / width) * (to - PAST_FROM));
  };
  const press = (e: KeyboardEvent<HTMLElement>) => {
    // From the age it says, which a pointer can have left part of a year past.
    const said = Math.floor(age);
    const steps: Record<string, (last: number) => number> = {
      ArrowRight: () => said + 1,
      ArrowUp: () => said + 1,
      ArrowLeft: () => said - 1,
      ArrowDown: () => said - 1,
      Home: () => PAST_FROM,
      End: (end) => Math.floor(end),
    };
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    show(e.currentTarget, (end) => Math.min(Math.floor(end), step(end)));
  };
  const hide = () => setShown(false);

  const money = heightAt(MONEY, age);
  // To the nearest $50, which what Alex has today is.
  const amount = dollars(Math.round(money / 50) * 50);
  const when = `${age > ALEX.age ? 'projected at' : 'at'} ${Math.floor(age)}`;
  const [x, y] = [share(age, PAST_FROM, to), money / top];
  return (
    <>
      <div
        className={s.scrub}
        role="slider"
        tabIndex={0}
        aria-label="Alex’s money by age"
        aria-valuemin={PAST_FROM}
        aria-valuemax={Math.floor(last)}
        aria-valuenow={Math.floor(age)}
        aria-valuetext={`${amount}, ${when}`}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={hide}
        onPointerCancel={hide}
        onFocus={() => setShown(true)}
        onBlur={hide}
        onKeyDown={press}
      />
      {shown && (
        <div className={s.scrubbed} aria-hidden="true">
          <i className={s.plumb} style={{ left: percent(x), height: percent(y) }} />
          <i className={`${s.dot} ${s.ring}`} style={{ left: percent(x), bottom: percent(y) }} />
          <Hint x={x} y={y}>
            <b>{amount}</b>
            {when}
          </Hint>
        </div>
      )}
    </>
  );
}
