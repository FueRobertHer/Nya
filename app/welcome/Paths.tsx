import { FIGURES, REPLAY_TO, REPLAY_TOP, type Start } from './alex';
import s from './home.module.css';
import { PLOT, percent, share } from './plot';
import { count } from './words';

// The drawing of "Would it have lasted?" (Lasted.tsx) for one age to stop at:
// a line for each start, those that ran out over the rest.

/** A start's balance by year, as steps of one year across and thousandths of
 *  REPLAY_TOP up and down: a hundred lines of fifty years each, so written
 *  short. */
export function trail({ balances }: Start): string {
  const ys = balances.map((v) => PLOT - Math.round((v / REPLAY_TOP) * PLOT));
  return `M0 ${ys[0]}l${ys.slice(1).map((y, i) => `1${y - ys[i] < 0 ? '' : ' '}${y - ys[i]}`).join(' ')}`;
}

export function Paths({ age, starts }: { age: number; starts: Start[] }) {
  const { total, lasted, worst } = FIGURES.verdicts[age];
  const years = REPLAY_TO - age;
  return (
    <div className={s.pathsPlot}>
      <svg viewBox={`0 0 ${years} ${PLOT}`} preserveAspectRatio="none" role="img" aria-label={`${count(lasted)} of ${count(total)} starts lasted to ${REPLAY_TO}`}>
        {starts.map((x) => x.out === null && <path key={x.year} d={trail(x)} />)}
        {starts.map((x) => x.out !== null && <path key={x.year} className={s.ranOut} d={trail(x)} />)}
      </svg>
      {worst && <i className={s.dot} style={{ left: percent(share(worst.out + 1, 0, years)), bottom: 0 }} />}
      {[1, 2, 3, 4].map((m) => (
        <span key={m} className={s.sum} aria-hidden="true" style={{ bottom: percent((m * 1000) / REPLAY_TOP) }}>
          ${m}M
        </span>
      ))}
      {[age, 55, 65, 75, 85, REPLAY_TO].map((a) => (
        <span key={a} className={a === age ? s.first : a === REPLAY_TO ? s.last : undefined} aria-hidden="true" style={{ left: percent(share(a, age, REPLAY_TO)) }}>
          {a === age ? `Age ${a}` : a}
        </span>
      ))}
    </div>
  );
}
