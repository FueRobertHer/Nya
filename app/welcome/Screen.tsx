import accounts from './screens/accounts.webp';
import flow from './screens/flow.webp';
import home from './screens/home.webp';
import returns from './screens/returns.webp';
import spending from './screens/spending.webp';
import working from './screens/working.webp';
import s from './home.module.css';

// Alex's screens in the demo, each cut to what its window shows
// (docs/home-page.md says how they are made). A plain <img>: next/image is
// served from /_next/image, which the proxy sends a signed-out visitor away
// from, and these are already the size they are shown at.
const SCREENS = {
  home: { image: home, width: 660, height: 1232, alt: 'Nya’s Home tab: net worth of $227,443.94, up 62.3% over the past year.' },
  spending: { image: spending, width: 660, height: 766, alt: 'November’s spending in Nya: housing $2,138.45, food $492.92, and four smaller groups.' },
  returns: { image: returns, width: 1125, height: 1188, alt: 'Investment returns in Nya: $20,915.67 this year, a 13.6% rate of return, charted against the balance without returns.' },
  flow: { image: flow, width: 1125, height: 1389, alt: 'November in Nya: $6,862.22 in, $2,946.81 out and $3,915.41 kept, drawn as a flow from paycheck to housing, food and what was left over.' },
  accounts: { image: accounts, width: 1125, height: 1920, alt: 'Alex’s accounts in Nya: $30,328.32 in cash, $1,354.38 owed on a card, $212,450.00 invested and $13,980.00 in loans, then each account.' },
  working: { image: working, width: 1125, height: 1998, alt: 'How Nya worked out Alex’s number: $1,176,439, from $41,175 of spending a year at 3.5%, with $212,450 invested and $66,263 saved a year, and notes on what each figure leaves out.' },
};

/** `soon`: on the first screen, so not left until it is scrolled to. */
export function Screen({ of, className, style, soon = false }: { of: keyof typeof SCREENS; className?: string; style?: React.CSSProperties; soon?: boolean }) {
  const { image, width, height, alt } = SCREENS[of];
  return (
    <div className={className ? `${s.win} ${className}` : s.win} style={style}>
      <img src={typeof image === 'string' ? image : image.src} width={width} height={height} alt={alt} loading={soon ? undefined : 'lazy'} />
    </div>
  );
}
