import { AHEAD, ALEX, AS_IS, PAST, PAST_FROM } from './alex';
import s from './home.module.css';
import { PLOT, fadeFrom, heightAt, line, percent, share, under, type Point } from './plot';
import { Screen } from './Screen';
import { Scrub } from './Scrub';
import { dollars, millions } from './words';

// The first screen's drawing: Alex's money from 23, over today's dot, to what
// is enough and past it.

/** The age at the drawing's right edge. A narrow screen shows less of it
 *  (.heroPlot is wider than the screen there). */
const TO = 45.4;

const TOP = heightAt(AHEAD, TO);
const put = ([age, v]: Point): Point => [share(age, PAST_FROM, TO), v / TOP];

const past = PAST.map(put);
const next = AHEAD.map(put);
const [todayX, todayY] = put([ALEX.age, ALEX.invested]);
const [enoughX, enoughY] = put([AS_IS.age, AS_IS.enough]);

/** The gold is at its strongest along the path ahead and fades away from it,
 *  so it glows on the navy and the dots keep its edge. */
const FADE = 'hero-fade';
const seen: Point[] = [...next.filter(([x]) => x < 1), [1, heightAt(next, 1)]];
const STOPS: [offset: number, opacity: number][] = [
  [0, 1],
  [0.12, 0.72],
  [0.4, 0.3],
  [1, 0],
];

/** The two phones hang under the line, so each one's top is the line's height
 *  over its left edge. Where that edge is depends on the screen's width, which
 *  only CSS knows: a height for each range of widths (home.module.css picks),
 *  taken where the edge is at one width in it. */
const hang = (edges: number[]) =>
  Object.fromEntries(edges.map((x, i) => [`--hang-${i}`, percent(1 - heightAt([...past, ...next], x))])) as React.CSSProperties;
/** What part of the drawing a narrow screen shows. */
const NARROW = 0.9196;

export function Hero() {
  return (
    <div className={s.run}>
      <div className={s.heroPlot}>
        <svg viewBox={`0 0 ${PLOT} ${PLOT}`} preserveAspectRatio="none" aria-hidden="true">
          <linearGradient id={FADE} gradientUnits="userSpaceOnUse" {...fadeFrom(seen, 620)}>
            {STOPS.map(([offset, opacity]) => (
              <stop key={offset} className={s.glow} offset={offset} stopOpacity={opacity} />
            ))}
          </linearGradient>
          <path fill={`url(#${FADE})`} d={under([...past, ...next.slice(1)])} />
          <path className={s.was} d={under(past)} />
          <path className={s.track} d={line(past)} />
          <path className={`${s.track} ${s.ahead}`} d={line(next)} />
        </svg>
        <div className={s.enough} style={{ right: percent(1 - enoughX), bottom: percent(enoughY) }}>
          <b>{millions(AS_IS.enough)}</b>
          <span className={s.roomy}>
            covers the {dollars(Math.round(ALEX.spending / 120) * 10)} a month Alex spends,
            <br />
            taxes aside, from around age {Math.round(AS_IS.age)}
          </span>
          <span className={s.tight}>
            covers Alex’s {dollars(Math.round(ALEX.spending / 120) * 10)} a month,
            <br />
            taxes aside, from around age {Math.round(AS_IS.age)}
          </span>
        </div>
        <i className={`${s.dot} ${s.onGold}`} style={{ left: percent(enoughX), bottom: percent(enoughY) }} />
        <i className={s.dot} style={{ left: percent(todayX), bottom: percent(todayY) }} />
        <p className={`${s.tag} ${s.wide}`} style={{ right: percent(1 - todayX), bottom: percent(todayY) }}>
          <b>Alex, our example</b>
          {ALEX.age}, with {dollars(ALEX.invested)} invested
        </p>
        <p className={`${s.tag} ${s.narrow}`} style={{ bottom: percent(todayY) }}>
          <b>Alex, {ALEX.age}</b>
          our example, with
          <br />
          {dollars(ALEX.invested)} invested
        </p>
        <Scrub to={TO} top={TOP} />
        <Screen of="spending" className={s.phoneTwo} style={hang([0, 0, 0, 0.48, 0.515, 0.515, 0.505])} soon />
        <Screen of="home" className={s.phoneOne} style={hang([0.385 * NARROW, 0.44 * NARROW, 0.575 * NARROW, 0.735, 0.72, 0.68, 0.622])} soon />
      </div>
    </div>
  );
}
