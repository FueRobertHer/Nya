import { FIGURES, REPLAY_TO, STOPS_AT, type Start } from './alex';
import s from './home.module.css';
import { PLOT, percent, share } from './plot';
import { MONTHS, count } from './words';

// "Would it have lasted?": Alex stopping work in every month on file that has
// the years to 95 after it. A line for each year, its hardest month's.
//
// Drawn at rest for now, its ages off until they do something.

const AGES = [40, 41, 42, 43];
/** The drawing's top, in thousands: what is over it fades out. */
const TOP = 5_200;

/** A start's balance by year, as steps of one year across and thousandths of
 *  TOP up and down: a hundred lines of fifty years each, so written short. */
function trail({ out, balances }: Start, years: number): string {
  const shown = (out === null ? balances : balances.slice(0, out + 2)).slice(0, years + 1);
  // Nothing further over the top than the edge of its fade is seen.
  const ys = shown.map((v) => PLOT - Math.round((Math.min(v, TOP * 1.05) / TOP) * PLOT));
  return `M0 ${ys[0]}l${ys.slice(1).map((y, i) => `1${y - ys[i] < 0 ? '' : ' '}${y - ys[i]}`).join(' ')}`;
}

export function Lasted() {
  const { total, lasted, starts } = FIGURES.replays[STOPS_AT];
  const years = REPLAY_TO - STOPS_AT;
  const ranOut = starts.filter((x): x is Start & { out: number } => x.out !== null).sort((a, b) => b.out - a.out);
  const worst = ranOut[ranOut.length - 1];
  return (
    <section className={s.lasted}>
      <div className={`${s.wrap} ${s.top}`}>
        <div>
          <h2>Would it have lasted?</h2>
          <p>Nya stops the paychecks, then replays US stocks and bonds from every month since 1871 with enough years after it to reach {REPLAY_TO}. Each line here is a different start.</p>
        </div>
        <div>
          <fieldset disabled>
            <legend>Alex stops working at</legend>
            <div className={s.ages}>
              {AGES.map((age) => (
                <label key={age}>
                  <input type="radio" name="stop" value={age} defaultChecked={age === STOPS_AT} />
                  <span>{age}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className={s.verdict}>
            <b>
              {count(lasted)} of {count(total)} starts lasted to {REPLAY_TO}.
            </b>
            <span>
              The worst began in {MONTHS[worst.month - 1]} {worst.year}. It ran out at {STOPS_AT + worst.out}.
            </span>
          </p>
        </div>
      </div>
      <div className={s.paths}>
        <div className={s.pathsPlot}>
          <svg viewBox={`0 0 ${years} ${PLOT}`} preserveAspectRatio="none" role="img" aria-label={`${count(lasted)} of ${count(total)} starts lasted to ${REPLAY_TO}`}>
            {starts.map((x) => x.out === null && <path key={x.year} d={trail(x, years)} />)}
            {ranOut.map((x) => (
              <path key={x.year} className={s.ranOut} d={trail(x, years)} />
            ))}
          </svg>
          <i className={s.dot} style={{ left: percent(share(worst.out + 1, 0, years)), bottom: 0 }} />
          {[1, 2, 3, 4].map((m) => (
            <span key={m} className={s.sum} aria-hidden="true" style={{ bottom: percent((m * 1000) / TOP) }}>
              ${m}M
            </span>
          ))}
          {[STOPS_AT, 55, 65, 75, 85, REPLAY_TO].map((age) => (
            <span key={age} className={age === STOPS_AT ? s.first : age === REPLAY_TO ? s.last : undefined} aria-hidden="true" style={{ left: percent(share(age, STOPS_AT, REPLAY_TO)) }}>
              {age === STOPS_AT ? `Age ${age}` : age}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
