// @vitest-environment jsdom
// The AI of a PM that has not started (issue 2345), on the page with its message box.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { resetAisStoreForTests } from '../lib/ais-store';
import { pmRefusalWords } from '../lib/pm-refusals';
import { sessionStore } from '../store/session-store';
import i18next from 'i18next';
import { PmNotStarted } from './PmNotStarted';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let host: HTMLDivElement;
let root: Root;
const switchAi = vi.fn<(card: string, ai: string, o: object) => Promise<unknown>>();

const item = (id: string, name: string, more: object = {}): object => ({ kind: 'provider', entry: { id, name }, providerId: id, registered: true, ...more });
const CLAUDE = item('claude-code', 'Claude Code', { pmLimits: true, remoteControl: true, weekLimit: true });
const CODEX = item('codex', 'Codex', { pmLimits: true, weekLimit: true });
const OUT = { detection: { installed: true, login: 'logged-out', probedAt: 0 } };
const on = (providerId: string): void => sessionStore.setSessions([{ id: 'pm', title: 'PM: shop', status: 'not-started', providerId }]);

async function show(items: object[] | null, ai = 'claude-code'): Promise<void> {
  resetAisStoreForTests({ items: items as never, defaultId: null });
  on(ai);
  await act(async () => root.render(<PmNotStarted cardId="pm" name="PM: shop" onStart={() => {}} onStartUnseen={() => {}} />));
}
const select = (): HTMLSelectElement | null => host.querySelector('[data-pm-first-ai]');
const notes = (): string[] => [...host.querySelectorAll('[data-pm-ai-note]')].map((n) => n.textContent);
const alert = (): string => host.querySelector('[role="alert"]')!.textContent;
const pick = (ai: string): Promise<void> =>
  act(async () => {
    const el = select()!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, ai);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  switchAi.mockReset();
  switchAi.mockResolvedValue({ ok: true, changed: true });
  (window as unknown as { switchboard: unknown }).switchboard = { pm: {}, sessions: { switchAi } };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetAisStoreForTests();
  sessionStore.setSessions([]);
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('the dropdown', () => {
  it('has every AI that is set up, with the one the PM is on chosen, Claude first', async () => {
    await show([CODEX, CLAUDE, { ...item('gemini', 'Gemini CLI'), registered: false }], 'codex');
    expect([...select()!.options].map((o) => o.text)).toEqual(['Claude Code', 'Codex']);
    expect(select()!.value).toBe('codex');
    expect(select()!.getAttribute('aria-label')).toBe('AI for PM: shop');
  });

  it('picking one moves the card, and starts nothing', async () => {
    await show([CLAUDE, CODEX]);
    expect(notes()).toEqual([]);
    await pick('codex');
    expect(switchAi).toHaveBeenCalledExactlyOnceWith('pm', 'codex', {});
    await act(async () => on('codex'));
    expect(select()!.value).toBe('codex');
    // what only Claude has is said there
    expect(notes()).toEqual([
      'A PM on Codex cannot be opened in the Claude app on your phone (Remote Control).',
      'The PM’s model and effort in Settings are for Claude. Codex starts on its own model, and you can change it under the message box.',
    ]);
  });

  it('one that cannot be a PM is there, greyed, with the reason in words', async () => {
    await show([CLAUDE, { ...CODEX, ...OUT }, item('old', 'Old AI', { noReopen: true })]);
    expect([...select()!.options].map((o) => o.disabled)).toEqual([false, true, true]);
    expect(notes()).toEqual(['Dimmed in the list: Sign in to Codex first.', 'Dimmed in the list: Old AI cannot pick up a conversation after a restart, so it cannot be a PM.']);
  });

  it('one added by hand can be picked, and what it means is said when it is', async () => {
    await show([CLAUDE, item('mine', 'My Own')], 'mine');
    expect(select()!.options[1].disabled).toBe(false);
    expect(notes()[0]).toBe('Switchboard cannot limit what My Own does without asking, in any mode. It may also ask you before it writes to its own board.');
    expect(notes()).toContain('My Own does not say how much of its week is used, so the work of a PM on it does not pause for that limit.');
  });

  it('the AI it is on is not greyed while it cannot be used: the reason stands there, and another can be picked', async () => {
    await show([CLAUDE, { ...CODEX, ...OUT }], 'codex');
    expect(select()!.options[1].disabled).toBe(false);
    expect(notes()[0]).toBe('Sign in to Codex first.');
    await show([CLAUDE], 'gone');
    expect(select()!.value).toBe('gone');
    expect(select()!.options[0].text).toBe('gone (not set up here)');
  });

  it('is not there with one AI alone, or while nothing is known', async () => {
    await show([CLAUDE]);
    expect(select()).toBeNull();
    await show(null);
    expect(select()).toBeNull();
    // the message box is, whatever becomes of this
    expect(host.querySelector('textarea')).not.toBeNull();
  });
});

describe('a pick that did not work', () => {
  it('goes back to the one it was on, and says why', async () => {
    await show([CLAUDE, CODEX]);
    switchAi.mockResolvedValueOnce({ ok: false, reason: 'not-for-pm', no: 'signed-out' });
    await pick('codex');
    expect(select()!.value).toBe('claude-code');
    expect(alert()).toBe('Sign in to Codex first.');
    switchAi.mockRejectedValueOnce(new Error('x'));
    await pick('codex');
    expect(alert()).toBe('Switchboard did not answer, so the PM is still on Claude Code. Try again.');
    await pick('codex');
    expect(alert()).toBe('');
  });
});

it('main’s refusal of a first message names the AI and the reason', () => {
  const t = (key: string, vars?: Record<string, unknown>): string => String(i18next.t(key, vars));
  expect(pmRefusalWords(t, { reason: 'other-ai', ai: { no: 'signed-out', name: 'Codex' } })).toBe('Sign in to Codex first.');
  expect(pmRefusalWords(t, { reason: 'other-ai' })).toBe('The AI of this session cannot be a PM.');
  expect(pmRefusalWords(t, { reason: 'at-work' })).toContain('This session is working');
});
