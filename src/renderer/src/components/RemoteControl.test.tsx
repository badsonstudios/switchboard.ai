// @vitest-environment jsdom
// Remote Control in the window (#1782): the badge, the card menu's rows, the
// failure notice, and what `/remote-control` does. Main is faked at the
// preload boundary, answering the way `StreamRemoteControl` does.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import type { RemoteControlChange, RemoteControlView } from '../../../shared/remote-control';
import {
  applyRemoteControl,
  remoteControlCommand,
  remoteControlErrorText,
  resetRemoteControlForTests,
  withRemoteControlCommand,
} from '../lib/remote-control';
import { RemoteControlBadge, RemoteControlMenuRows, RemoteControlNotice } from './RemoteControl';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const CARD = 'card-1';
const LIVE = 'live-1';
const LINK = 'https://claude.ai/code/session_x';

let host: HTMLDivElement;
let root: Root;
let push: ((c: RemoteControlChange) => void) | null;
let pulled: Record<string, RemoteControlView>;
const setRemoteControl = vi.fn();
const dismissRemoteControlError = vi.fn();
const t = (k: string, v?: Record<string, unknown>): string => (v ? `${k} ${JSON.stringify(v)}` : k);

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  resetRemoteControlForTests();
  push = null;
  pulled = {};
  setRemoteControl.mockReset();
  dismissRemoteControlError.mockReset();
  setRemoteControl.mockImplementation(async (_live: string, enabled: boolean, name: string) =>
    enabled ? { state: { status: 'on', name, link: LINK } } : { state: null }
  );
  dismissRemoteControlError.mockResolvedValue(true);
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      setRemoteControl,
      dismissRemoteControlError,
      remoteControlAll: async () => pulled,
      onRemoteControl: (cb: (c: RemoteControlChange) => void) => {
        push = cb;
        return () => {
          push = null;
        };
      },
    },
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

const q = <T extends Element = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);

async function render(el: React.JSX.Element): Promise<void> {
  await act(async () => {
    root.render(el);
  });
}

describe('the badge', () => {
  it('is absent while off, and appears from the push with the name in its tooltip', async () => {
    await render(<RemoteControlBadge cardId={CARD} />);
    expect(q('[data-testid="remote-control-badge"]')).toBeNull();
    await act(async () => push?.({ cardId: CARD, view: { state: { status: 'on', name: 'Fix the build' } } }));
    const badge = q('[data-testid="remote-control-badge"]')!;
    expect(badge.getAttribute('data-remote-state')).toBe('on');
    expect(badge.getAttribute('title')).toContain('Fix the build');
    expect(badge.getAttribute('title')).toContain('claude.ai/code');
    expect(badge.getAttribute('role')).toBe('img');
  });

  it('shows while connecting too: the session may be reachable before the answer', async () => {
    await render(<RemoteControlBadge cardId={CARD} />);
    await act(async () => push?.({ cardId: CARD, view: { state: { status: 'connecting', name: 'W' } } }));
    expect(q('[data-testid="remote-control-badge"]')!.getAttribute('data-remote-state')).toBe('connecting');
  });

  it('stays while the link is reconnecting, and says so', async () => {
    await render(<RemoteControlBadge cardId={CARD} />);
    await act(async () => push?.({ cardId: CARD, view: { state: { status: 'reconnecting', name: 'W' } } }));
    const badge = q('[data-testid="remote-control-badge"]')!;
    expect(badge.getAttribute('data-remote-state')).toBe('reconnecting');
    expect(badge.getAttribute('title')).toContain('trying again');
  });

  it('reads the pull for a window that loads late', async () => {
    pulled = { [CARD]: { state: { status: 'on', name: 'W' } } };
    await render(<RemoteControlBadge cardId={CARD} />);
    expect(q('[data-testid="remote-control-badge"]')).not.toBeNull();
  });

  it('is decoration inside a labelled control', async () => {
    await act(async () => applyRemoteControl(CARD, { state: { status: 'on', name: 'W' } }));
    await render(<RemoteControlBadge cardId={CARD} decorative />);
    expect(q('[data-testid="remote-control-badge"]')!.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('the card menu rows', () => {
  const onDone = vi.fn();
  const rows = (): React.JSX.Element => (
    <RemoteControlMenuRows liveId={LIVE} cardId={CARD} sessionName="Fix the build" onDone={onDone} itemStyle={() => ({})} />
  );

  it('turns it on under the session name, and then offers the link', async () => {
    await render(rows());
    const toggle = q<HTMLButtonElement>('[data-testid="card-remote-control"]')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(q('[data-testid="card-remote-control-copy"]')).toBeNull();
    await act(async () => toggle.click());
    expect(setRemoteControl).toHaveBeenCalledWith(LIVE, true, 'Fix the build');
    expect(onDone).toHaveBeenCalled();
    expect(q('[data-testid="card-remote-control"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-testid="card-remote-control-copy"]')).not.toBeNull();
  });

  it('turns it off when it is on', async () => {
    await act(async () => applyRemoteControl(CARD, { state: { status: 'on', name: 'W' } }));
    await render(rows());
    await act(async () => q<HTMLButtonElement>('[data-testid="card-remote-control"]')!.click());
    expect(setRemoteControl).toHaveBeenCalledWith(LIVE, false, 'Fix the build');
  });

  it('can still be turned off while reconnecting', async () => {
    await act(async () => applyRemoteControl(CARD, { state: { status: 'reconnecting', name: 'W' } }));
    await render(rows());
    const toggle = q<HTMLButtonElement>('[data-testid="card-remote-control"]')!;
    expect(toggle.disabled).toBe(false);
    await act(async () => toggle.click());
    expect(setRemoteControl).toHaveBeenCalledWith(LIVE, false, 'Fix the build');
  });

  it('is not clickable while connecting', async () => {
    await act(async () => applyRemoteControl(CARD, { state: { status: 'connecting', name: 'W' } }));
    await render(rows());
    expect(q<HTMLButtonElement>('[data-testid="card-remote-control"]')!.disabled).toBe(true);
  });
});

describe('the notice', () => {
  it("says the CLI's reason, and Dismiss puts it away", async () => {
    await render(<RemoteControlNotice liveId={LIVE} cardId={CARD} />);
    expect(q('[data-testid="remote-control-notice"]')).toBeNull();
    await act(async () =>
      push?.({ cardId: CARD, view: { state: null, error: { during: 'turn-on', reason: 'Not logged in' } } })
    );
    expect(q('[data-testid="remote-control-notice"]')!.textContent).toContain('Not logged in');
    await act(async () => q<HTMLButtonElement>('[data-testid="remote-control-notice-dismiss"]')!.click());
    expect(q('[data-testid="remote-control-notice"]')).toBeNull();
    expect(dismissRemoteControlError).toHaveBeenCalledWith(LIVE);
  });

  it('words each kind of failure', () => {
    const view = (during: 'turn-on' | 'turn-off' | 'dropped', reason = 'x'): RemoteControlView => ({
      state: null,
      error: { during, reason },
    });
    expect(remoteControlErrorText(t, view('turn-on'))).toMatch(/^remoteControl.failedOn/);
    expect(remoteControlErrorText(t, view('turn-off'))).toMatch(/^remoteControl.failedOff/);
    expect(remoteControlErrorText(t, view('dropped'))).toMatch(/^remoteControl.dropped/);
    expect(remoteControlErrorText(t, view('turn-on', ''))).toContain('noReason');
    expect(remoteControlErrorText(t, { state: null })).toBeNull();
  });
});

describe('/remote-control', () => {
  const OFF: RemoteControlView = { state: null };
  const ON: RemoteControlView = { state: { status: 'on', name: 'Fix the build' } };
  const settle = (): Promise<void> => act(async () => {});

  it('bare, off: on under the session name', async () => {
    remoteControlCommand(LIVE, CARD, OFF, undefined, 'Fix the build');
    await settle();
    expect(setRemoteControl.mock.calls).toEqual([[LIVE, true, 'Fix the build']]);
  });

  it('bare, on: off', async () => {
    remoteControlCommand(LIVE, CARD, ON, undefined, 'Fix the build');
    await settle();
    expect(setRemoteControl.mock.calls).toEqual([[LIVE, false, '']]);
  });

  it('named, off: on under that name', async () => {
    remoteControlCommand(LIVE, CARD, OFF, 'Phone work', 'Fix the build');
    await settle();
    expect(setRemoteControl.mock.calls).toEqual([[LIVE, true, 'Phone work']]);
  });

  it('named, on under another name: off, then on under the new one', async () => {
    remoteControlCommand(LIVE, CARD, ON, 'Phone work', 'Fix the build');
    await settle();
    expect(setRemoteControl.mock.calls).toEqual([
      [LIVE, false, ''],
      [LIVE, true, 'Phone work'],
    ]);
  });

  it('named, on under another name, and the turn-off FAILS: it stops there', async () => {
    setRemoteControl.mockImplementation(async (_live: string, enabled: boolean, name: string) =>
      enabled
        ? { state: { status: 'on', name } }
        : { state: { status: 'on', name: 'Fix the build' }, error: { during: 'turn-off', reason: 'no answer' } }
    );
    remoteControlCommand(LIVE, CARD, ON, 'Phone work', 'Fix the build');
    await settle();
    expect(setRemoteControl.mock.calls).toEqual([[LIVE, false, '']]);
  });

  it('while still connecting: nothing, like the menu row', async () => {
    const connecting: RemoteControlView = { state: { status: 'connecting', name: 'Fix the build' } };
    remoteControlCommand(LIVE, CARD, connecting, undefined, 'Fix the build');
    remoteControlCommand(LIVE, CARD, connecting, 'Phone work', 'Fix the build');
    await settle();
    expect(setRemoteControl).not.toHaveBeenCalled();
  });

  it('named, on under the same name: nothing to do', async () => {
    remoteControlCommand(LIVE, CARD, ON, 'Fix the build', 'Fix the build');
    await settle();
    expect(setRemoteControl).not.toHaveBeenCalled();
  });

  it('is in the / list only for an AI with the control, and never twice', () => {
    const cli = [{ name: 'clear', source: 'builtin' as const }];
    expect(withRemoteControlCommand(cli, false, 'd')).toEqual(cli);
    expect(withRemoteControlCommand(cli, true, 'd').map((c) => `${c.source}:${c.name}`)).toEqual([
      'builtin:clear',
      'app:remote-control',
    ]);
    const already = [{ name: 'remote-control', source: 'builtin' as const }];
    expect(withRemoteControlCommand(already, true, 'd')).toEqual(already);
  });
});
