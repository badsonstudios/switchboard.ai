// @vitest-environment jsdom
// The card of a finished worker session that sleeps (issue 2377): looking at it
// wakes nothing, its message does, and what is typed is never lost or sent twice.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardAsleep, WakeAnswer } from '../../../shared/worker-sleep';
import { initI18nForTests } from '../i18n/test-i18n';
import { clearDraft, loadDraft, saveDraft } from '../lib/composer-draft';
import { sessionStore } from '../store/session-store';
import { SleepingCard } from './SleepingCard';

let host: HTMLDivElement;
let root: Root;
const wake = vi.fn<(card: string, text?: string) => Promise<WakeAnswer>>();
const choose = vi.fn();
const close = vi.fn();
const flow = { choose, busy: false, view: null, chooseRef: { current: null } };

const show = (asleep: CardAsleep | undefined = { waiting: 0 }): Promise<void> =>
  act(async () =>
    root.render(
      <SleepingCard cardId="w" name="T-12" asleep={asleep} movedFolder={flow} waiting={null} otherAi={<button data-other-ai />} onClose={close} button={() => ({})} />
    )
  );
const box = (): HTMLTextAreaElement => host.querySelector('textarea')!;
const press = (what: string): Promise<void> => act(async () => host.querySelector<HTMLButtonElement>(`[data-sleeping-${what}]`)!.click());
const type = (v: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), v);
    box().dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  });
const enter = (over: KeyboardEventInit = {}): Promise<void> =>
  act(async () => void box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...over })));

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  wake.mockReset();
  wake.mockImplementation((_c, text) => Promise.resolve(text === undefined ? { ok: true } : { ok: true, kept: true }));
  choose.mockClear();
  close.mockClear();
  (window as unknown as { switchboard: unknown }).switchboard = { sessions: { wakeAsleep: wake } };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearDraft('w');
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('a sleeping session', () => {
  it('one whose AI cannot be used now is not woken here, says why, and offers another AI (issue 2344)', async () => {
    await show({ waiting: 1 });
    expect(host.querySelector('[data-other-ai]')).toBeNull();
    await type('go on');
    await show({ waiting: 1, hold: 'held' });
    expect(host.textContent).toContain('Or set the PM to full-auto. A PM on Claude takes a new mode only when it starts');
    expect(host.textContent).toContain('goes in when it can go on');
    expect(host.querySelector('[data-other-ai]')).not.toBeNull();
    await press('wake');
    await press('send');
    await enter();
    expect(wake).not.toHaveBeenCalled();
    expect(box().value).toBe('go on');
    // a PM in no project is removed when it is closed, so that is no way
    await act(async () => {
      sessionStore.setProjects([]);
      sessionStore.setStarters(new Map([['w', 'pm']]));
    });
    expect(host.textContent).toContain('so quit Switchboard and open it again after that');
    expect(host.textContent).not.toContain('close it for now');
    await act(async () => sessionStore.setStarters(new Map()));
    // with the PM gone there is one way left
    await act(async () => sessionStore.setSessions([{ id: 'w', title: 'T-12', status: 'asleep', heldPmGone: true }]));
    expect(host.textContent).toContain('the PM that started it is gone. To go on, move it to another AI');
    expect(host.textContent).not.toContain('set the PM to full-auto');
    await act(async () => sessionStore.setSessions([]));
  });

  it('says so, asks for nothing, and is not woken by being looked at', async () => {
    await show();
    expect(host.textContent).toContain('This session is sleeping');
    expect(host.textContent).not.toMatch(/ended by itself|crashed|failed/i);
    expect(host.querySelector('[role="alert"]')?.textContent ?? '').toBe('');
    expect(wake).not.toHaveBeenCalled();
  });

  it('Enter sends the message once and leaves the box empty for the woken session', async () => {
    await show();
    await type('one more thing');
    await enter({ shiftKey: true });
    expect(wake).not.toHaveBeenCalled();
    await enter();
    expect(wake.mock.calls).toEqual([['w', 'one more thing'], ['w', undefined]]);
    expect(loadDraft('w')).toBe('');
  });

  it('a message that was not taken stays in the box, and it says so', async () => {
    saveDraft('w', 'half written');
    wake.mockResolvedValue({ ok: false });
    await show();
    expect(box().value).toBe('half written');
    await press('send');
    expect(wake).toHaveBeenCalledTimes(1);
    expect(box().value).toBe('half written');
    expect(host.textContent).toContain('The message was not taken');
    wake.mockRejectedValue(new Error('gone'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await press('send');
    expect(loadDraft('w')).toBe('half written');
  });

  it('"Wake it" wakes it and leaves the draft alone', async () => {
    saveDraft('w', 'half written');
    await show();
    await press('wake');
    expect(wake.mock.calls).toEqual([['w', undefined]]);
    expect(loadDraft('w')).toBe('half written');
  });

  it('says who can wake it, and when what waits goes in (review round 1)', async () => {
    await show({ waiting: 1 });
    expect(host.textContent).toContain('It wakes when the session that started it sends it a message');
    expect(host.textContent).toContain('goes in when it wakes');
    for (const hold of ['over', 'gone'] as const) {
      await show({ waiting: 1, hold });
      expect(host.textContent).not.toContain('when the session that started it sends');
      expect(host.textContent).toContain('Only you can wake it now');
      expect(host.textContent).toContain('goes in only when you wake it');
    }
    await show({ waiting: 1, hold: 'paused' });
    expect(host.textContent).toContain('goes in when you resume the work');
    await show({ waiting: 1, hold: 'closed' });
    expect(host.textContent).toContain('when you open its PM again');
  });

  it('says why it could not be woken and what waits, and offers the folder only when that is the reason', async () => {
    await show({ waiting: 2, failed: { why: 'folder' } });
    expect(host.textContent).toContain('its folder is not there');
    expect(host.textContent).toContain('2 messages wait');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="card-choose-folder"]')!.click());
    expect(choose).toHaveBeenCalledTimes(1);
    await show({ waiting: 0, failed: { why: 'limit', until: Date.now() + 3_600_000 } });
    expect(host.textContent).toContain('tries again then');
    expect(host.querySelector('[data-testid="card-choose-folder"]')).toBeNull();
    await press('close');
    expect(close).toHaveBeenCalledTimes(1);
  });
});
