import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { NyaLogo } from '@/components/Brand';
import { movedToApp } from '@/lib/app-url';
import { homePlace } from '@/lib/home-page';
import { STOPS_AT } from './alex';
import { ForgetApp } from './ForgetApp';
import { Hero } from './Hero';
import { Lasted } from './Lasted';
import { Paths } from './Paths';
import { Plan } from './Plan';
import { Screen } from './Screen';
import { Share } from './Share';
import { Yours } from './Yours';
import { besley } from './font';
import s from './home.module.css';
import { DEMO, FOOTER, HEADER, SIGN_IN, type Link } from './links';
import { QUESTIONS } from './questions';
import { STARTS } from './starts';

export const metadata: Metadata = {
  title: 'Nya: how much is enough?',
  description: 'Nya adds up everything you own, watches what you really spend, and shows you how close you are to never needing a paycheck again.',
  robots: { index: false, follow: false },
};

// The page that introduces Nya: at the site's address once its switch is on
// for everyone, and here before that, for whoever it is on for
// (lib/home-gate.ts, which proxy.ts asks). The proxy lets nobody else here,
// and a request that comes without its mark gets a 404.
// Reads no stored data and has no server action.
//
// The root layout draws it without Clerk, so its links into the app are plain
// `<a>`s, never next/link: the browser has to load a whole page there, for the
// layout to be drawn again with it (test/client-imports.test.ts).
//
// It has a look of its own, outside the app's design system, and rules of its
// own for what it says: docs/home-page.md.
export default async function HomePage() {
  const asked = await headers();
  const place = homePlace(asked);
  if (!place) notFound();
  const app = (path: string) => movedToApp(asked.get('host'), path) ?? path;
  const link = ({ label, href, inApp }: Link) => (
    <a key={label} className={s.link} href={inApp ? app(href) : href}>
      {label}
    </a>
  );
  const tryIt = (
    <a className={`${s.btn} ${s.main}`} href={app(SIGN_IN)}>
      Try it free
    </a>
  );
  const demo = (
    <a className={`${s.btn} ${s.quiet}`} href={DEMO}>
      See the demo
    </a>
  );
  return (
    <div className={`${besley.variable} ${s.home}`} id="top">
      {place === 'site' && <ForgetApp />}
      <header className={`${s.wrap} ${s.bar} ${s.open}`}>
        <a className={s.logo} href="#top">
          <NyaLogo />
          <span className="visually-hidden">Nya</span>
        </a>
        <nav aria-label="Main">
          {HEADER.map(link)}
          <a className={`${s.link} ${s.in}`} href={app(SIGN_IN)}>
            Sign in
          </a>
          {tryIt}
        </nav>
      </header>
      <main>
        <section className={`${s.hero} ${s.open}`}>
          <div className={s.wrap}>
            <div className={s.pitch}>
              <h1>How much is enough?</h1>
              <p>Nya adds up everything you own, watches what you really spend, and shows you how close you are to never needing a paycheck again.</p>
              <div className={s.acts}>
                {tryIt}
                {demo}
              </div>
              <p className={s.small}>Free for 30 days, no card needed.</p>
            </div>
          </div>
          <Hero />
        </section>

        <Yours />

        <section className={`${s.wrap} ${s.record}`}>
          <div className={s.lead}>
            <h2>See where your money is.</h2>
            <p>Nya keeps the record: what comes in, what goes out, what it earns and what it all adds up to. Every account counts, linked or not.</p>
          </div>
          <div className={s.col}>
            <h3>What it earned</h3>
            <p>How much of a balance you put in yourself, and how much the market added.</p>
            <Screen of="returns" />
          </div>
          <div className={s.col}>
            <h3>Where it went</h3>
            <p>What came in, what went out and what you kept, for a month or a year.</p>
            <Screen of="flow" />
          </div>
          <div className={`${s.col} ${s.tall}`}>
            <h3>What you have</h3>
            <p>Checking, cards, loans, investments and the cash in a drawer, added up every day.</p>
            <Screen of="accounts" />
          </div>
        </section>

        <Plan />

        <section className={`${s.wrap} ${s.honest}`}>
          <Screen of="working" />
          <div>
            <h2>It shows its work.</h2>
            <p>Every number says where it came from, what it counts and what it left out. This one leaves out taxes and health insurance, and Nya can work out both, year by year.</p>
          </div>
        </section>

        <Lasted>
          <Paths age={STOPS_AT} starts={STARTS[STOPS_AT]} />
        </Lasted>

        <section className={`${s.wrap} ${s.start}`}>
          <h2>Start with what you have.</h2>
          <dl>
            <div>
              <dt>Link your banks.</dt>
              <dd>US banks, cards, loans and brokerages, kept up to date for you.</dd>
            </div>
            <div>
              <dt>Bring a file.</dt>
              <dd>A download from your bank, your own spreadsheet as a CSV, or your history from Monarch, YNAB or Lunch Money. One Undo takes it back out.</dd>
            </div>
            <div>
              <dt>Type it in.</dt>
              <dd>A house, a car, a coin collection. Give it a value and it counts.</dd>
            </div>
          </dl>
        </section>

        <section className={`${s.wrap} ${s.share}`}>
          <div className={s.lead}>
            <h2>Share some of it. Keep the rest.</h2>
            <p>Choose a level for each account and each person, and change it whenever you like. Try it: this is what Alex’s partner would see.</p>
          </div>
          <Share />
          <ul className={s.trust}>
            <li>Encrypted before it’s stored, with a key for each account.</li>
            <li>Never sold. Nya is paid for by its subscribers.</li>
            <li>Download everything, or delete it and get a receipt.</li>
            <li>No bank link required.</li>
          </ul>
        </section>

        <section className={`${s.wrap} ${s.price}`} id="price">
          <div className={s.lead}>
            <h2>Free for 30 days. Then $20 a year.</h2>
            <p>No card needed to start. Stop paying and your data is still yours: view it, download it or delete it.</p>
          </div>
          <div className={s.plans}>
            <div>
              <h3>Nya</h3>
              <p className={s.cost}>
                $20 <small>a year</small>
              </p>
              <p>All the tracking, planning and sharing. Add accounts by hand or from files, and link two banks through Nya.</p>
            </div>
            <div>
              <h3>Nya Plus</h3>
              <p className={s.cost}>
                <small>under</small> $50 <small>a year</small>
              </p>
              <p>Everything in Nya, with more banks linked through Nya.</p>
            </div>
          </div>
          {tryIt}
        </section>

        <section className={`${s.wrap} ${s.faq}`}>
          <h2>Questions</h2>
          <div>
            {QUESTIONS.map(({ asks, answer }) => (
              <details key={asks}>
                <summary>{asks}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className={s.close}>
        <div className={s.wrap}>
          <h2>Find your enough with Nya.</h2>
          <div className={s.acts}>
            {tryIt}
            {demo}
          </div>
          <p className={s.free}>Free for 30 days, no card needed.</p>
          <nav aria-label="Footer">{FOOTER.map(link)}</nav>
          <p className={s.fine}>Alex is an example with simulated accounts. Plan results are hypothetical: not a prediction, and not advice.</p>
        </div>
      </footer>
    </div>
  );
}
