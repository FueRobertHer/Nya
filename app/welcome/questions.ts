// The questions near the foot of the home page. "Financial independence" is
// said here and nowhere else on it (docs/home-page.md).
export const QUESTIONS: { asks: string; answer: string }[] = [
  {
    asks: 'What does “enough” mean?',
    answer:
      'The amount invested that could cover what you spend from then on. Some people call that financial independence. Nya works it out from your own spending and the share you’d draw each year: 3.5% in Alex’s plan, and yours to change.',
  },
  {
    asks: 'Do I have to link my bank?',
    answer: 'No. Add accounts by hand, import files from your bank, or connect your own SimpleFIN account. Linking through Nya is optional.',
  },
  {
    asks: 'Does Nya see my bank password?',
    answer: 'No. Bank sign-ins happen in Plaid’s window or on your bank’s own page, never in Nya. You can also skip bank linking and use files, SimpleFIN or manual accounts.',
  },
  {
    asks: 'Is there a phone app?',
    answer: 'Nya is a web app. Add it to your Home Screen on iPhone or Android and it opens like any other app, with nothing to install from an app store.',
  },
  {
    asks: 'Does it work outside the US?',
    answer: 'Nya is built for the US. Bank linking covers US institutions, and the plan uses US market history and US tax rules. You can still track accounts in other currencies by hand or from files.',
  },
  {
    asks: 'Can my partner use it with me?',
    answer: 'Yes, each with your own login. Choose what the other sees, account by account, along with net worth, spending, budgets or goals. Sharing is read-only, so you can’t edit a budget together.',
  },
  {
    asks: 'Can I bring my history from another app?',
    answer:
      'Yes. Nya imports from Monarch, YNAB, Lunch Money, Actual Budget or ZeroSum, and one Undo puts everything back if it isn’t right. If you keep a spreadsheet, save it as a CSV and say which column is which.',
  },
  {
    asks: 'Are the projections advice?',
    answer: 'No. They’re hypothetical, worked out from your own numbers, US market history and Monte Carlo simulations. They aren’t a prediction, and they aren’t advice.',
  },
  {
    asks: 'What happens to my data if I leave?',
    answer:
      'Download everything as JSON, or your transactions as CSV or OFX, or delete your account for good. Deleting disconnects your banks, removes everything Nya stores for you and gives you a receipt showing when any older backups expire.',
  },
  { asks: 'Who makes Nya?', answer: 'One independent developer. Nya is paid for by its subscribers, not by ads or by selling your data.' },
];
