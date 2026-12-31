// @vitest-environment jsdom
// What a session says on its own card beside its conversation (issue 2334): a
// returned review (P2-E13-05), a loop (#1668), a changed conversation (#539).
// Each was a row or a notice of the Events panel.
//
// What a real app cannot produce on demand is here: a delivery that refuses, a
// report that was cut, a reviewer that finished with nothing to say. The round
// trip itself is `e2e/dispatch.spec.ts`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import en from '../../../shared/i18n/locales/en.json';
import { CardNotices } from './CardNotices';
import type { EventDto, RailSession } from '../model/types';
import type { DispatchResultDto } from '../../../shared/dispatch-result';
import type { LoopingDto } from '../../../shared/repeated-failure';
import type { HistoryRepairNotice } from '../../../shared/history-repair';
import { ipcRefusal } from '../../../shared/ipc/refusal';
import { registerPromptPort } from '../lib/prompt-port';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { followHistoryRepairs, resetHistoryRepairsForTests } from '../lib/history-repairs';
import { followFolderSettings, resetFolderSettingsForTests } from '../lib/folder-settings';
import type { FolderSettingsNotice } from '../../../shared/folder-ai-settings';
import { sayOfWorker, sayOfWorkerMode } from '../lib/worker-notices';
import { sessionStore } from '../store/session-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;
/** where the card's header has the mark */
let mark: HTMLElement;

const inject = vi.fn();
const dismiss = vi.fn();
const interrupt = vi.fn();
const opened = vi.fn();
const showConversation = vi.fn();
const dismissHistoryRepair = vi.fn();
let repairs: HistoryRepairNotice[] = [];
const decide = vi.fn();
const reopen = vi.fn();
let folders: FolderSettingsNotice[] = [];
/** main's push of the whole list */
let pushFolders: (all: FolderSettingsNotice[]) => void = () => undefined;

const result = (over: Partial<DispatchResultDto> = {}): DispatchResultDto => ({
  reviewer: 'live-reviewer',
  reviewerName: 'Review of Alpha',
  templateName: 'Code Reviewer',
  outcome: 'reported',
  headline: 'This change does not work.',
  chars: 2867,
  truncated: false,
  ...over,
});
const review = (over: Partial<DispatchResultDto> = {}, id = 7): EventDto => ({
  id,
  sessionId: 'live-a',
  kind: 'dispatch-result',
  at: '2026-09-26T10:00:00.000Z',
  dispatch: result(over),
});
const loop = (over: Partial<LoopingDto> = {}): EventDto => ({
  id: 9,
  sessionId: 'live-a',
  kind: 'looping',
  at: '2026-12-14T10:00:00.000Z',
  looping: { count: 8, windowMinutes: 20, tool: 'Bash', line: 'FAIL src/a.test.ts > adds', seq: 42, ...over },
});

const card = (id: string, title: string, liveId: string): RailSession => ({ id, title, status: 'idle', liveId });
const author = card('card-a', 'Alpha', 'live-a');
const reviewer = card('card-reviewer', 'Review of Alpha', 'live-reviewer');

async function render(
  events: readonly EventDto[],
  opts: { sessions?: RailSession[]; visible?: boolean; cardId?: string; asking?: boolean } = {}
): Promise<void> {
  await act(async () => {
    sessionStore.setSessions(opts.sessions ?? [author]);
    sessionStore.setEvents([...events]);
    root!.render(
      <CardNotices
        cardId={opts.cardId ?? 'card-a'}
        title="Alpha"
        visible={opts.visible ?? true}
        asking={opts.asking ?? false}
        mark={mark}
        showConversation={showConversation}
        reopen={reopen}
      />
    );
  });
}

const q = (sel: string): HTMLElement | null => host.querySelector<HTMLElement>(sel);
async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error('nothing to click');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const f of [inject, dismiss, interrupt, opened, showConversation, dismissHistoryRepair, decide, reopen]) f.mockReset();
  inject.mockResolvedValue({ ok: true, submitted: false });
  interrupt.mockResolvedValue(true);
  repairs = [];
  folders = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    dispatch: { inject },
    events: { dismiss },
    sessions: {
      interrupt,
      dismissHistoryRepair,
      historyRepairs: () => Promise.resolve(repairs),
      onHistoryRepair: () => () => undefined,
      folderSettings: () => Promise.resolve(folders),
      onFolderSettings: (cb: typeof pushFolders) => {
        pushFolders = cb;
        return () => undefined;
      },
      decideFolderSettings: decide,
    },
  };
  sessionStore.mapLiveToCard('live-a', 'card-a');
  sessionStore.mapLiveToCard('live-b', 'card-b');
  setSessionOpener(opened);
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  mark = document.body.appendChild(document.createElement('span'));
  root = createRoot(host);
  await initI18nForTests();
});

afterEach(async () => {
  const r = root;
  root = null;
  await act(async () => {
    r?.unmount();
    sessionStore.setEvents([]);
    sessionStore.setSessions([]);
  });
  resetSessionOpenerForTest();
  resetHistoryRepairsForTests();
  resetFolderSettingsForTests();
});

describe('whose notices a card shows', () => {
  it('its own, and nothing for another card or for a plain status row', async () => {
    await render([review(), { ...loop(), sessionId: 'live-b' }, { id: 1, sessionId: 'live-a', kind: 'done', at: '' }]);
    expect([...host.querySelectorAll('[data-card-notice]')].map((n) => n.getAttribute('data-card-notice'))).toEqual([
      'review',
    ]);
  });

  it('stays when it is marked as seen: the findings may still be wanted', async () => {
    await render([{ ...review(), seen: true }]);
    expect(q('[data-inject-findings]')).not.toBeNull();
  });
});

describe('several of them on one card', () => {
  const box = (): HTMLElement => q('[data-testid="card-notices"]')!;
  const kinds = (): Array<string | null> =>
    [...host.querySelectorAll('[data-card-notice]')].map((n) => n.getAttribute('data-card-notice'));

  it('newest first, what the app did to the card last, and each says which of how many it is', async () => {
    repairs = [{ id: 'adopted:card-a:x', kind: 'adopted', cardId: 'card-a', cardTitle: 'Alpha', nativeSessionId: 'x' }];
    await act(async () => void followHistoryRepairs());
    // the loop has the higher id: it came after the review
    await render([review({}, 7), { ...loop(), id: 9 }]);
    expect(kinds()).toEqual(['looping', 'review', 'history']);
    expect([...host.querySelectorAll('[data-notice-place]')].map((n) => n.textContent?.trim())).toEqual([
      '1 of 3',
      '2 of 3',
      '3 of 3',
    ]);
  });

  it('one by itself has no number, and a card with none has no box', async () => {
    await render([review()]);
    expect(q('[data-notice-place]')).toBeNull();
    await render([]);
    expect(host.innerHTML).toBe('');
  });

  it('they scroll in a box the keyboard can get into, with a name', async () => {
    await render([review()]);
    expect(box().tabIndex).toBe(0);
    expect(box().getAttribute('role')).toBe('group');
    expect(box().getAttribute('aria-label')).toBe('What Alpha has to tell you');
  });

  it('a new one brings the box back to its top, but not under a user who is in it', async () => {
    await render([review({}, 7)]);
    box().scrollTop = 40;
    await render([review({}, 7), review({ reviewer: 'live-2' }, 8)]);
    expect(box().scrollTop).toBe(0);
    box().focus();
    box().scrollTop = 40;
    await render([review({}, 7), review({ reviewer: 'live-2' }, 8), review({ reviewer: 'live-3' }, 9)]);
    expect(box().scrollTop).toBe(40);
    // ...unless it says what became of the Inject they pressed
    await render([review({}, 7), review({ reviewer: 'live-2' }, 8), review({ reviewer: 'live-3', outcome: 'delivered' }, 10)]);
    expect(box().scrollTop).toBe(0);
  });
});

describe('on a card with no room for them', () => {
  // jsdom lays nothing out: the card is 250 high, and a line of notices takes 28
  let card = 250;
  let rest = 230;
  const shown = (): boolean => q('[data-testid="card-notices"]')!.style.display !== 'none';
  const rect = (bottom: number): DOMRect => ({ bottom }) as DOMRect;

  it('they step aside for the message box, and are back as soon as there is room, whatever took it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const composer = document.createElement('div');
      composer.dataset.composerFolded = 'true';
      const message = composer.appendChild(document.createElement('textarea'));
      message.getBoundingClientRect = () => rect(rest + (shown() ? 28 : 0));
      Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => card });
      host.getBoundingClientRect = () => rect(card);
      await render([review()], { asking: true });
      host.appendChild(composer);
      const look = (): Promise<void> => act(async () => void vi.advanceTimersByTime(1_000));
      await look();
      expect(shown()).toBe(false);
      // there is room again only because they are gone: no flicker
      await look();
      expect(shown()).toBe(false);
      card = 300;
      await look();
      expect(shown()).toBe(true);
      card = 250;
      await look();
      expect(shown()).toBe(false);
      // nothing about the card changed: a message that waited went in, say
      rest = 190;
      await look();
      expect(shown()).toBe(true);
      rest = 230;
      await look();
      expect(shown()).toBe(false);
      // answered: the approval's own room is free
      rest = 180;
      await render([review()], { asking: false });
      expect(shown()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a mark in the header says how many there are, and leads to them once there is room', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const composer = document.createElement('div');
      composer.dataset.composerFolded = 'true';
      const message = composer.appendChild(document.createElement('textarea'));
      let waiting = 100; // a message that waits is above the box
      message.getBoundingClientRect = () => rect(150 + waiting + (shown() ? 28 : 0));
      Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => 250 });
      host.getBoundingClientRect = () => rect(250);
      const button = (): HTMLElement | null => mark.querySelector('[data-hidden-notices]');
      const look = (): Promise<void> => act(async () => void vi.advanceTimersByTime(1_000));
      await render([review(), loop()]);
      host.appendChild(composer);
      await look();
      expect(shown()).toBe(false);
      expect(button()?.textContent).toContain('2');
      expect(button()?.getAttribute('aria-label')).toContain('2 notices on this card');
      // no room yet: they stay away, and the mark stays
      await click(button());
      expect(shown()).toBe(false);
      expect(button()).not.toBeNull();
      const list = q('[data-testid="card-notices"]');
      // with the keyboard on it, it goes over to them
      button()!.focus();
      waiting = 0;
      await look();
      expect(shown()).toBe(true);
      expect(button()).toBeNull();
      expect(document.activeElement).toBe(list);
      // and somebody at work elsewhere keeps their place
      waiting = 100;
      await look();
      expect(button()).not.toBeNull();
      message.focus();
      waiting = 0;
      await look();
      expect(shown()).toBe(true);
      expect(document.activeElement).toBe(message);
    } finally {
      vi.useRealTimers();
    }
  });

  it('with room, or without a notice, there is no mark', async () => {
    await render([review()]);
    expect(mark.childElementCount).toBe(0);
    await render([]);
    expect(mark.childElementCount).toBe(0);
  });
});

describe('a session it dispatched has finished', () => {
  it('names the role and the session that wore it', async () => {
    await render([review()]);
    expect(host.textContent).toContain('Code Reviewer');
    expect(host.textContent).toContain('Review of Alpha');
    expect(host.textContent).not.toContain(en.status.done);
  });

  it('shows the first line the reviewer wrote, and no invented count', async () => {
    await render([review()]);
    expect(q('[data-testid="review-headline"]')?.textContent).toBe('This change does not work.');
    expect(host.textContent).not.toMatch(/\d+\s+findings/i);
  });

  it('injects with the REVIEWER as the handle', async () => {
    await render([review()]);
    await click(q('[data-inject-findings]'));
    expect(inject).toHaveBeenCalledWith('live-reviewer');
  });

  // both sentences come off the row main files again, never off the click
  it('says the findings are waiting once they have been handed over', async () => {
    await render([review({ outcome: 'delivered', chars: 0, submitted: false })]);
    expect(host.textContent).toContain('findings waiting in this session');
    expect(q('[data-inject-findings]')).toBeNull();
    expect(q('[data-testid="review-headline"]')).not.toBeNull();
  });

  it('...and says so differently when they went straight in', async () => {
    await render([review({ outcome: 'delivered', chars: 0, submitted: true })]);
    expect(host.textContent).toContain('findings sent straight into this session');
    expect(host.textContent).not.toContain('waiting in this session');
  });

  it('prints the refusal and KEEPS the button', async () => {
    inject.mockResolvedValue({ ok: false, reasonKey: 'undelivered', detail: 'that card was closed' });
    await render([review()]);
    await click(q('[data-inject-findings]'));
    const refused = q('[data-testid="review-refused"]');
    expect(refused?.textContent).toBe(en.events.dispatch.refused.undelivered);
    expect(refused?.getAttribute('title')).toBe('that card was closed');
    await click(q('[data-inject-findings]'));
    expect(inject).toHaveBeenCalledTimes(2);
  });

  it('launders a brokered refusal rather than reading `ok` off it', async () => {
    inject.mockResolvedValue(ipcRefusal('dispatch:inject', 'capability-not-held'));
    await render([review()]);
    await click(q('[data-inject-findings]'));
    expect(q('[data-testid="review-refused"]')?.textContent).toBe(en.events.dispatch.noAnswer);
    expect(q('[data-inject-findings]')).not.toBeNull();
  });

  it('survives the channel itself throwing', async () => {
    inject.mockRejectedValue(new Error('no such channel'));
    await render([review()]);
    await click(q('[data-inject-findings]'));
    const refused = q('[data-testid="review-refused"]');
    expect(refused?.textContent).toBe(en.events.dispatch.refused.channel);
    expect(refused?.getAttribute('title')).toContain('no such channel');
  });

  it('offers no inject when the session finished with nothing to say, and still says it finished', async () => {
    await render([review({ outcome: 'silent', chars: 0, headline: undefined })], { sessions: [author, reviewer] });
    expect(q('[data-inject-findings]')).toBeNull();
    expect(host.textContent).toContain('Code Reviewer');
    expect(q('[data-open-reviewer]')).not.toBeNull();
  });

  it('offers the inject for a session that ENDED after writing something', async () => {
    await render([review({ outcome: 'ended' })]);
    expect(q('[data-inject-findings]')).not.toBeNull();
  });

  it('says when the report was shortened to fit', async () => {
    await render([review({ truncated: true })]);
    expect(host.textContent).toContain(en.events.dispatch.truncated);
  });

  it('"Open it" goes to the REVIEWER', async () => {
    await render([review()], { sessions: [author, reviewer] });
    await click(q('[data-open-reviewer]'));
    expect(opened).toHaveBeenCalledWith('card-reviewer', 'card-notice');
  });

  it('says the reviewer is gone instead of offering a button that cannot work', async () => {
    await render([review()]);
    expect(q('[data-open-reviewer]')).toBeNull();
    expect(host.textContent).toContain(en.events.dispatch.reviewerGone);
    expect(q('[data-inject-findings]')).not.toBeNull();
  });

  it('"Got it" puts THIS notice away, by its own id', async () => {
    await render([review(), review({ reviewer: 'live-other', reviewerName: 'Second' }, 8)]);
    // the newest is first
    await click(host.querySelectorAll('[data-notice-got-it="review"]')[0]);
    expect(dismiss.mock.calls).toEqual([[8]]);
  });
});

describe('a session going in circles', () => {
  it('says how many times in how long, and quotes the line', async () => {
    await render([loop()]);
    expect(host.textContent).toContain('Same failure 8 times in the last 20 minutes');
    expect(q('[data-testid="looping-line"]')?.textContent).toBe('FAIL src/a.test.ts > adds');
  });

  it('renders the quoted line as TEXT, never as markup', async () => {
    await render([loop({ line: '<img src=x onerror=alert(1)><b>bold</b>' })]);
    const quote = q('[data-testid="looping-line"]')!;
    expect(quote.querySelector('img, b')).toBeNull();
    expect(quote.textContent).toBe('<img src=x onerror=alert(1)><b>bold</b>');
  });

  it('offers Peek, Stop and Got it, named after the session', async () => {
    await render([loop()]);
    const buttons = [...q('[data-card-notice="looping"]')!.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Peek', 'Stop', 'Got it']);
    expect(buttons.slice(0, 2).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Peek at the last failure in Alpha',
      'Stop Alpha',
    ]);
  });

  it('Stop is the session’s ordinary interrupt', async () => {
    await render([loop()]);
    await click(q('[data-looping-stop]'));
    expect(interrupt).toHaveBeenCalledWith('live-a');
  });

  it('Peek puts the conversation in front and jumps to the last failure’s block', async () => {
    const jump = vi.fn(() => true);
    const off = registerPromptPort('live-a', {
      prompts: () => [],
      truncated: () => false,
      jump,
      jumpToAgent: () => false,
      recall: () => {},
    });
    try {
      await render([loop({ seq: 77 })]);
      await click(q('[data-looping-peek]'));
      expect(showConversation).toHaveBeenCalled();
      expect(jump).toHaveBeenCalledWith(77);
      expect(interrupt).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  it('Stop is greyed, with the reason, when the session’s AI cannot be stopped from here', async () => {
    (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.controls = () =>
      Promise.resolve({ ai: 'Codex', has: [] });
    await render([loop()]);
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    const stop = q('[data-looping-stop]') as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
    expect(stop.title).toContain('Codex');
  });

  it('"Got it" puts it away', async () => {
    await render([loop()]);
    await click(q('[data-notice-got-it="looping"]'));
    expect(dismiss.mock.calls).toEqual([[9]]);
  });
});

// Issue 2344
describe("a PM's session that its user moved, or picked a mode for", () => {
  const said = (): string | undefined => q('[data-card-notice="worker"]')?.textContent ?? undefined;
  const say = (fn: () => void): Promise<void> => act(async () => fn());

  it('says that the limit is gone, on its own card, until it is read', async () => {
    await render([loop()]);
    await say(() => sayOfWorker('card-b', { kind: 'limit-gone', ai: 'my-own' }));
    expect(said()).toBeUndefined();
    await say(() => sayOfWorker('card-a', { kind: 'limit-gone', ai: 'my-own' }));
    expect(said()).toContain('its limit no longer holds: Switchboard cannot limit what my-own does without asking');
    expect(said()).toMatch(/^1 of 2/);
    // a mode that is taken changes nothing about that
    await say(() => sayOfWorkerMode('card-a', null));
    expect(said()).toContain('no longer holds');
    await click(q('[data-notice-got-it="worker"]'));
    expect(said()).toBeUndefined();
    await say(() => sayOfWorker('card-b', null));
  });

  it('says for as long as it is so that only the user writes to it, and does not say twice that the limit is gone', async () => {
    const held = (heldOn?: string, heldPmGone?: true): Promise<void> =>
      say(() => sessionStore.setSessions([{ id: 'card-a', title: 'Alpha', folder: 'C:/a', ...(heldOn ? { heldOn } : {}), ...(heldPmGone ? { heldPmGone } : {}) }]));
    await render([loop()]);
    await say(() => sayOfWorker('card-a', { kind: 'limit-gone', ai: 'my-own' }));
    await held('My Own');
    const line = q('[data-card-notice="held"]');
    expect(line?.textContent).toContain('Only you can write to this session now');
    expect(line?.textContent).toContain('My Own');
    expect(line?.textContent).toMatch(/^1 of 2/);
    expect(line?.textContent).toContain('set the PM to full-auto. A PM on Claude takes a new mode only when it starts');
    expect(line?.querySelector('button')).toBeNull();
    expect(said()).toBeUndefined();
    // a PM in no project is removed when it is closed, so that is no way
    await say(() => {
      sessionStore.setProjects([]);
      sessionStore.setStarters(new Map([['card-a', 'pm']]));
    });
    expect(q('[data-card-notice="held"]')?.textContent).toContain('so quit Switchboard and open it again after that');
    expect(q('[data-card-notice="held"]')?.textContent).not.toContain('close it for now');
    await held('My Own', true);
    expect(q('[data-card-notice="held"]')?.textContent).toContain('the PM that started it is gone');
    expect(q('[data-card-notice="held"]')?.textContent).not.toContain('set the PM to full-auto');
    // what became of a mode that was picked is another matter
    await say(() => sayOfWorkerMode('card-a', 'ask'));
    expect(said()).toMatch(/^2 of 3/);
    await say(() => sayOfWorkerMode('card-a', null));
    await held();
    expect(q('[data-card-notice="held"]')).toBeNull();
  });

  it('says why the mode went back, and no more once another one was taken', async () => {
    await render([]);
    await say(() => sayOfWorkerMode('card-a', 'auto-edit'));
    expect(said()).toContain('The mode stays at');
    expect(said()).toContain('auto-edit');
    await say(() => sayOfWorkerMode('card-a', null));
    expect(q('[data-testid="card-notices"]')).toBeNull();
  });
});

describe('the app moved it to another conversation', () => {
  it('says which card and what happened, until it is read', async () => {
    repairs = [
      { id: 'adopted:card-a:x', kind: 'adopted', cardId: 'card-a', cardTitle: 'Alpha', nativeSessionId: 'x' },
      { id: 'adopted:card-b:y', kind: 'adopted', cardId: 'card-b', cardTitle: 'Beta', nativeSessionId: 'y' },
    ];
    await act(async () => void followHistoryRepairs());
    await render([]);
    const notice = q('[data-card-notice="history"]');
    expect(notice?.textContent).toContain('“Alpha” had lost track of its conversation');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(host.textContent).not.toContain('Beta');
    await click(q('[data-notice-got-it="history"]'));
    expect(dismissHistoryRepair).toHaveBeenCalledWith('adopted:card-a:x');
    expect(q('[data-card-notice="history"]')).toBeNull();
  });
});

describe('its folder brings settings of its own', () => {
  const notice = (over: Partial<FolderSettingsNotice> = {}): FolderSettingsNotice => ({
    id: 'n1',
    cardId: 'card-a',
    ai: 'Codex',
    folder: 'C:/work/app',
    key: 'k',
    digest: 'd',
    programs: [{ name: 'docs', command: 'node <b>server.js</b>', sets: ['cwd = "x"'] }],
    settings: ['model = "m"'],
    files: ['.codex/rules/default.rules'],
    ...over,
  });
  const show = async (...all: FolderSettingsNotice[]): Promise<void> => {
    folders = all;
    await act(async () => void followFolderSettings());
    await render([]);
  };
  const use = () => q('[data-folder-settings="use"]');
  const leave = () => q('[data-folder-settings="leave"]');

  it('says that they are not used, and shows what they would start as plain text', async () => {
    await show(notice(), notice({ id: 'n2', cardId: 'card-b', folder: 'C:/other' }));
    const text = q('[data-card-notice="folder-settings"]')?.textContent;
    expect(text).toContain('This folder brings its own Codex settings. They are not used.');
    expect(text).toContain('docs: node <b>server.js</b>cwd = "x"');
    expect(text).toContain('They also set:model = "m"');
    expect(text).toContain('not shown here:.codex/rules/default.rules');
    expect(text).not.toContain('This is not all of it.');
    expect(text).toContain('C:/work/app');
    expect(q('[data-card-notice] b')).toBeNull();
    expect(host.textContent).not.toContain('C:/other');
    expect(use()?.textContent).toBe('Use them and open the session again');
    expect(leave()?.textContent).toBe('Leave them out');
  });

  it("stands below what a PM's session says of itself, and is counted with it (issue 2344)", async () => {
    await show(notice());
    await act(async () => sayOfWorkerMode('card-a', 'ask'));
    const all = [...host.querySelectorAll('[data-card-notice]')];
    expect(all.map((n) => [n.getAttribute('data-card-notice'), n.textContent?.slice(0, 6)])).toEqual([
      ['worker', '1 of 2'],
      ['folder-settings', '2 of 2'],
    ]);
    await act(async () => sayOfWorkerMode('card-a', null));
    expect(q('[data-card-notice="folder-settings"]')?.textContent).not.toContain('of 2');
  });

  it('what does not fit is announced, and can be seen in full before the answer', async () => {
    const long = `${'x'.repeat(400)} --end`;
    await show(
      notice({
        programs: Array.from({ length: 7 }, (_, i) => ({ name: `p${i}`, command: i === 0 ? long : 'c', sets: [] })),
        settings: Array.from({ length: 9 }, (_, i) => `s${i} = 1`),
      })
    );
    const text = () => q('[data-card-notice="folder-settings"]')!.textContent;
    expect(text()).not.toContain('--end');
    expect(text()).not.toContain('p6');
    expect(text()).toContain('This is not all of it.');
    await click(q('[data-folder-settings="all"]'));
    for (const there of ['--end', 'p6: c', 's8 = 1']) expect(text()).toContain(there);
    expect(q('[data-folder-settings="all"]')).toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it('a server without a command, and settings with nothing to name, say that', async () => {
    await show(notice({ programs: [{ name: 'own', command: '', sets: ['args = ["x"]'] }] }));
    expect(host.textContent).toContain('own: (no command of its own: it changes what you have under this name yourself)args = ["x"]');
    await act(async () => pushFolders([notice({ id: 'n3', programs: [], settings: [], files: [] })]));
    expect(host.textContent).toContain('Nothing in them could be named here.');
  });

  it('"Leave them out" answers, and nothing is opened again', async () => {
    decide.mockResolvedValue(false);
    await show(notice());
    await click(leave());
    expect(decide.mock.calls).toEqual([['n1', false]]);
    expect(reopen).not.toHaveBeenCalled();
    await act(async () => pushFolders([]));
    expect(host.innerHTML).toBe('');
  });

  it('"Use them" hands the card the answer to give, and nothing is answered before the card says go', async () => {
    decide.mockResolvedValue(true);
    await show(notice());
    await click(use());
    expect(decide).not.toHaveBeenCalled();
    const go = reopen.mock.calls[0][0] as () => Promise<boolean>;
    await act(async () => expect(await go()).toBe(true));
    expect(decide.mock.calls).toEqual([['n1', true]]);
    expect(host.textContent).not.toContain('not kept');
  });

  it('an answer that was not kept says so, and gives the buttons back', async () => {
    decide.mockRejectedValue(new Error('no'));
    await show(notice());
    await click(use());
    await act(async () => expect(await (reopen.mock.calls[0][0] as () => Promise<boolean>)()).toBe(false));
    expect(host.textContent).toContain('That was not kept. Nothing has changed.');
    expect((use() as HTMLButtonElement).disabled).toBe(false);
  });

  it('with Claude it says what else is off, and what a yes covers', async () => {
    const claude = { kept: 'cli', off: 'servers' } as const;
    await show(notice({ ai: 'Claude Code', claude }));
    const text = () => host.textContent;
    expect(text()).toContain('This folder brings its own Claude Code settings. They are not used.');
    expect(text()).toContain('Your own tool servers that run on this computer are off in this session too.');
    expect(text()).toContain('the same answer as trusting the folder in Claude Code in a terminal');
    expect(text()).toContain('the whole project and its worktrees: settings in its other folders count then as well, and you are not asked again when any of them change');
    expect(text()).not.toContain('Your answer is kept for as long as these settings stay the same');
    expect(text()).toContain('Files and folders whose contents are not all shown here:');
    // a CLI that could not be asked: other things are off, and the app keeps the answer
    await act(async () => pushFolders([notice({ claude: { kept: 'app', off: 'project' } })]));
    expect(text()).toContain("CLAUDE.md, skills and agents are off in this session too");
    expect(text()).toContain('Your answer is kept for as long as these settings stay the same');
    await act(async () => pushFolders([notice({ claude, unreadable: 'many', programs: [], settings: [], files: [] })]));
    expect(text()).toContain('start Claude Code itself in this folder, in a terminal, and say there that you trust it. You are not asked again after that');
    expect(text()).not.toContain('update it first');
    expect(use()).toBeNull();
    await act(async () => pushFolders([notice({ claude: { kept: 'app', off: 'project' }, unreadable: 'unread', programs: [], settings: [], files: [] })]));
    expect(text()).toContain('update it first');
  });

  it.each([
    ['unread', 'They could not be read, so they are not used.'],
    ['large', 'They are too large to show here, so they are not used.'],
    ['many', 'There are too many of them to show here, so they are not used.'],
  ] as const)('settings that cannot be shown (%s) say why and what one can do, and are only put away', async (unreadable, why) => {
    await show(notice({ unreadable, programs: [], settings: [], files: [] }));
    expect(host.textContent).toContain(why);
    expect(host.textContent).toContain('To use them anyway, start Codex itself in this folder');
    expect(host.textContent).toContain('Look at the files first. After that you are not asked here again, also not when they change.');
    expect(use()).toBeNull();
    expect(leave()?.textContent).toBe('Got it');
  });
});
