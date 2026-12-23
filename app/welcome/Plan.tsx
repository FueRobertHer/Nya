import { ALEX, AS_IS, CHANGES, FIGURES } from './alex';
import s from './home.module.css';
import { PLOT, line, percent, share, under, type Point } from './plot';
import { apart, millions } from './words';

// "Planning without the homework.": Alex's path ahead, and what changes it.
// Drawn with the first change made, over the path as things are, so it shows
// what the boxes do before one is pressed.
//
// Drawn at rest for now, its boxes off until they do something.

/** The first change alone (CHANGES). */
const MADE = 1;

/** The drawing's right edge and top. A narrow screen shows less of it. */
const TO = 48.6;
const TOP = 1_950_000;
const put = (age: number, v: number): Point => [share(age, ALEX.age, TO), v / TOP];
const path = (balances: number[]) => balances.map((v, i) => put(ALEX.age + i, v));

/** The ages named under the ground, the last only where there is room. */
const AGES = [32, 35, 38, 41, 44, 47];

export function Plan() {
  const life = FIGURES.lives[MADE];
  const [x, y] = put(life.age, life.enough);
  const [wasX, wasY] = put(AS_IS.age, AS_IS.enough);
  const later = Math.round(life.age) - Math.round(AS_IS.age);
  return (
    <section className={s.next}>
      <div className={`${s.wrap} ${s.grid}`}>
        <div className={s.ask}>
          <h2>Planning without the homework.</h2>
          <p>Nya projects your path from numbers it already has: what you spend, what you save and what you’ve invested. Add your age and when you’d like to stop, and the plan is there.</p>
          <fieldset disabled>
            <legend>Now change Alex’s life</legend>
            {CHANGES.map(({ label }, i) => (
              <label key={label}>
                <input type="checkbox" defaultChecked={((MADE >> i) & 1) === 1} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </div>
      </div>
      <div className={s.lifeField}>
        <p className={s.answer}>
          <b>
            {millions(life.enough)}, around{'\u00a0'}age{'\u00a0'}
            {Math.round(life.age)}
          </b>
          <span>{later === 0 ? 'About the same age as' : `${apart(later)} than`} Alex’s plan now.</span>
        </p>
        <div className={s.lifeBox}>
          <div className={s.lifePlot}>
            <svg viewBox={`0 0 ${PLOT} ${PLOT}`} preserveAspectRatio="none" aria-hidden="true">
              <path className={s.mass} d={under(path(life.path))} />
              <path className={s.before} d={line(path(AS_IS.path))} />
              <path className={s.now} d={line(path(life.path))} />
              <path className={s.level} d={line([[0, y], [x, y]])} />
              <path className={`${s.level} ${s.drop}`} d={line([[x, y], [x, 0]])} />
            </svg>
            <i className={`${s.dot} ${s.hollow}`} style={{ left: percent(wasX), bottom: percent(wasY) }} />
            <i className={`${s.dot} ${s.onGold}`} style={{ left: percent(x), bottom: percent(y) }} />
            {AGES.map((age) => (
              <span key={age} className={age === AGES[AGES.length - 1] ? s.wide : undefined} aria-hidden="true" style={{ left: percent(share(age, ALEX.age, TO)) }}>
                {age}
              </span>
            ))}
          </div>
        </div>
        <p className={s.fine}>Hypothetical, not advice: what Alex has and saves, growing 5% a year after inflation, before tax.</p>
      </div>
    </section>
  );
}
