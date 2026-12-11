import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click } from './mini-dom';

// Settings > Account (components/AccountSettings.tsx), in password mode, the
// one mode that has it: Sign out and Sign out everywhere, which have no other
// home there. With Clerk there is no Account section (test/settings-view.test.tsx);
// the account menu holds it all (test/clerk-account-view.test.tsx).

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: AccountSettings } = await import('@/components/AccountSettings');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Settings > Account', () => {
  test('Sign out and Sign out everywhere, said apart, and nothing of Clerk’s', () => {
    const calls: string[] = [];
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    act(() => root.render(<AccountSettings onSignOut={() => calls.push('out')} onSignOutEverywhere={() => calls.push('everywhere')} />));
    const button = (label: string) => host.findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === label)[0];
    expect(host.findAll((e) => e.tagName === 'BUTTON').map((e) => [e.textContent.trim(), e.getAttribute('class')])).toEqual([
      ['Sign out', 'btn secondary'],
      ['Sign out everywhere', 'btn secondary'],
    ]);
    expect(host.textContent).toContain('Sign out everywhere also signs out every other device.');
    expect(host.textContent).not.toContain('Manage account');
    act(() => click(button('Sign out')));
    act(() => click(button('Sign out everywhere')));
    expect(calls).toEqual(['out', 'everywhere']);
    act(() => root.unmount());
  });
});
