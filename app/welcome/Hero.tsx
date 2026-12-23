import { ALEX, AS_IS, FIGURES, PAST_FROM } from './alex';
import s from './home.module.css';
import { PLOT, heightAt, line, percent, share, under, type Point } from './plot';
import { Screen } from './Screen';
import { dollars, millions } from './words';

// The first screen's drawing: Alex's money from 23, over today's dot, to what
// is enough and past it.

/** The age at the drawing's right edge. A narrow screen shows less of it
 *  (.heroPlot is wider than the screen there). */
const TO = 45.4;

const ahead: Point[] = AS_IS.path.map((v, i) => [ALEX.age + i, v]);
const TOP = heightAt(ahead, TO);
const put = ([age, v]: Point): Point => [share(age, PAST_FROM, TO), v / TOP];

const past = FIGURES.past.map((v, i): Point => put([PAST_FROM + (i * (ALEX.age - PAST_FROM)) / (FIGURES.past.length - 1), v]));
const next = ahead.map(put);
const [todayX, todayY] = put([ALEX.age, ALEX.invested]);
const [enoughX, enoughY] = put([AS_IS.age, AS_IS.enough]);

/** The two phones hang under the line, so each one's top is the line's height
 *  over its left edge. Where that edge is depends on the screen's width, which
 *  only CSS knows: a height for each range of widths (home.module.css picks),
 *  each over the middle of where the edge is in it. */
const hang = (edges: number[]) =>
  Object.fromEntries(edges.map((x, i) => [`--hang-${i}`, percent(1 - heightAt([...past, ...next], x))])) as React.CSSProperties;
/** What part of the drawing a narrow screen shows. */
const NARROW = 0.9196;

export function Hero() {
  return (
    <div className={s.run}>
      <div className={s.heroPlot}>
        <svg viewBox={`0 0 ${PLOT} ${PLOT}`} preserveAspectRatio="none" aria-hidden="true">
          <path className={s.mass} d={under([...past, ...next.slice(1)])} />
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
        <Screen of="spending" className={s.phoneTwo} style={hang([0, 0, 0, 0.48, 0.515, 0.515, 0.505])} soon />
        <Screen of="home" className={s.phoneOne} style={hang([0.385 * NARROW, 0.44 * NARROW, 0.575 * NARROW, 0.735, 0.72, 0.68, 0.622])} soon />
      </div>
    </div>
  );
}
