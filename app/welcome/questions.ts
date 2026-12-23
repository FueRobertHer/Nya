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
    answer: 'No. Add accounts by hand, import the files your bank lets you download, or connect your own SimpleFIN account. Linking through Nya is there if you want it.',
  },
  {
    asks: 'Is there a phone app?',
    answer: 'Nya is a web app. Add it to your Home Screen on iPhone or Android and it opens like any other app, with nothing to get from an app store.',
  },
  { asks: 'Does it work outside the US?', answer: 'Nya is built for the US. Bank linking covers US institutions, and the plan works out US tax.' },
  { asks: 'Can my partner use it with me?', answer: 'Yes. You each have your own account, choose what the other sees, and can keep a budget together.' },
  {
    asks: 'Can I bring my history from another app?',
    answer:
      'Yes. Nya imports from Monarch, YNAB, Lunch Money, Actual Budget or ZeroSum, and one Undo puts everything back if it isn’t right. If you keep a spreadsheet, save it as a CSV and say which column is which.',
  },
  { asks: 'Are the projections advice?', answer: 'No. They’re hypothetical, worked out from your own numbers and US market history. They aren’t a prediction, and they aren’t advice.' },
  { asks: 'What happens to my data if I leave?', answer: 'Download everything, then delete it and get a receipt. It is never sold.' },
  { asks: 'Who makes Nya?', answer: 'Nya is built with care by one independent developer. It is paid for by its subscribers, not by ads or by selling data.' },
];
