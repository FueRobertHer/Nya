import s from './home.module.css';

// "Share some of it. Keep the rest.": what Alex shares of four accounts, and
// what that lets someone see. Three of the app's four levels, in its words
// (components/Sharing.tsx).
//
// Drawn at rest for now, its choices off until they do something.

const LEVELS = [
  { level: 'none', label: 'Not shared' },
  { level: 'balance', label: 'Balance' },
  { level: 'transactions', label: 'Balance and transactions' },
] as const;
type Level = (typeof LEVELS)[number]['level'];

const ACCOUNTS: { name: string; bank: string; balance: string; level: Level }[] = [
  { name: 'Everyday Checking', bank: 'First Platypus Bank', balance: '$5,133.25', level: 'transactions' },
  { name: 'High-Yield Savings', bank: 'First Platypus Bank', balance: '$25,075.07', level: 'balance' },
  { name: 'Individual Brokerage', bank: 'Wealthfront', balance: '$64,300.00', level: 'none' },
  { name: 'Graduate Student Loan', bank: 'First Gingham Credit Union', balance: '−$13,980.00', level: 'none' },
];

function Sees({ balance, level }: { balance: string; level: Level }) {
  return (
    <p className={s.sees}>
      {level === 'none' ? 'Nothing' : balance}
      <small>{level === 'none' ? 'Not even that it exists' : level === 'balance' ? 'The balance alone' : 'And its transactions'}</small>
    </p>
  );
}

export function Share() {
  return (
    <div className={s.sheet}>
      {ACCOUNTS.map(({ name, bank, balance, level }) => (
        <fieldset key={name} className={s.row} disabled>
          <div className={s.who}>
            <b>{name}</b>
            <span>{bank}</span>
          </div>
          <div className={s.levels} role="radiogroup" aria-label={`${name}: what they see`}>
            {LEVELS.map((x) => (
              <label key={x.level}>
                <input type="radio" name={name} value={x.level} defaultChecked={x.level === level} />
                <span>{x.label}</span>
              </label>
            ))}
          </div>
          <Sees balance={balance} level={level} />
        </fieldset>
      ))}
    </div>
  );
}
