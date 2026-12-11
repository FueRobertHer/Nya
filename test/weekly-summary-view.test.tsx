import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { WeeklySummaryView, WeeklySummarySheetBody, comesText, draftOf, statusLine, whenLine, whyNotLevel, zoneChoices, type Loaded } from '@/components/WeeklySummaryCard';
import { UnsubscribeView, postUnsubscribe } from '@/components/UnsubscribeForm';
import { SENDS_NOW_PER_DAY, type WeeklySetting } from '@/lib/weekly-summary/settings';

// The weekly summary's card under Manage, its sheet, and the page its link
// opens: what each says for what is saved, what can't be read, and what this
// copy of Nya can't do; and that the preview shown is the server's text,
// whole.

const noop = () => {};
const ON: WeeklySetting = { v: 1, enabled: true, weekday: 1, time_zone: 'America/New_York', updated_at: '2026-10-01T00:00:00.000Z' };
/** A Wednesday in October 2026: New York on summer time, Sydney too. */
const OCT = Date.parse('2026-10-14T12:00:00.000Z');
const ready = (over: Partial<Extract<Loaded, { kind: 'ready' }>> = {}): Loaded => ({ kind: 'ready', setting: null, canSend: true, whyNot: null, demo: false, ...over });
const card = (loaded: Loaded, clerk = true) => renderToStaticMarkup(<WeeklySummaryView loaded={loaded} clerk={clerk} onOpen={noop} />);

type Body = Parameters<typeof WeeklySummarySheetBody>[0];
const sheet = (over: Partial<Body> = {}) =>
  renderToStaticMarkup(
    <WeeklySummarySheetBody
      draft={{ enabled: true, weekday: 1, time_zone: 'America/New_York' }}
      onDraft={noop}
      saved={ON}
      canSend
      whyNot={null}
      demo={false}
      preview={{ kind: 'ready', subject: 'Your week in Nya: a quiet week', text: 'Your week in Nya: Monday, October 5 to Sunday, October 11.\n\nNothing needs your attention this week.\n' }}
      saving={false}
      saveError={null}
      onSave={noop}
      onCancel={noop}
      sending={false}
      sendNote={null}
      onSendNow={noop}
      zones={['America/New_York', 'Europe/London']}
      device="America/New_York"
      now={OCT}
      {...over}
    />
  );

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
/** The notices in `html`, each as its level and its words. */
const notices = (html: string) => [...html.matchAll(/<div class="notice (\w+)"[^>]*>([\s\S]*?)<\/div><\/div>/g)].map((m) => [m[1], text(m[2])]);

describe('the card', () => {
  test('while it loads: its line and its button’s place as placeholders, said once, never "Loading…"', () => {
    const html = card({ kind: 'loading' });
    expect(html).not.toContain('Loading…');
    expect(html.match(/class="skeleton lines-skeleton-/g)).toHaveLength(1);
    expect(html).toContain('<span class="skeleton block weekly-summary-skeleton-button" aria-hidden="true"></span>');
    expect(html).toContain('<p class="visually-hidden" role="status">Loading your weekly summary</p>');
    // Nothing said of whether it is on until that is known.
    expect(html).not.toContain('class="badge');
  });

  test('its heading, with a badge beside it: Off, or the day it comes in the accent', () => {
    const off = card(ready());
    const head = off.match(/^<section class="card stack weekly-summary-card" aria-labelledby="([^"]+)"><div class="card-header"><h2 id="([^"]+)">Weekly summary<\/h2><span class="badge">Off<\/span><\/div>/);
    expect(head).not.toBeNull();
    expect(head![1]).toBe(head![2]);
    expect(card(ready({ setting: { ...ON, enabled: false } }))).toContain('>Weekly summary</h2><span class="badge">Off</span></div>');
    expect(card(ready({ setting: ON }))).toContain('>Weekly summary</h2><span class="badge accent">On, Mondays</span></div>');
    expect(card({ kind: 'error', message: 'The weekly summary’s setting couldn’t be loaded.', unreadable: false })).not.toContain('class="badge');
    // Its button, a secondary in a row of its own.
    expect(off).toContain('<div class="btn-row"><button type="button" class="btn secondary">Set up and preview</button></div>');
  });

  test('says whether it is on, and on which day and zone', () => {
    expect(statusLine(null)).toBe('Off');
    expect(statusLine({ ...ON, enabled: false })).toBe('Off');
    expect(statusLine(ON)).toBe('On, Mondays');
    expect(whenLine(ON, OCT)).toBe('Every Monday at about 9 a.m., America/New York time.');
    expect(whenLine(null)).toBeNull();
    // The hour the daily update falls at in the zone, on the day itself.
    expect(whenLine({ ...ON, time_zone: 'Europe/London' }, OCT)).toBe('Every Monday at about 2 p.m., Europe/London time.');
    expect(whenLine({ ...ON, time_zone: 'Asia/Tokyo' }, OCT)).toBe('Every Monday at about 10 p.m., Asia/Tokyo time.');
    expect(whenLine({ ...ON, time_zone: 'Australia/Sydney' }, OCT)).toBe('Every Monday just after midnight, Australia/Sydney time.');
    expect(whenLine({ ...ON, time_zone: 'Pacific/Auckland' }, OCT)).toBe('Every Monday at about 2 a.m., Pacific/Auckland time.');
    expect(whenLine({ ...ON, time_zone: 'Asia/Kolkata' }, OCT)).toBe('Every Monday at about 6:30 p.m., Asia/Kolkata time.');
    expect(card(ready())).toContain('Off');
    expect(card(ready())).toContain('Set up and preview');
    expect(card(ready())).not.toContain('Every Monday');
    const on = card(ready({ setting: ON }));
    expect(on).toContain('On, Mondays');
    expect(on).toContain('Every Monday at about');
    expect(on).toContain('Change or preview');
  });

  test('says what it holds, never amounts, and whom it goes to', () => {
    const html = card(ready());
    expect(html).toContain('It never includes balances, amounts or account numbers');
    expect(html).toContain('the email address you sign in with, once it is verified');
    expect(card(ready(), false)).toContain('the address this copy of Nya sends its notices to');
    // One sentence on screen; the other two behind How it works, unchanged.
    const why = html.indexOf('<details class="why"><summary>How it works</summary>');
    expect(why).toBeGreaterThan(-1);
    expect(text(html.slice(0, why))).toContain(
      'An email once a week, on the day you choose: how your spending compared with a usual week, budgets over or close, bills due, goals, bank connections that need you and months that may be missing transactions.'
    );
    expect(html.slice(0, why)).not.toContain('It never includes');
    expect(html.slice(0, why)).not.toContain('It goes to');
    expect(text(html.slice(why))).toContain(
      'It never includes balances, amounts or account numbers: open Nya for those. It goes to the email address you sign in with, once it is verified.'
    );
    const password = card(ready(), false);
    expect(text(password.slice(password.indexOf('<details class="why">')))).toContain('It goes to the address this copy of Nya sends its notices to.');
  });

  test('says why this copy of Nya can’t send one', () => {
    expect(card(ready({ canSend: false, whyNot: 'This copy of Nya has no APP_URL set.' }))).toContain('This copy of Nya has no APP_URL set.');
  });

  test('a setting that can’t be read is said, and nothing is offered over it', () => {
    const html = card({ kind: 'error', message: 'Your saved weekly summary settings could not be read, so they were left untouched.', unreadable: true });
    expect(html).toContain('could not be read');
    expect(html).toContain('no summary is sent while it can’t be read');
    expect(html).not.toContain('Set up and preview');
  });
});

// Why it can't be sent, at the same level in the card and the sheet: a demo
// account's refusal is information (the route sends DEMO_REFUSAL exactly when
// `demo`), any other reason a caution. Only the demo one is lowered.
describe('why it can’t be sent, by its level', () => {
  const REFUSAL = 'Demo accounts can’t get the weekly summary: everyone who tries the demo shares its data, and demo accounts are never emailed.';
  const DEMO_LINE = 'Demo accounts can’t get the weekly summary: everyone who tries the demo shares its data. You can still preview what this week’s summary would say below.';
  const MAIL = 'This copy of Nya isn’t set up to send email, so no summary is sent. You can still see what it would say.';
  const levels = (html: string) => notices(html).map(([level]) => level);

  test('information for a demo account, a caution for anything else', () => {
    expect(whyNotLevel(true)).toBe('info');
    expect(whyNotLevel(false)).toBe('caution');
  });

  test('in the card', () => {
    const demo = card(ready({ demo: true, canSend: false, whyNot: REFUSAL }));
    expect(notices(demo)).toEqual([['info', `Note: ${REFUSAL}`]]);
    const mail = card(ready({ canSend: false, whyNot: MAIL }));
    expect(notices(mail)).toEqual([['caution', `Caution: ${MAIL}`]]);
    // Nothing said while it can send.
    expect(notices(card(ready()))).toEqual([]);
  });

  test('in the sheet: a demo account’s reason is information, as its demo line is; any other reason a caution', () => {
    // A demo account with the summary on keeps its form: its demo line, then
    // under Send me one now the route's refusal, both information.
    const demoOn = sheet({ demo: true, canSend: false, whyNot: REFUSAL, saved: ON });
    expect(notices(demoOn)).toEqual([
      ['info', `Note: ${DEMO_LINE}`],
      ['info', `Note: ${REFUSAL}`],
    ]);
    // Preview only: the demo line alone.
    const preview = sheet({ demo: true, canSend: false, whyNot: REFUSAL, saved: null, draft: { enabled: false, weekday: 1, time_zone: 'UTC' } });
    expect(notices(preview)).toEqual([['info', `Note: ${DEMO_LINE}`]]);
    const mail = sheet({ canSend: false, whyNot: MAIL });
    expect(notices(mail)).toEqual([['caution', `Caution: ${MAIL}`]]);
    expect(levels(mail)).not.toContain('info');
  });
});

describe('the sheet', () => {
  test('opens with what is saved, or off on Mondays in this device’s zone', () => {
    expect(draftOf(ON, 'Europe/London')).toEqual({ enabled: true, weekday: 1, time_zone: 'America/New_York' });
    expect(draftOf(null, 'Europe/London')).toEqual({ enabled: false, weekday: 1, time_zone: 'Europe/London' });
    // A zone the browser doesn't list is kept, at the top.
    expect(zoneChoices('Mars/Olympus_Mons')[0]).toBe('Mars/Olympus_Mons');
  });

  test('shows the server’s preview whole, with what it leaves out said', () => {
    const html = sheet();
    expect(html).toContain('Your week in Nya: a quiet week');
    expect(html).toContain('<pre class="weekly-preview">Your week in Nya: Monday, October 5 to Sunday, October 11.\n\nNothing needs your attention this week.\n</pre>');
    // What it is, and isn't: the summary if it went now; the one that goes
    // is worked out then, and its link is its own.
    expect(html).toContain('What the summary would say if it went now');
    expect(html).toContain('so it can say more');
    expect(html).toContain('its link to turn the summary off is made for each email');
    expect(html).not.toContain('Exactly what the email says');
    // Exactly what is counted instead of named.
    expect(html).toContain(
      'A name of yours with a digit, a currency or percent sign, a number or a currency written as an English word, a number written as a Spanish, Portuguese, French, Italian or German word, or a letter outside the Latin alphabet in it is counted instead of named'
    );
    // When it comes, truthfully for the zone shown.
    expect(html).toContain('It comes with Nya’s daily update, which runs once a day for everyone, at 1 p.m. UTC');
    expect(html).toContain('In America/New York, that is Mondays at about 9 a.m.</p>');
    expect(html).toContain(`Up to ${SENDS_NOW_PER_DAY} a day.`);
    // Its explanations are helper text.
    expect(html).toContain('<p class="helper">Each summary covers the seven days before its day, on this time zone’s calendar.');
    expect(html).toContain('<p class="helper">What the summary would say if it went now');
    expect(sheet({ preview: { kind: 'loading' } })).toContain('<p class="helper">Working it out…</p>');
    expect(sheet({ preview: { kind: 'loading' } })).toContain('Working it out');
    expect(sheet({ preview: { kind: 'error', message: 'This week’s summary couldn’t be worked out.' } })).toContain('couldn’t be worked out');
  });

  test('saves only a change, and sends only where this copy of Nya can', () => {
    // In the sheet's footer, Cancel first (SheetFooter, drawn in place here).
    expect(sheet()).toMatch(/<div class="sheet-footer"><button type="button" class="btn secondary">Cancel<\/button><button type="button" class="btn" disabled="">Save<\/button><\/div>/);
    expect(sheet({ draft: { enabled: true, weekday: 3, time_zone: 'America/New_York' } })).toMatch(/<button type="button" class="btn">Save<\/button>/);
    // A failed save is said in the footer, beside Save, which it describes.
    const failed = sheet({ draft: { enabled: true, weekday: 3, time_zone: 'America/New_York' }, saveError: 'It wasn’t saved.' });
    const note = failed.match(/<div class="sheet-footer"><div class="sheet-footer-note" id="([^"]+)"><div class="notice critical" role="alert">/);
    expect(note).not.toBeNull();
    expect(failed).toContain(`aria-describedby="${note![1]}">Save</button>`);
    // Send me one now: an action row in the body, after the preview, its
    // limit under its name.
    const html = sheet();
    expect(html).toContain(
      `<ul class="card list-rows"><li><button type="button" class="list-row"><span class="list-row-text"><span class="list-row-title">Send me one now</span><span class="list-row-sub">Up to ${SENDS_NOW_PER_DAY} a day.</span></span></button></li></ul>`
    );
    expect(html.indexOf('Send me one now')).toBeGreaterThan(html.indexOf('<pre class="weekly-preview">'));
    expect(html.indexOf('Send me one now')).toBeGreaterThan(html.indexOf('<div class="sheet-footer">'));
    expect(sheet({ sending: true })).toContain('<button type="button" class="list-row" disabled=""><span class="list-row-text"><span class="list-row-title">Sending…</span>');
    // Where it can't send: the row waits, with no limit, and why is said
    // under it, a caution.
    const cannot = sheet({ canSend: false, whyNot: 'This copy of Nya isn’t set up to send email.' });
    expect(cannot).toContain(
      '<button type="button" class="list-row" disabled=""><span class="list-row-text"><span class="list-row-title">Send me one now</span></span></button></li></ul><div class="notice caution">'
    );
    expect(cannot).toContain('isn’t set up to send email');
    expect(cannot).not.toContain(`Up to ${SENDS_NOW_PER_DAY} a day.`);
    // Sent: a done notice under the row.
    const sent = sheet({ sendNote: { ok: true, text: 'Sent. It should arrive within a minute or two.' } });
    expect(sent).toContain('</ul><div class="notice done" role="status">');
    expect(notices(sent)).toEqual([['done', 'Done: Sent. It should arrive within a minute or two.']]);
    // Not sent: critical, as it was.
    const refused = sheet({ sendNote: { ok: false, text: 'You can send yourself 3 a day.' } });
    expect(refused).toContain('<div class="notice critical" role="alert">');
    expect(refused).toContain('<span class="visually-hidden">Critical: </span>You can send yourself 3 a day.</div></div>');
    // Nothing about sending in the footer.
    const foot = sent.slice(sent.indexOf('<div class="sheet-footer">'), sent.indexOf('</div>', sent.indexOf('<div class="sheet-footer">')) + 6);
    expect(foot).not.toMatch(/Send|Sent|Up to/);
    // Nothing in the sheet is a legacy note any more.
    expect(sent).not.toMatch(/panel-note|status-note|stale-note/);
  });

  test('says when it comes in every zone: the first hours of the day east of UTC, never the day after', () => {
    expect(comesText(1, 'Australia/Sydney', OCT)).toContain('In Australia/Sydney, that is Mondays just after midnight, as the day begins.');
    expect(comesText(1, 'Pacific/Kiritimati', OCT)).toContain('that is Mondays at about 3 a.m.');
    expect(comesText(3, 'Australia/Brisbane', OCT)).toContain('that is Wednesdays at about 11 p.m.');
    expect(comesText(1, 'America/Los_Angeles', OCT)).toContain('that is Mondays at about 6 a.m.');
    // In winter, New York's comes an hour earlier.
    expect(comesText(1, 'America/New_York', Date.parse('2027-01-13T12:00:00.000Z'))).toContain('that is Mondays at about 8 a.m.');
    expect(comesText(1, 'Mars/Olympus_Mons', OCT)).not.toContain('that is');
  });

  test('offers this device’s zone when another is chosen, and says a demo account can’t have one', () => {
    expect(sheet({ device: 'Europe/London' })).toContain('Use this device’s time zone (Europe/London)');
    expect(sheet({ device: 'America/Los_Angeles' })).toContain('Use this device’s time zone (America/Los Angeles)');
    expect(sheet()).not.toContain('Use this device’s time zone');
    // One that keeps the same clock is the same zone for a summary, whatever
    // the browser calls it: never offered over the one saved.
    expect(sheet({ draft: { enabled: true, weekday: 1, time_zone: 'Asia/Kolkata' }, device: 'Asia/Calcutta' })).not.toContain('Use this device’s time zone');
    expect(sheet({ draft: { enabled: true, weekday: 1, time_zone: 'Europe/Berlin' }, device: 'Europe/Paris' })).not.toContain('Use this device’s time zone');
    const demoCard = card(ready({ demo: true, canSend: false, whyNot: 'Demo accounts can’t get the weekly summary.' }));
    expect(demoCard).toContain('Preview this week’s summary');
    const demo = sheet({ demo: true, canSend: false, whyNot: 'Demo accounts can’t get the weekly summary.', draft: { enabled: false, weekday: 1, time_zone: 'UTC' }, saved: null });
    expect(demo).toContain('Demo accounts can’t get the weekly summary');
    expect(demo).toContain('You can still preview what this week’s summary would say below.');
    expect(demo).toContain('Your week in Nya: a quiet week');
    expect(demo).toContain('What the summary would say if it went now, with the summary on.');
    expect(demo).not.toContain('for the day and time zone above');
    expect(demo).toMatch(/<button type="button" class="btn secondary">Close<\/button>/);
    expect(demo).not.toContain('<input type="checkbox"');
    expect(demo).not.toContain('<select');
    expect(demo).not.toContain('Save</button>');
    expect(demo).not.toContain('Send me one now');
    expect(demo).not.toContain('Up to 3 a day.');
    // A demo account that somehow already had the summary enabled still keeps
    // its form controls so the person can turn it off and save.
    const demoEnabled = sheet({
      demo: true,
      canSend: false,
      whyNot: 'Demo accounts can’t get the weekly summary.',
      draft: { enabled: true, weekday: 1, time_zone: 'America/New_York' },
      saved: ON,
    });
    expect(demoEnabled).toContain('<input type="checkbox" checked=""');
    expect(demoEnabled).toMatch(/<button type="button" class="btn" disabled="">Save<\/button>/);
    expect(demoEnabled).toContain('for the day and time zone above');
  });
});

describe('the page its link opens', () => {
  test('asks before it turns anything off, and needs the link', () => {
    expect(renderToStaticMarkup(<UnsubscribeView token={undefined} phase={{ kind: 'idle' }} onTurnOff={noop} />)).toContain('Loading');
    const none = renderToStaticMarkup(<UnsubscribeView token={null} phase={{ kind: 'idle' }} onTurnOff={noop} />);
    expect(none).toContain('This page needs the link from a weekly summary email');
    expect(none).not.toContain('<button');
    const asks = renderToStaticMarkup(<UnsubscribeView token="abc" phase={{ kind: 'idle' }} onTurnOff={noop} />);
    expect(asks).toContain('Turn off the weekly summary that comes with this link?');
    expect(asks).toContain('<button>Turn off the weekly summary</button>');
    expect(renderToStaticMarkup(<UnsubscribeView token="abc" phase={{ kind: 'busy' }} onTurnOff={noop} />)).toContain('<button disabled="">Turning it off…</button>');
    const done = renderToStaticMarkup(<UnsubscribeView token="abc" phase={{ kind: 'done', message: 'Your weekly summary from Nya is off.' }} onTurnOff={noop} />);
    expect(done).toContain('<p role="status" class="status-note">Your weekly summary from Nya is off.</p>');
    expect(done).not.toContain('<button');
    // The live region is there before anything is said, so its words are announced.
    expect(asks).toContain('<p role="status"></p>');
    const failed = renderToStaticMarkup(<UnsubscribeView token="abc" phase={{ kind: 'error', message: 'This link doesn’t work.' }} onTurnOff={noop} />);
    // A failure is an alert of its own, outside the live region kept for what worked.
    expect(failed).toContain('<span class="visually-hidden">Critical: </span>This link doesn’t work.</div></div><p role="status"></p>');
    expect(failed).toContain('<div class="notice critical" role="alert">');
  });

  test('posts the link’s token as a mail app’s one-click unsubscribe does, and says what came of it', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answer = (res: Response) => (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return res;
    }) as unknown as typeof fetch;
    expect(await postUnsubscribe('a.b.c', answer(Response.json({ ok: true, message: 'Off.' })))).toEqual({ kind: 'done', message: 'Off.' });
    expect(calls[0].url).toBe('/api/weekly-summary/unsubscribe?t=a.b.c');
    expect(calls[0].init).toMatchObject({ method: 'POST', body: 'List-Unsubscribe=One-Click' });
    expect(await postUnsubscribe('x', answer(Response.json({ error: 'This link doesn’t work.' }, { status: 400 })))).toEqual({ kind: 'error', message: 'This link doesn’t work.' });
    const offline = (async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    expect(await postUnsubscribe('x', offline)).toMatchObject({ kind: 'error', message: expect.stringContaining('could not be reached') });
  });
});
