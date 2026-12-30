// @vitest-environment jsdom
// The app's own news, over the workspace (issue 2334). Each of these was a
// notice in the Events panel, which was closed most of the time.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import en from '../../../shared/i18n/locales/en.json';
import { ShellNotices, type ShellNoticesProps } from './ShellNotices';
import { CardNotices } from './CardNotices';
import type { HistoryRepairNotice } from '../../../shared/history-repair';
import type { SuppressedEvent } from '../../../shared/suppressed';
import { followHistoryRepairs, resetHistoryRepairsForTests } from '../lib/history-repairs';
import { QUIET_POLL_MS } from '../lib/missed-digest';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { sessionStore } from '../store/session-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

const opened = vi.fn();
const dismissHistoryRepair = vi.fn();
const clearSuppressed = vi.fn();
let repairs: HistoryRepairNotice[] = [];
let held: SuppressedEvent[] = [];
/** what main answers about quiet hours; a function, so that a test can make it fail */
let quietState: () => Promise<unknown> = () => Promise.resolve({ window: null, active: false, heldCount: 0 });
let pushHeld: (e: SuppressedEvent) => void = () => undefined;

const props = (over: Partial<ShellNoticesProps> = {}): ShellNoticesProps => ({
  updateNotice: null,
  onUpdateNow: vi.fn(),
  onUpdateRead: vi.fn(),
  reconnectOffer: false,
  onRestoreLayout: vi.fn(),
  onDismissOffer: vi.fn(),
  lostDispatches: [],
  onLostDispatchRead: vi.fn(),
  quiet: null,
  reportTakenBack: null,
  onReportTakenBackRead: vi.fn(),
  ...over,
});

async function render(over: Partial<ShellNoticesProps> = {}, beside?: React.ReactNode): Promise<ShellNoticesProps> {
  const p = props(over);
  await act(async () => {
    root!.render(
      <>
        <ShellNotices {...p} />
        {beside}
      </>
    );
  });
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
  return p;
}
const notice = (kind: string): HTMLElement | null => host.querySelector<HTMLElement>(`[data-shell-notice="${kind}"]`);
const button = (handle: string): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>(`[data-shell-notice-button="${handle}"]`);
async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error('nothing to click');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

const heldEvent = (id: string, title: string, over: Partial<SuppressedEvent> = {}): SuppressedEvent => ({
  id,
  at: Date.now(),
  kind: 'done',
  cardId: `card-${title}`,
  title,
  body: '',
  actions: [],
  ruleIds: [],
  reason: 'quiet-hours',
  ...over,
});

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const f of [opened, dismissHistoryRepair, clearSuppressed]) f.mockReset();
  clearSuppressed.mockResolvedValue({ remaining: [] });
  repairs = [];
  held = [];
  quietState = () => Promise.resolve({ window: null, active: false, heldCount: 0 });
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      dismissHistoryRepair,
      historyRepairs: () => Promise.resolve(repairs),
      onHistoryRepair: () => () => undefined,
    },
    notifications: {
      listSuppressed: () => Promise.resolve(held),
      onSuppressed: (cb: typeof pushHeld) => {
        pushHeld = cb;
        return () => undefined;
      },
      clearSuppressed,
      quietState: () => quietState(),
    },
  };
  setSessionOpener(opened);
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
});

afterEach(async () => {
  vi.useRealTimers();
  const r = root;
  root = null;
  await act(async () => {
    r?.unmount();
    sessionStore.setSessions([]);
  });
  resetSessionOpenerForTest();
  resetHistoryRepairsForTests();
});

describe('with nothing to say', () => {
  it('shows nothing, and its live regions are there and empty', async () => {
    await render();
    expect(host.querySelectorAll('[data-shell-notice]')).toHaveLength(0);
    const regions = [...host.querySelectorAll('[role="status"]')];
    expect(regions.length).toBeGreaterThan(0);
    expect(regions.map((r) => r.textContent).join('')).toBe('');
  });

  it('what comes later comes in a region that was already there', async () => {
    await render();
    const before = [...host.querySelectorAll('[role="status"]')];
    await render({ reconnectOffer: true });
    expect(before).toContain(notice('reconnect')?.parentElement);
  });
});

describe('an update', () => {
  it('that is installed says which version you are on', async () => {
    const p = await render({ updateNotice: { kind: 'installed', version: '9.9.9' } });
    expect(notice('update-installed')?.textContent).toContain("You're now on v9.9.9.");
    expect(button('update')).toBeNull();
    await click(button('update-read'));
    expect(p.onUpdateRead).toHaveBeenCalled();
  });

  it('that is still on offer opens the update window again', async () => {
    const p = await render({ updateNotice: { kind: 'available', version: '9.9.9' } });
    expect(notice('update-available')?.textContent).toContain('v9.9.9 is ready to install.');
    await click(button('update'));
    expect(p.onUpdateNow).toHaveBeenCalled();
    expect(button('update-read')?.textContent).toBe(en.events.notNow);
  });
});

describe('a monitor that is back', () => {
  it('offers to restore the pop-outs, and takes no for an answer', async () => {
    const p = await render({ reconnectOffer: true });
    expect(notice('reconnect')?.textContent).toContain(en.events.reconnectOffer);
    await click(button('restore'));
    expect(p.onRestoreLayout).toHaveBeenCalled();
    await click(button('restore-no'));
    expect(p.onDismissOffer).toHaveBeenCalled();
  });
});

describe('a problem report that was taken back (issue 2448)', () => {
  it('says that nothing was sent, or that it is not known', async () => {
    const p = await render({ reportTakenBack: 'not-sent' });
    expect(notice('report-taken-back')?.textContent).toContain('Nothing was sent.');
    await click(button('report-taken-back-read'));
    expect(p.onReportTakenBackRead).toHaveBeenCalled();
    await render({ reportTakenBack: 'maybe-sent' });
    expect(notice('report-taken-back')?.textContent).toContain('it may have reached GitHub already');
    expect(notice('report-taken-back')?.textContent).not.toContain('Nothing was sent');
  });
});

describe('a dispatch that was lost before it started', () => {
  it('names what is known of it, and each one is read by itself', async () => {
    const p = await render({
      lostDispatches: [
        { cardId: 'c1', aiName: 'Codex', fromName: 'Alpha' },
        { cardId: 'c2' },
      ],
    });
    const rows = [...host.querySelectorAll<HTMLElement>('[data-shell-notice="lost-dispatch"]')];
    expect(rows.map((r) => r.querySelector('span')?.textContent)).toEqual([
      'A dispatch to Codex from “Alpha” was lost before it started.',
      'A dispatch was lost before it started.',
    ]);
    await click(rows[1].querySelector('button'));
    expect(p.onLostDispatchRead).toHaveBeenCalledWith('c2');
    // "Got it" twice would be two buttons nobody can tell apart
    const names = rows.map((r) => r.querySelector('button')?.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(2);
  });
});

describe('a card that is in another conversation', () => {
  const repair = (cardId: string, title: string): HistoryRepairNotice => ({
    id: `adopted:${cardId}:n`,
    kind: 'adopted',
    cardId,
    cardTitle: title,
    nativeSessionId: 'n',
  });

  it('is said here while its card has not been on screen, with the way to it', async () => {
    repairs = [repair('card-a', 'Alpha')];
    sessionStore.setSessions([{ id: 'card-a', title: 'Alpha' }]);
    await act(async () => void followHistoryRepairs());
    await render();
    expect(notice('history')?.textContent).toContain('“Alpha” had lost track of its conversation');
    await click(button('history-open'));
    expect(opened).toHaveBeenCalledWith('card-a', 'notice');
  });

  it('is only on the card once that card has been on screen, and stays there', async () => {
    repairs = [repair('card-a', 'Alpha'), repair('card-b', 'Beta')];
    sessionStore.setSessions([{ id: 'card-a', title: 'Alpha' }, { id: 'card-b', title: 'Beta' }]);
    await act(async () => void followHistoryRepairs());
    const at = (visible: boolean): React.ReactNode => (
      <CardNotices cardId="card-a" title="Alpha" visible={visible} asking={false} mark={null} showConversation={() => undefined} reopen={() => undefined} />
    );
    // behind another tab: the banner says both
    await render({}, at(false));
    expect(host.querySelectorAll('[data-shell-notice="history"]')).toHaveLength(2);
    await render({}, at(true));
    expect([...host.querySelectorAll('[data-shell-notice="history"]')].map((n) => n.textContent).join()).not.toContain(
      '“Alpha”'
    );
    expect(host.querySelectorAll('[data-shell-notice="history"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-card-notice="history"]')).toHaveLength(1);
    // ...and it does not come back when the card goes behind again
    await render({}, at(false));
    expect(host.querySelectorAll('[data-shell-notice="history"]')).toHaveLength(1);
  });

  // jsdom lays nothing out: the message box is off the card while `room` is false
  it('is said here again when the card had no room for it before it was read, and not when it was', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    const after = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms));
    let room = true;
    const composer = document.createElement('div');
    composer.dataset.composerFolded = 'true';
    const message = composer.appendChild(document.createElement('textarea'));
    message.getBoundingClientRect = () => ({ bottom: room ? 0 : 99 }) as DOMRect;
    const card = (asking: boolean): React.ReactNode => (
      <div
        ref={(el) => {
          if (!el) return;
          Object.defineProperty(el, 'clientHeight', { configurable: true, value: 50 });
          el.appendChild(composer);
        }}
      >
        <CardNotices cardId="card-a" title="Alpha" visible asking={asking} mark={null} showConversation={() => undefined} reopen={() => undefined} />
      </div>
    );
    try {
      repairs = [repair('card-a', 'Alpha')];
      sessionStore.setSessions([{ id: 'card-a', title: 'Alpha' }]);
      await act(async () => void followHistoryRepairs());
      await render({}, card(false));
      expect(notice('history')).toBeNull();
      // a message that waits comes a moment later, and pushes it off
      room = false;
      await after(200);
      await after(200);
      // only for a moment, as while the card is put together: no banner for that
      expect(notice('history')).toBeNull();
      room = true;
      await after(200);
      room = false;
      await after(200);
      await after(1_000);
      expect(notice('history')?.textContent).toContain('“Alpha”');
      room = true;
      await after(200);
      expect(notice('history')).toBeNull();
      // it has been there long enough to be read: an approval now is no news
      await after(60_000);
      room = false;
      await render({}, card(true));
      await after(200);
      await after(1_000);
      expect(host.querySelector<HTMLElement>('[data-testid="card-notices"]')?.style.display).toBe('none');
      expect(notice('history')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is said here again when its card is closed without "Got it"', async () => {
    repairs = [repair('card-a', 'Alpha')];
    sessionStore.setSessions([{ id: 'card-a', title: 'Alpha' }]);
    await act(async () => void followHistoryRepairs());
    await render(
      {},
      <CardNotices cardId="card-a" title="Alpha" visible asking={false} mark={null} showConversation={() => undefined} reopen={() => undefined} />
    );
    expect(notice('history')).toBeNull();
    await act(async () => sessionStore.setSessions([]));
    await render();
    expect(notice('history')?.textContent).toContain('“Alpha”');
    expect(button('history-open')).toBeNull();
    await click(button('history-read'));
    expect(notice('history')).toBeNull();
  });

  it('is still said when its card is closed, without a way to go there', async () => {
    repairs = [repair('gone', 'Gone')];
    await act(async () => void followHistoryRepairs());
    await render();
    expect(notice('history')).not.toBeNull();
    expect(button('history-open')).toBeNull();
    await click(button('history-read'));
    expect(dismissHistoryRepair).toHaveBeenCalledWith('adopted:gone:n');
    expect(notice('history')).toBeNull();
  });
});

describe('what quiet hours held back', () => {
  it('is a list with a count, newest first, and Clear takes exactly what it counted', async () => {
    const now = Date.now();
    held = Array.from({ length: 8 }, (_, i) => heldEvent(`e${i}`, `S${i}`, { at: now + i }));
    await render();
    const box = notice('digest');
    expect(box?.dataset.digestTotal).toBe('8');
    expect(box?.textContent).toContain('8 notifications were held while it was quiet');
    expect([...box!.querySelectorAll('[data-digest-row]')]).toHaveLength(6);
    expect(box?.textContent).toContain('and 2 more');
    expect(box!.querySelector('[data-digest-row]')?.textContent).toContain('S7');
    await click(button('digest-clear'));
    expect([...(clearSuppressed.mock.calls[0][0] as string[])].sort()).toEqual(held.map((e) => e.id).sort());
    expect(notice('digest')).toBeNull();
  });

  it('waits for quiet hours to end, and then comes by itself', async () => {
    vi.useFakeTimers();
    held = [heldEvent('e1', 'Alpha')];
    let active = true;
    quietState = () => Promise.resolve({ window: null, active, heldCount: 1 });
    await render();
    expect(notice('digest')).toBeNull();
    // one more is held while it is still quiet: still nothing on screen
    await act(async () => pushHeld(heldEvent('e2', 'Beta')));
    expect(notice('digest')).toBeNull();
    active = false;
    await act(async () => vi.advanceTimersByTimeAsync(QUIET_POLL_MS));
    expect(notice('digest')?.dataset.digestTotal).toBe('2');
  });

  it('the first thing held the next night does not show it before main has answered', async () => {
    held = [heldEvent('e1', 'Alpha')];
    await render();
    await click(button('digest-clear'));
    // night again, and main takes its time to say so
    let answer: (v: unknown) => void = () => undefined;
    quietState = () => new Promise((r) => (answer = r));
    await act(async () => pushHeld(heldEvent('e2', 'Beta')));
    expect(notice('digest')).toBeNull();
    await act(async () => answer({ window: null, active: true, heldCount: 1 }));
    expect(notice('digest')).toBeNull();
  });

  it('is shown when nobody can say whether it is quiet', async () => {
    held = [heldEvent('e1', 'Alpha')];
    quietState = () => Promise.reject(new Error('no such channel'));
    await render();
    expect(notice('digest')).not.toBeNull();
  });

  it('comes back when the clear was refused', async () => {
    held = [heldEvent('e1', 'Alpha')];
    clearSuppressed.mockRejectedValue(new Error('no'));
    await render();
    await click(button('digest-clear'));
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(notice('digest')).not.toBeNull();
  });

  it('names the day of something held before today', async () => {
    const at = Date.now() - 3 * 24 * 3600_000;
    held = [heldEvent('e1', 'Alpha', { at })];
    await render();
    const day = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    expect(notice('digest')?.textContent).toContain(day);
  });
});
