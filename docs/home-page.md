# The home page

The page that introduces Nya to someone who may have no account: at the site's bare `/` once the `home-page` switch is on for everyone, and at `/welcome` in the app before that ([operations.md](operations.md#feature-switches) says who sees it, [architecture.md](architecture.md) how it is served). It sells the app; it is not a screen of it. So it has a look and rules of its own, and the [design guidelines](design/guidelines.md) don't apply to it.

It lives in `app/welcome`. `page.tsx` has the words and the order of the sections, `questions.ts` the questions, `links.ts` the links, `home.module.css` the look, and a file each has the drawn parts: `Hero.tsx`, `Yours.tsx` ("What would yours be?"), `Plan.tsx`, `Lasted.tsx` and `Share.tsx`.

## What it says

One idea: how much is enough, how close you are, worked out from your own numbers, in an app where your data stays yours. It is for people in the US working toward financial independence who watch what things cost them.

- Sections share one theme and never repeat each other. One screen or drawing in each, showing one thing, readable without zooming.
- Headings of about six words, eight at most, that claim or ask. Two sentences under one. One sentence under the headline.
- Talk to "you"; Nya does the work. Plain words: "enough", "what you spend". Say what someone doesn't have to do.
- Say limits plainly, in the sentence they qualify, not in a footnote. A projection is hypothetical, and not advice.
- "Financial independence" once, in the question about what enough means.
- `/security` and `/privacy` are linked once each, in the footer.
- Link only to a page that is there. Features, Planning, Sharing, About and Terms join `links.ts` as each is built.

Four claims about someone's data, no stronger than this: encrypted before it's stored, with a key for each account; never sold; download everything, or delete it and get a receipt; no bank link required.

Never: "retire early", a superlative, an exclamation mark, "bank-level", that Nya can't read your data, an audit there hasn't been, a testimonial or a count of users, or a claim about another app (the import list names some, and that is all).

`test/home-page-view.test.tsx` holds what of this a test can.

## How it looks

Ink and one gold on a pale paper. Gold means money and nothing else, and the page fills with it until there is enough. Headings and figures are in Besley, which only this page loads; the rest is the app's own Red Hat. The logo is the app's (`NyaLogo`), in its light theme's colors. Light alone for now: a dark version is a second set of the colors at the top of `home.module.css`, and of the screens.

The drawings are made on the server, where nobody knows how wide the screen is, so the page is whole without a script and nothing moves as it loads. `plot.ts` says how: each is an SVG stretched over a box that CSS sizes, with its words and dots placed over it by percent. Something that depends on the width in pixels, like how far down the line a phone hangs, has a value for each range of widths, and CSS picks.

Check a change to it at 320, 390, 768, 1024, 1280, 1440 and 1920 pixels at least: nothing past the screen's edge, nothing over anything else, and targets of 44px.

## Its figures

Alex is the demo's single account (`lib/demo-seed/profiles.ts`), and every picture on the page has the same Alex. What is drawn comes from the engine the Plan tab uses:

```bash
bun run home-figures
```

That writes `app/welcome/figures.json` (`scripts/home-figures.ts`): Alex's path as things are and with each set of the changes the page offers, and the replay from the age Alex has enough, of every month since 1871 with the years to 95 after it. Run it after changing the engine, the market history or Alex; `test/home-figures.test.ts` fails until the file is what it makes. One part is invented and says so there: Alex's balance from 23 to 30, before the demo's own year.

"What would yours be?" does its arithmetic in `enough.ts`, by the same rules as Alex's plan (3.5% a year drawn, 5% growth after inflation), so Alex's figures give Alex's answer.

## Its screens

They are the real app, as the demo shows it for Alex: never drawn, never edited, never used twice, and with no caption (the `alt` text says what one shows). Each file in `app/welcome/screens` is cut to exactly what its window shows, in WebP, from a capture 375px wide at three times the size, in light, scrolled to the top with the whole page in it.

| File | From | Left out on each side | From the top | Height | Saved at (width) |
| --- | --- | --- | --- | --- | --- |
| `home.webp` | Home | 0 | 80 | 700 | 660 |
| `spending.webp` | Activity > Spending, November | 16 | 1434 | 398 | 660 |
| `returns.webp` | Accounts > Investments, this year | 0 | 240 | 396 | 1125 |
| `flow.webp` | Activity > Spending, November | 0 | 246 | 463 | 1125 |
| `accounts.webp` | Accounts | 0 | 196 | 640 | 1125 |
| `working.webp` | Plan, Your figures | 0 | 1228 | 666 | 1125 |

Take them again together, on one day: the figures on them agree with each other, with `alex.ts` and with their `alt` text, which has to change with them. They are plain `<img>`s, not `next/image`, whose address the proxy keeps from a signed-out visitor.

## Before showing a change

1. Someone who hasn't seen it reads stills of it alone: what is it, who is it for, what would you do next.
2. What they say is the idea above.
3. The whole page as one strip, not a screen at a time.
4. The same on a phone.
