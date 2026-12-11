import { describe, expect, test, mock } from 'bun:test';
import { mockForFile } from './scoped-mock';
import type { TokenInfo } from '@/components/ApiTokens';
// Every name the app's components take from Clerk's client, for this file
// only (test/scoped-mock.ts).
await mockForFile('@clerk/nextjs', () => ({
  useClerk: () => ({ signOut: async () => {} }),
  useReverification: (fetcher: unknown) => fetcher,
}));
const { renderToStaticMarkup } = await import('react-dom/server');
const { ApiTokensView, RevokeSheet, mcpConfig, shortDay, ACCESS_CHOICES, CHANGES_NOTE } = await import('@/components/ApiTokens');
const { DEMO_REFUSAL, MAX_TOKENS, REQUESTS_PER_MINUTE } = await import('@/lib/api-limits');
const { writingIn } = await import('./writing-words');

type Props = Parameters<typeof ApiTokensView>[0];

const noop = () => {};
const TOKEN = `nya_0123456789abcdef_${'A'.repeat(43)}_8a1c2f4e-5b6d-4c7e-9f80-1a2b3c4d5e6f`;
const info = (over: Partial<TokenInfo> = {}): TokenInfo => ({
  id: '0123456789abcdef',
  label: 'Claude',
  hint: 'nya_0123',
  created_at: '2026-10-01T12:00:00.000Z',
  last_used_at: null,
  ...over,
});
const ready = (tokens: TokenInfo[], more: { unreadable?: string[]; unrecognised?: string[] } = {}): Props['list'] => ({
  kind: 'ready',
  tokens,
  unreadable: more.unreadable ?? [],
  unrecognised: more.unrecognised ?? [],
  limit: MAX_TOKENS,
});
const view = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <ApiTokensView
      list={ready([])}
      label=""
      setLabel={noop}
      password=""
      setPassword={noop}
      needsPassword={false}
      busy={false}
      error={null}
      made={null}
      setMade={noop}
      onCreate={noop}
      revoke={async () => null}
      origin="https://nya.example"
      {...over}
    />
  );
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const makeButton = (html: string) => /<button[^>]*>(Make a token|Making…)<\/button>/.exec(html)!;

describe('API tokens, on screen', () => {
  test('says what a token can do, that it must be kept secret, and the limits the server applies', () => {
    const t = text(view());
    expect(t).toContain('A token lets a program you choose read your data');
    expect(t).toContain('It can’t change anything');
    expect(t).toContain('keep it secret, and revoke any you no longer use');
    expect(t).toContain('Signing out everywhere doesn’t revoke tokens.');
    // With the shared password, the natural move after a leak is a new password: that doesn't end them either.
    expect(text(view({ needsPassword: true }))).toContain('Signing out everywhere, or changing the app password, doesn’t revoke tokens.');
    // Moving to sign-in accounts does: nobody vouches for a token the password made.
    expect(text(view({ needsPassword: true }))).toContain('Turning on sign-in accounts does: make new ones once you sign in.');
    expect(text(view())).not.toContain('Turning on sign-in accounts');
    expect(view()).toContain('href="/developers"');
    expect(t).toContain(`Up to ${MAX_TOKENS} tokens, and ${REQUESTS_PER_MINUTE} requests a minute each.`);
    expect(t).toContain('No tokens yet.');
    expect(t).not.toMatch(/[\u2013\u2014]/);
  });

  test('a card: its heading with how many tokens it holds, one line, and the rest behind Security and limits', () => {
    const html = view({ list: ready([info()], { unreadable: ['00000000000000aa'], unrecognised: ['00000000000000bb'] }) });
    expect(html).toMatch(/^<div class="card stack"><div class="card-header"><h2>API tokens<\/h2><span class="badge">3<\/span><\/div>/);
    // None held, no count.
    expect(view()).toContain('<h2>API tokens</h2></div>');
    expect(view({ list: { kind: 'loading' } })).not.toContain('class="badge"');
    // One line on screen; what to keep in mind, and the limits, behind "Why".
    expect(html).toContain('<p class="helper">A token lets a program you choose read your data: a script, a dashboard, or an AI assistant through Nya’s MCP server.</p>');
    const why = /<details class="why"><summary>Security and limits<\/summary>(.*?)<\/details>/.exec(html)?.[1] ?? '';
    expect(text(why)).toContain('keep it secret, and revoke any you no longer use');
    expect(text(why)).toContain(`Up to ${MAX_TOKENS} tokens, and ${REQUESTS_PER_MINUTE} requests a minute each.`);
    // What can't be read, or is another version's, is a caution.
    expect(html.match(/<div class="notice caution">/g)).toHaveLength(2);
    expect(html).not.toContain('stale-note');
    expect(html).not.toContain('panel-note');
  });

  test('loading, and a list that couldn’t be loaded: nothing can be made yet', () => {
    expect(text(view({ list: { kind: 'loading' } }))).toContain('Loading your tokens…');
    const failed = view({ list: { kind: 'error', message: 'Your API tokens couldn’t be loaded.' } });
    expect(failed).toContain('Your API tokens couldn’t be loaded.');
    expect(failed).not.toContain('Make a token');
  });

  test('each token: its name, the first characters, when it was made and last used, and a way to revoke it', () => {
    const html = view({
      list: ready([info(), info({ id: 'fedcba9876543210', label: 'My dashboard', hint: 'nya_fedc', last_used_at: '2026-10-08T09:30:00.000Z' })]),
    });
    const t = text(html);
    expect(t).toContain('Claude');
    expect(t).toContain('nya_0123…');
    expect(t).toContain(`made ${shortDay('2026-10-01T12:00:00.000Z')} · never used`);
    expect(t).toContain('My dashboard');
    expect(t).toContain(`last used ${shortDay('2026-10-08T09:30:00.000Z')}`);
    expect(html.match(/>Revoke<\/button>/g)).toHaveLength(2);
    // Never the token itself: the list has only what the server keeps to show.
    expect(html).not.toContain('AAAAAAAA');
  });

  test('making one needs a name, and with the shared password, the password', () => {
    expect(makeButton(view())[0]).toMatch(/disabled/);
    expect(makeButton(view({ label: '   ' }))[0]).toMatch(/disabled/);
    const clerk = view({ label: 'Claude' });
    expect(makeButton(clerk)[0]).not.toMatch(/disabled/);
    expect(clerk).not.toContain('type="password"');
    expect(text(clerk)).toContain('you’ll be asked to confirm it’s you first');

    const shared = view({ label: 'Claude', needsPassword: true });
    expect(shared).toContain('type="password"');
    expect(makeButton(shared)[0]).toMatch(/disabled/);
    expect(makeButton(view({ label: 'Claude', needsPassword: true, password: 'hunter2' }))[0]).not.toMatch(/disabled/);
  });

  test('while one is being made, nothing can be changed, and an error is shown as the server said it', () => {
    const busy = view({ label: 'Claude', busy: true });
    expect(makeButton(busy)[1]).toBe('Making…');
    expect(makeButton(busy)[0]).toMatch(/disabled/);
    expect(busy).toMatch(/<input[^>]*disabled/);
    expect(view({ error: 'You have the most API tokens you can.' })).toContain('You have the most API tokens you can.');
  });

  test('a demo account: why it can’t make one, said up front, in place of the form', () => {
    const html = view({ list: { ...(ready([]) as Extract<Props['list'], { kind: 'ready' }>), demo: true }, label: 'Claude' });
    expect(text(html)).toContain(DEMO_REFUSAL);
    expect(html).not.toContain('Make a token');
    expect(html).not.toContain('A name for it');
    expect(view()).not.toContain('Demo accounts can’t make API tokens');
  });

  test('at the limit, no form: revoke one first (records that can’t be read count, as the server counts them)', () => {
    const full = Array.from({ length: MAX_TOKENS }, (_, i) => info({ id: `0123456789abcd${String(i).padStart(2, '0')}` }));
    const html = view({ list: ready(full), label: 'Claude' });
    expect(text(html)).toContain(`You have the most tokens you can (${MAX_TOKENS}). Revoke one you no longer use to make another.`);
    expect(html).not.toContain('Make a token');
    const withDamaged = view({ list: ready(full.slice(1), { unreadable: ['00000000000000aa'] }), label: 'Claude' });
    expect(withDamaged).not.toContain('Make a token');
    expect(view({ list: ready(full.slice(1)), label: 'Claude' })).toContain('Make a token');
  });

  test('a record that can’t be read: it doesn’t work, and it can be deleted; one from another version is only named', () => {
    const html = view({ list: ready([], { unreadable: ['00000000000000aa'], unrecognised: ['00000000000000bb'] }) });
    const t = text(html);
    expect(t).toContain('A token’s record couldn’t be read, so that token doesn’t work.');
    expect(html).toContain('Delete it');
    expect(t).toContain('A token was saved by another version of Nya, which this one can’t read, so it doesn’t work here. Nothing was changed.');
    expect(t).not.toContain('No tokens yet.');
    expect(text(view({ list: ready([], { unrecognised: ['a', 'b'] }) }))).toContain('2 tokens were saved by another version of Nya');
  });

  test('a token just made: shown once, with copy buttons, a warning, and an MCP client configuration that holds it', () => {
    const made = { token: TOKEN, info: info() };
    const html = view({ made, label: 'Claude' });
    const t = text(html);
    expect(t).toContain('Made “Claude”. Copy it now: Nya keeps only a hash of it, so it can’t show it again.');
    expect(html).toContain(`value="${TOKEN}"`);
    expect(html).toMatch(/<input[^>]*readOnly|<input[^>]*readonly/);
    expect(html).toContain('>Copy</button>');
    expect(html).toContain('>Copy configuration</button>');
    expect(html).toContain('>Done</button>');
    expect(t).toContain('https://nya.example/api/v1/…');
    expect(t).toContain('"url": "https://nya.example/api/mcp"');
    expect(t).toContain(`"Authorization": "Bearer ${TOKEN}"`);
    // While it is on screen, no second one is started.
    expect(html).not.toContain('Make a token');
  });

  test('the MCP configuration is the address and the token as a bearer header', () => {
    expect(JSON.parse(mcpConfig('https://nya.example', TOKEN))).toEqual({
      mcpServers: { nya: { url: 'https://nya.example/api/mcp', headers: { Authorization: `Bearer ${TOKEN}` } } },
    });
  });
});

describe('revoking, asked first', () => {
  const sheet = (over: Partial<Parameters<typeof RevokeSheet>[0]> = {}) =>
    renderToStaticMarkup(<RevokeSheet revoking={{ id: '0123456789abcdef', label: 'Claude', unreadable: false }} busy={false} error={null} onCancel={noop} onConfirm={noop} {...over} />);
  /** The sheet's footer (the end of its markup): each button's words, class,
   *  whether it waits and what describes it, in order, and its note's id. */
  const footer = (html: string) => {
    const at = html.indexOf('<div class="sheet-footer">');
    const foot = at < 0 ? '' : html.slice(at);
    return {
      buttons: [...foot.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attrs, words]) => [words, /class="([^"]*)"/.exec(attrs)?.[1], attrs.includes('disabled'), /aria-describedby="([^"]*)"/.exec(attrs)?.[1] ?? null]),
      note: /<div class="sheet-footer-note" id="([^"]+)">/.exec(foot)?.[1] ?? null,
      text: text(foot),
    };
  };

  test('nothing until a token is chosen', () => {
    expect(sheet({ revoking: null })).toBe('');
  });

  test('says what it does and that it can’t be undone', () => {
    const t = text(sheet());
    expect(t).toContain('Revoke Claude?');
    expect(t).toContain('Anything using it loses access on its next request. This can’t be undone');
    // Cancel first, then Revoke, in the footer.
    expect(footer(sheet()).buttons).toEqual([
      ['Cancel', 'btn secondary', false, null],
      ['Revoke', 'btn danger', false, null],
    ]);
  });

  test('a record that can’t be read is deleted, not revoked', () => {
    const t = text(sheet({ revoking: { id: '00000000000000aa', label: 'the token that can’t be read', unreadable: true } }));
    expect(t).toContain('Delete the token?');
    expect(t).toContain('Its record can’t be read, so it doesn’t work now.');
    expect(footer(sheet({ revoking: { id: '00000000000000aa', label: 'the token that can’t be read', unreadable: true } })).buttons.map((b) => b[0])).toEqual(['Cancel', 'Delete']);
  });

  test('while it works, both buttons wait; a failure is shown', () => {
    const busy = sheet({ busy: true });
    expect(footer(busy).buttons.map((b) => [b[0], b[2]])).toEqual([
      ['Cancel', true],
      ['Revoking…', true],
    ]);
    // Why it failed sits beside the buttons, and Revoke is described by it.
    const failed = footer(sheet({ error: 'It wasn’t revoked. Try again.' }));
    expect(failed.text).toContain('It wasn’t revoked. Try again.');
    expect(failed.note).not.toBeNull();
    expect(failed.buttons.map((b) => [b[0], b[3]])).toEqual([
      ['Cancel', null],
      ['Revoke', failed.note],
    ]);
  });
});

describe('what a token can do, while this copy lets tokens write', () => {
  const writing = (tokens: TokenInfo[] = []): Props['list'] => ({ ...(ready(tokens) as Extract<Props['list'], { kind: 'ready' }>), writes: true });

  test('off, the card reads as it always did: no choice, and no access named', () => {
    const t = text(view({ list: ready([info({ access: 'write' })]), label: 'Claude' }));
    expect(t).toContain('It can’t change anything');
    expect(t).not.toContain('What it can do');
    expect(t).not.toContain('Reads and makes changes');
    expect(view()).not.toContain('type="radio"');
    // Nothing of writing at all, a token made to write listed or not.
    expect(writingIn(t)).toEqual([]);
    expect(writingIn(text(view({ list: ready([info()]) })))).toEqual([]);
  });

  test('on, the choice is a fieldset of three, read chosen, each explained, and the warning under either of the others', () => {
    const html = view({ list: writing(), label: 'Claude' });
    const t = text(html);
    expect(html).toContain('<fieldset');
    expect(t).toContain('What it can do');
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    for (const c of ACCESS_CHOICES) {
      expect(t).toContain(c.name);
      expect(t).toContain(c.note);
      // Each choice beyond reading is described by the warning about changes too.
      expect(html).toContain(c.value === 'read' ? 'aria-describedby="api-access-read"' : `aria-describedby="api-access-${c.value} api-access-warning"`);
      expect(html).toContain(`id="api-access-${c.value}"`);
    }
    expect(html).toMatch(/value="read" checked=""|checked="" value="read"|value="read"[^>]*checked/);
    expect(t).not.toContain(CHANGES_NOTE);
    expect(t).toContain('changes nothing unless you choose, when you make it, that it may update balances or make changes');
    // Said as soon as it appears.
    expect(html).toMatch(/<div aria-live="polite"><\/div>/);
    for (const access of ['balances', 'write'] as const) {
      expect(view({ list: writing(), label: 'Claude', access })).toContain('<div aria-live="polite"><p class="helper" id="api-access-warning">');
      const chosen = text(view({ list: writing(), label: 'Claude', access }));
      expect(chosen).toContain(CHANGES_NOTE);
      expect(chosen).toContain('a token never gains kinds of changes added to Nya after it was made');
    }
    expect(CHANGES_NOTE).not.toMatch(/[\u2013\u2014]/);
  });

  test('on, each token says what it can do, and one just made says so', () => {
    const t = text(view({ list: writing([info(), info({ id: 'fedcba9876543210', label: 'Importer', access: 'write' }), info({ id: '00000000000000cc', label: 'Home Assistant', access: 'balances' })]) }));
    expect(t).toContain('nya_0123… · Reads · made');
    expect(t).toContain('Reads and makes changes · made');
    expect(t).toContain('Updates balances · made');
    const made = text(view({ list: writing(), made: { token: TOKEN, info: info({ access: 'write' }) } }));
    expect(made).toContain('Made “Claude”, which reads and makes changes. Copy it now');
  });
});
