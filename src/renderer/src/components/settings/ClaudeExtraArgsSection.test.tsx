// @vitest-environment jsdom
// Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651).
//
// Main owns the value and checks it again; what this pins is the form: it
// shows main's value, says why a line is refused as you type (with the same
// checker main uses), will not Save while one is, and settles on main's answer.
// The deny-list itself is `shared/claude-extra-args.test.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { ClaudeExtraArgsSection } from './ClaudeExtraArgsSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const box = (): HTMLTextAreaElement =>
  host.querySelector<HTMLTextAreaElement>('[data-settings-field="claudeExtraArgs"]')!;
const saveButton = (): HTMLButtonElement =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;
const refused = (): Array<{ line: string | null; reason: string | null }> =>
  [...host.querySelectorAll('[data-refused-line]')].map((li) => ({
    line: li.getAttribute('data-refused-line'),
    reason: li.getAttribute('data-refused-reason'),
  }));
const status = (): string => host.querySelector('[data-claude-extra-args-status]')?.textContent ?? '';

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
    root!.render(<ClaudeExtraArgsSection />);
  });
  await flush();
}

/** Type into the box the way React hears it. */
async function type(text: string): Promise<void> {
  const el = box();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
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

describe('extra command-line options for Claude', () => {
  it("shows main's saved options one per line, and Save waits for a change", async () => {
    stub({ getClaudeExtraArgs: () => Promise.resolve(['--model opus', '--brief']), setClaudeExtraArgs: vi.fn() });
    await render();
    expect(box().value).toBe('--model opus\n--brief');
    expect(box().disabled).toBe(false);
    expect(saveButton().disabled).toBe(true);
  });

  it('is disabled until main has answered', async () => {
    stub({ getClaudeExtraArgs: () => new Promise(() => undefined), setClaudeExtraArgs: vi.fn() });
    await render();
    expect(box().disabled).toBe(true);
  });

  it('says which line is refused and why as you type, and will not Save while one is', async () => {
    const set = vi.fn();
    stub({ getClaudeExtraArgs: () => Promise.resolve([]), setClaudeExtraArgs: set });
    await render();
    await type('--model opus\n--permission-mode bypassPermissions\npurge');
    expect(refused()).toEqual([
      { line: '--permission-mode bypassPermissions', reason: 'permissions' },
      { line: 'purge', reason: 'not-an-option' },
    ]);
    expect(host.textContent).toContain('the session');
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(saveButton().disabled).toBe(true);
    expect(set).not.toHaveBeenCalled();
  });

  it("saves the trimmed lines and settles on main's answer", async () => {
    const set = vi.fn(() => Promise.resolve({ ok: true, lines: ['--model opus', '--brief'] }));
    stub({ getClaudeExtraArgs: () => Promise.resolve([]), setClaudeExtraArgs: set });
    await render();
    await type('  --model opus\n\n--brief  ');
    expect(status()).toBe('Not saved yet.');
    await act(async () => saveButton().click());
    await flush();
    expect(set).toHaveBeenCalledWith(['--model opus', '--brief']);
    expect(box().value).toBe('--model opus\n--brief');
    expect(status()).toContain('Saved.');
    expect(saveButton().disabled).toBe(true);
  });

  it("shows main's refusal when main refuses what the form let through", async () => {
    const set = vi.fn(() =>
      Promise.resolve({ ok: false, problems: [{ line: '--brief', reason: 'setting' }] })
    );
    stub({ getClaudeExtraArgs: () => Promise.resolve([]), setClaudeExtraArgs: set });
    await render();
    await type('--brief');
    await act(async () => saveButton().click());
    await flush();
    expect(refused()).toEqual([{ line: '--brief', reason: 'setting' }]);
    expect(status()).toContain('Not saved');
  });
});
