'use client';

import { useState } from 'react';
import s from './home.module.css';
import { useLive } from './live';

// "Share some of it. Keep the rest.": what Alex shares of four accounts, and
// what that lets someone see. Three of the app's four levels, in its words
// (components/Sharing.tsx).

const LEVELS = [
  { level: 'none', label: 'Not shared' },
  { level: 'balance', label: 'Balance' },
  { level: 'transactions', label: 'Balance and transactions' },
] as const;
type Level = (typeof LEVELS)[number]['level'];

const ACCOUNTS: { name: string; bank: string; balance: string; level: Level }[] = [
  { name: 'Everyday Checking', bank: 'First Platypus Bank', balance: '$5,002.31', level: 'transactions' },
  { name: 'High-Yield Savings', bank: 'First Platypus Bank', balance: '$25,875.07', level: 'balance' },
  { name: 'Individual Brokerage', bank: 'Wealthfront', balance: '$64,300.00', level: 'none' },
  { name: 'Graduate Student Loan', bank: 'First Gingham Credit Union', balance: '−$13,560.00', level: 'none' },
];

function Sees({ balance, level }: { balance: string; level: Level }) {
  return (
    <p className={s.sees} aria-live="polite" aria-atomic="true">
      {level === 'none' ? 'Nothing' : balance}
      <small>{level === 'none' ? 'Not even that it exists' : level === 'balance' ? 'The balance alone' : 'And 30 days of transactions'}</small>
    </p>
  );
}

function Row({ name, bank, balance, level: atRest }: (typeof ACCOUNTS)[number]) {
  const live = useLive();
  const [level, setLevel] = useState(atRest);
  return (
    <fieldset className={s.row} aria-label={`${name}: what they see`} disabled={!live}>
      <div className={s.who}>
        <b>{name}</b>
        <span>{bank}</span>
      </div>
      <div className={s.levels}>
        {LEVELS.map((x) => (
          <label key={x.level}>
            <input type="radio" name={name} value={x.level} checked={x.level === level} onChange={() => setLevel(x.level)} />
            <span>{x.label}</span>
          </label>
        ))}
      </div>
      <Sees balance={balance} level={level} />
    </fieldset>
  );
}

export function Share() {
  return (
    <div className={s.sheet}>
      {ACCOUNTS.map((account) => (
        <Row key={account.name} {...account} />
      ))}
    </div>
  );
}
