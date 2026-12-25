'use client';

import { useState } from 'react';
import { LIMIT, yours, type Given } from './enough';
import s from './home.module.css';
import { useLive } from './live';
import { PLOT, percent } from './plot';
import { dollars, enoughWords } from './words';

// "What would yours be?": three numbers, and how far they are from enough. The
// band is enough; the darker gold is there today and each slab is a year's
// growth and savings.

const AT_REST: Given = { spend: 4_000, have: 150_000, save: 2_000 };

const SLIDERS: { of: keyof Given; label: string; most: number; least: number; step: number; monthly: boolean }[] = [
  { of: 'spend', label: 'You spend', least: 1_000, most: 15_000, step: 100, monthly: true },
  { of: 'have', label: 'You’ve invested', least: 0, most: 2_000_000, step: 5_000, monthly: false },
  { of: 'save', label: 'You save', least: 0, most: 10_000, step: 100, monthly: true },
];

/** Under the band, "Today" stands over the edge of what is there, no nearer
 *  the band's start than this, in pixels, nor its end than `room`. */
const EDGE = 42;
/** What the last year's name takes at the band's end, with room for half of
 *  "Today" before it. A figure is 9px wide or less. */
const room = (end: string) => (end ? end.length * 9 + 50 : EDGE);

/** The years named under the band, every five, that have room beside "Today"
 *  and the last one's name on a screen this wide. */
function named(at: number[], end: string, width: number): number[] {
  const today = Math.max(EDGE, Math.min(width - room(end), at[0] * width));
  let right = today + 40;
  const most = width - 50 - end.length * 9;
  const out: number[] = [];
  for (let year = 5; year < at.length - 1; year += 5) {
    const x = at[year] * width;
    if (x - 20 <= right || x + 20 >= most) continue;
    out.push(year);
    right = x + 30;
  }
  return out;
}

export function Yours() {
  const live = useLive();
  const [given, setGiven] = useState(AT_REST);
  const { enough, years, away, percent: there } = yours(given);
  const at = years.map((v) => Math.min(1, v / enough));
  const end = away === null ? '' : away === 0 ? 'Today' : away === 1 ? '1 year' : `${away} years`;
  const now = given.have ? `You’re ${there}% there` : 'You’re starting from zero';
  const far = away === 0 ? 'You’re already there.' : away === null ? `${now}, and more than ${LIMIT} years away.` : `${now}, and about ${away === 1 ? 'a year' : `${away} years`} away.`;
  // Which years have room depends on the screen's width, which only CSS knows:
  // each width's own, from its narrowest.
  const widths = [
    { has: named(at, end, 320), not: s.notNarrow },
    { has: named(at, end, 900), not: s.notWide },
    { has: named(at, end, 1200), not: s.notWidest },
  ];
  return (
    <section className={s.mine}>
      <div className={`${s.wrap} ${s.top}`}>
        <div>
          <h2>What would yours be?</h2>
          <p>Try your own numbers. Darker gold is today, and each slice after it adds a year of saving and 5% growth after inflation, before tax.</p>
        </div>
        <output className={s.verdict} htmlFor="spend have save">
          <b>{enoughWords(enough)}</b>
          <span>
            covers {dollars(given.spend)} a month, drawing 3.5% a year. {far}
          </span>
        </output>
      </div>
      <div className={s.band} role="img" aria-label={`${dollars(given.have)} today, ${there}% of enough${away ? `, filled in about ${end}` : ''}`}>
        <svg viewBox={`0 0 ${PLOT} 1`} preserveAspectRatio="none" aria-hidden="true">
          <rect className={s.mass} width={at[at.length - 1] * PLOT} height={1} />
          <rect className={s.was} width={at[0] * PLOT} height={1} />
          {/* None hard against the band's end, which is the line there. */}
          {at.slice(0, -1).map((x, year) => (away === null || x < 0.99) && <line key={year} x1={x * PLOT} x2={x * PLOT} y2={1} />)}
        </svg>
        {away !== 0 && (
          <span style={{ left: `clamp(${EDGE}px, ${percent(at[0])}, 100% - ${room(end)}px)` }}>Today</span>
        )}
        {[...new Set(widths.flatMap((w) => w.has))].map((year) => (
          <span key={year} className={widths.flatMap((w) => (w.has.includes(year) ? [] : [w.not])).join(' ') || undefined} style={{ left: percent(at[year]) }}>
            {year}
          </span>
        ))}
        {end && <span className={s.end}>{end}</span>}
      </div>
      <div className={s.wrap}>
        <div className={s.dials}>
          {SLIDERS.map(({ of, label, least, most, step, monthly }) => (
            <div key={of}>
              <label htmlFor={of}>{label}</label>
              <p>
                <b>{dollars(given[of])}</b>
                {monthly && ' a month'}
              </p>
              <input
                type="range"
                id={of}
                min={least}
                max={most}
                step={step}
                value={given[of]}
                onChange={(e) => {
                  const to = Number(e.target.value);
                  setGiven((was) => ({ ...was, [of]: to }));
                }}
                aria-valuetext={`${dollars(given[of])}${monthly ? ' a month' : ''}`}
                style={{ '--filled': percent((given[of] - least) / (most - least)) } as React.CSSProperties}
                disabled={!live}
              />
            </div>
          ))}
        </div>
        <p className={s.then}>Three sliders can only guess. Nya works it out from what you really own, spend and save.</p>
      </div>
    </section>
  );
}
