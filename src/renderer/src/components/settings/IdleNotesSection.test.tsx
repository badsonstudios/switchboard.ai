// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Session notes ▸ Notes for idle sessions (#1618).
//
// Main owns the setting (it runs the sweep), so this pins the wiring: the
// controls show what main answered, are disabled until it has, write a change
// through, and settle on main's answer (which may be clamped).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { IdleNotesSection } from './IdleNotesSection';
import { ipcRefusal } from '../../../../shared/ipc/refusal';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="idleNotes"]')!;
const minutes = (): HTMLInputElement =>
  host.querySelector<HTMLInputElement>('[data-settings-field="idleNoteMinutes"]')!;

function stub(settings: Record<string, unknown> | undefined): void {
  (window as unknown as { switchboard: unknown }).switchboard = settings ? { settings } : undefined;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

async function render(): Promise<void> {
  await act(async () => {
    root!.render(<IdleNotesSection />);
  });
  await flush();
}

function type(value: string): void {
  // React tracks the value, so set it through the prototype's setter, as a user's typing does
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(minutes(), value);
  minutes().dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  stub(undefined);
});

describe('the idle note setting', () => {
  it("shows main's answer, with the sentence around the minutes box", async () => {
    stub({ getIdleNotes: () => Promise.resolve({ on: true, minutes: 45 }), setIdleNotes: vi.fn() });
    await render();
    expect(box().checked).toBe(true);
    expect(minutes().value).toBe('45');
    expect(minutes().disabled).toBe(false);
    expect(host.textContent).toContain('Write a note when a session has been idle for');
    expect(host.textContent).toContain('minutes');
  });

  it('is disabled until main has answered', async () => {
    stub({ getIdleNotes: () => new Promise(() => {}), setIdleNotes: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
    expect(minutes().disabled).toBe(true);
  });

  it('the off switch writes through, and greys out the minutes', async () => {
    const setIdleNotes = vi.fn((next: { on?: boolean }) => Promise.resolve({ on: next.on ?? true, minutes: 60 }));
    stub({ getIdleNotes: () => Promise.resolve({ on: true, minutes: 60 }), setIdleNotes });
    await render();
    await act(async () => box().click());
    await flush();
    expect(setIdleNotes).toHaveBeenCalledWith({ on: false });
    expect(box().checked).toBe(false);
    expect(minutes().disabled).toBe(true);
  });

  it('a typed number is saved on Enter and settles on what main kept', async () => {
    const setIdleNotes = vi.fn(() => Promise.resolve({ on: true, minutes: 5 }));
    stub({ getIdleNotes: () => Promise.resolve({ on: true, minutes: 60 }), setIdleNotes });
    await render();
    await act(async () => type('2'));
    await act(async () => {
      minutes().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await flush();
    expect(setIdleNotes).toHaveBeenCalledWith({ minutes: 2 });
    expect(minutes().value).toBe('5');
  });

  // #1897: a refusal RESOLVES an IpcRefusal rather than rejecting, and the
  // section used to read it as settings and show the defaults.
  const REFUSAL = ipcRefusal('settings:getIdleNotes', 'capability-not-held');

  for (const [what, getIdleNotes] of [
    ['refused', () => Promise.resolve(REFUSAL)],
    ['fails', () => Promise.reject(new Error('main is gone'))],
  ] as const) {
    it(`a read main ${what} says so, and leaves both controls disabled rather than showing defaults`, async () => {
      stub({ getIdleNotes, setIdleNotes: vi.fn() });
      await render();
      const problem = host.querySelector('[data-idle-notes-problem]');
      expect(problem?.getAttribute('role')).toBe('alert');
      expect(problem?.textContent).toBe(
        "Couldn't read this setting, so it can't be changed here. The log has the reason."
      );
      expect(box().disabled).toBe(true);
      expect(box().checked).toBe(false);
      expect(minutes().disabled).toBe(true);
      expect(minutes().value).toBe('');
    });
  }

  it('a good read shows no problem line', async () => {
    stub({ getIdleNotes: () => Promise.resolve({ on: true, minutes: 45 }), setIdleNotes: vi.fn() });
    await render();
    expect(host.querySelector('[data-idle-notes-problem]')).toBeNull();
  });

  it('a refused write puts back what was held, not the defaults', async () => {
    const setIdleNotes = vi.fn(() => Promise.resolve(REFUSAL));
    stub({ getIdleNotes: () => Promise.resolve({ on: true, minutes: 45 }), setIdleNotes });
    await render();
    await act(async () => type('90'));
    await act(async () => {
      minutes().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await flush();
    expect(setIdleNotes).toHaveBeenCalledWith({ minutes: 90 });
    expect(box().checked).toBe(true);
    expect(minutes().value).toBe('45');
  });

  it('an empty box goes back to what is held, and saves nothing', async () => {
    const setIdleNotes = vi.fn();
    stub({ getIdleNotes: () => Promise.resolve({ on: true, minutes: 60 }), setIdleNotes });
    await render();
    await act(async () => type(''));
    await act(async () => {
      minutes().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await flush();
    expect(setIdleNotes).not.toHaveBeenCalled();
    expect(minutes().value).toBe('60');
  });
});
