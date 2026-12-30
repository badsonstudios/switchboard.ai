// @vitest-environment jsdom
// The card of a PM that has not started (issue 2254): its first message starts
// it, and what is typed is never lost.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { clearDraft, loadDraft, saveDraft } from '../lib/composer-draft';
import { firstStartOver, takeBackFirst } from '../lib/pm-first';
import { sessionStore } from '../store/session-store';
import { OwedToClosedPm, PmNotStarted, UnsentToClosedPm } from './PmNotStarted';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let host: HTMLDivElement;
let root: Root;
const first = vi.fn<(card: string, text: string) => Promise<unknown>>();
const started = vi.fn<(startId: string) => void>();

const unseen = vi.fn<(startId: string) => void>();

const show = (): Promise<void> =>
  act(async () => root.render(<PmNotStarted cardId="pm" name="PM: shop" onStart={started} onStartUnseen={unseen} />));
const box = (): HTMLTextAreaElement => host.querySelector('textarea')!;
const button = (): HTMLButtonElement => host.querySelector('[data-pm-first-send]')!;
const type = (v: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), v);
    box().dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  });
const enter = (over: KeyboardEventInit = {}): Promise<void> =>
  act(async () => void box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...over })));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  first.mockReset();
  first.mockResolvedValue({ ok: true, startId: 's1' });
  started.mockClear();
  unseen.mockClear();
  (window as unknown as { switchboard: unknown }).switchboard = { pm: { firstMessage: first } };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  firstStartOver('pm', true);
  clearDraft('pm');
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('a closed PM with an unsent message', () => {
  it('says so, also when the projects come after the card, as at a relaunch (issue 2259)', async () => {
    saveDraft('pm', 'a briefing');
    sessionStore.setProjects([]);
    await act(async () => root.render(<UnsentToClosedPm cardId="pm" />));
    expect(host.textContent).toBe('');
    const project = { id: 'p', name: 'shop', color: 'red', commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], pm: 'pm', worktrees: null };
    await act(async () => sessionStore.setProjects([project] as never));
    expect(host.textContent).toContain('There is an unsent message');
    await act(async () => sessionStore.setProjects([]));
  });
});

describe('a closed PM with something waiting for it (issue 2432)', () => {
  it('says how much, and that the PM gets it by itself; goes when it has it', async () => {
    const card = (owed?: number) => sessionStore.setSessions([{ id: 'pm', title: 'PM', status: 'suspended', ...(owed ? { owed } : {}) }]);
    card();
    await act(async () => root.render(<OwedToClosedPm cardId="pm" />));
    expect(host.textContent).toBe('');
    await act(async () => card(1));
    expect(host.textContent).toBe('1 message waits for this PM. The PM gets it by itself when you open it again.');
    await act(async () => card());
    expect(host.textContent).toBe('');
    sessionStore.setSessions([]);
  });
});

describe('a PM that has not started', () => {
  it('says so, asks nothing of main by itself, and cannot send nothing', async () => {
    await show();
    expect(host.textContent).toContain('This PM has not started');
    expect(host.textContent).toContain('uses none of your plan');
    expect(button().disabled).toBe(true);
    await type('   ');
    await enter();
    expect(first).not.toHaveBeenCalled();
  });

  it('Enter sends the words as they are, and the card starts with what main answers; Shift+Enter does not', async () => {
    await show();
    await type('the next 10 tickets');
    await enter({ shiftKey: true });
    expect(first).not.toHaveBeenCalled();
    await enter();
    expect(first.mock.calls).toEqual([['pm', 'the next 10 tickets']]);
    expect(started.mock.calls).toEqual([['s1']]);
    // the composer that comes up now must not offer them again
    expect(loadDraft('pm')).toBe('');
  });

  it('main would not take it: the reason is said, and the words are still in the box', async () => {
    first.mockResolvedValueOnce({ ok: false, reason: 'bad-request', message: 'The message is too long.' });
    await show();
    await type('do it');
    await act(async () => button().click());
    expect(host.querySelector('[role="alert"]')!.textContent).toBe('The message is too long.');
    expect([box().value, loadDraft('pm'), started.mock.calls.length]).toEqual(['do it', 'do it', 0]);
    first.mockRejectedValueOnce(new Error('gone'));
    await enter();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('did not answer');
    expect(button().disabled).toBe(false);
  });

  it('taken off the screen before main has answered: the PM starts all the same, once', async () => {
    let answer: (v: unknown) => void = () => {};
    const send = async (): Promise<void> => {
      first.mockReturnValueOnce(new Promise((r) => (answer = r)));
      await show();
      await type('do it');
      await enter();
      await act(async () => root.render(null));
    };
    await send();
    await act(async () => answer({ ok: true, startId: 's7' }));
    expect([started.mock.calls, unseen.mock.calls]).toEqual([[], [['s7']]]);
    // that start did not come up: the words are in the box again
    firstStartOver('pm', false);
    expect(loadDraft('pm')).toBe('do it');
    // back on the screen by then: the card that is there now starts it
    clearDraft('pm');
    await send();
    await show();
    await act(async () => answer({ ok: true, startId: 's8' }));
    expect([started.mock.calls, unseen.mock.calls]).toEqual([[['s8']], [['s7']]]);
    // refused with nobody looking: the words are kept as a draft
    await act(async () => root.render(null));
    clearDraft('pm');
    firstStartOver('pm', true);
    await send();
    await act(async () => answer({ ok: false, reason: 'starting', message: 'x' }));
    expect(loadDraft('pm')).toBe('do it');
    expect(unseen).toHaveBeenCalledTimes(1);
  });

  it('a second one while the first is on its way: said in words, and kept', async () => {
    first.mockResolvedValueOnce({ ok: false, reason: 'starting', message: 'not for the user' });
    await show();
    await type('and this');
    await enter();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('is starting with the message you sent before');
    expect(box().value).toBe('and this');
  });

  it('what was typed is a draft: it is there the next time the card is shown', async () => {
    saveDraft('pm', 'half a thought');
    await show();
    expect(box().value).toBe('half a thought');
  });

  it('a start that failed puts the words back, and so does a PM that would not take them; one that started keeps them', async () => {
    const send = async (words: string): Promise<void> => {
      await show();
      await type(words);
      await enter();
      await act(async () => root.unmount());
      root = createRoot(host);
    };
    await send('one');
    firstStartOver('pm', false);
    expect(loadDraft('pm')).toBe('one');
    await send('two');
    firstStartOver('pm', true);
    expect(loadDraft('pm')).toBe('');
    saveDraft('pm', 'typed since');
    expect(takeBackFirst({ cardId: 'pm', notSent: 'two' })).toBe(true);
    expect(loadDraft('pm')).toBe('two\n\ntyped since');
    // an ordinary change says nothing of the kind
    expect(takeBackFirst({ cardId: 'pm' })).toBe(false);
  });
});
