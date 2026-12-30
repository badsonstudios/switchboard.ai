// @vitest-environment jsdom
// Hand to the PM… (issue 2259): who is offered it, and what it does to the box.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { JOB_TEXT_MAX, type HandOver } from '../../../shared/pm';
import { sessionStore } from '../store/session-store';
import { MAX_DRAFT_CHARS, clearDraft, loadDraft, loadDraftPastes, saveDraft } from './composer-draft';
import { registerDraftBox } from './draft-port';
import { handToPm, handToPmMenuItems, isPmCard, keepPmClosed, openPmOnly, pmHasStarted, pmsToHandTo, setPmKeeper } from './hand-to-pm';
import { answerWhichPm, askWhichPm, getPmQuestion } from './pm-picker';
import { resetPmRecordsForTest, setPmRecord } from './pm-records';
import { resetSessionOpenerForTest, setSessionOpener } from './session-link';
import { sessionTabMenuItems } from './session-menu';
import { loadUiState } from './ui-state';
import { resetStartedForTest, setStartedBy } from './started-sessions';

const alerts = vi.hoisted(() => [] as unknown[][]);
vi.mock('./native-dialog', () => ({ nativeAlert: (...a: unknown[]) => void alerts.push(a) }));

const t = (key: string, vars?: Record<string, unknown>): string => String(i18next.t(key, vars));
const BRIEFING = 'This is new work from me.';
const handOver = vi.fn<(id: string) => Promise<HandOver>>();
/** what happened, in order */
const steps: string[] = [];

const at = (id: string, folder: string, repoKey: string | undefined, over: object = {}) => ({
  id,
  title: id,
  folder,
  status: 'idle',
  liveId: `live-${id}`,
  ...(repoKey ? { repoKey } : {}),
  ...over,
});

function lay(pm: object = {}): void {
  sessionStore.setProjects([
    { id: 'p', name: 'Repo', color: 'red', commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], pm: 'pm', worktrees: null },
  ] as never);
  sessionStore.setSessions([
    at('pm', '/r', '/r/.git', pm),
    at('plain', '/r', '/r/.git'),
    at('tree', '/trees/one', '/r/.git'),
    at('loose', '/elsewhere', undefined),
    at('old-pm', '/r', '/r/.git'),
    at('worker', '/trees/two', '/r/.git'),
    at('reviewer', '/r', '/r/.git'),
    at('closed', '/r', '/r/.git', { status: 'suspended', liveId: undefined }),
  ] as never);
}

beforeAll(async () => initI18nForTests());
beforeEach(async () => {
  alerts.length = 0;
  steps.length = 0;
  handOver.mockReset().mockResolvedValue({ ok: true, text: BRIEFING });
  (window as unknown as { switchboard: unknown }).switchboard = {
    pm: { handOver },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
  };
  await loadUiState();
  setSessionOpener((id, via) => void steps.push(`open ${id} ${via}`));
  resetPmRecordsForTest();
  resetStartedForTest();
  sessionStore.initLineage(new Map());
  lay();
  clearDraft('pm');
});
afterEach(() => {
  resetSessionOpenerForTest();
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('who can be handed to the PM', () => {
  it('a plain session in the project, its worktrees too; not one in no project', () => {
    expect(pmsToHandTo('plain')).toEqual(['pm']);
    expect(pmsToHandTo('tree')).toEqual(['pm']);
    expect(pmsToHandTo('loose')).toEqual([]);
    expect(pmsToHandTo('nobody')).toEqual([]);
  });

  it('no PM, an older version’s own included; no worker session and no dispatched one', () => {
    setPmRecord({ cardId: 'old-pm', record: { cardId: 'old-pm', past: [] } });
    setStartedBy({ cardId: 'worker', startedBy: { cardId: 'pm', name: 'pm', at: 'x' } });
    sessionStore.initLineage(new Map([['reviewer', 'plain']]));
    for (const id of ['pm', 'old-pm', 'worker', 'reviewer']) expect(pmsToHandTo(id), id).toEqual([]);
    // known as a PM before any record of one was read
    expect(['pm', 'old-pm', 'plain', null].map(isPmCard)).toEqual([true, true, false, false]);
  });

  it('is in the one session menu, the tab’s too, and dimmed with the reason while there is nothing to read', () => {
    expect(handToPmMenuItems('loose', t)).toEqual([]);
    expect(handToPmMenuItems('plain', t)).toMatchObject([{ id: 'pm-hand', label: 'Hand to the PM…', can: true }]);
    expect(handToPmMenuItems('closed', t)).toMatchObject([{ can: false, title: t('pm.hand.notRunning') }]);
    const noop = (): void => {};
    const tab = sessionTabMenuItems(
      { session: { id: 'plain', title: 'plain', status: 'idle' }, pinned: false, finished: false },
      { diff: noop, rename: noop, pin: noop, close: noop, seen: noop, copy: noop },
      { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } },
      t
    );
    expect(tab.filter((i) => i.id === 'pm-hand')).toHaveLength(1);
  });
});

describe('a click on the project’s row (issue 2256)', () => {
  /** the grid's keeper, as far as it matters here */
  const keep = (id: string): void => {
    steps.push(`keep ${id}`);
    sessionStore.setPresentation(id, { suspended: true });
  };
  let off = (): void => {};
  beforeEach(() => {
    sessionStore.initPresentation(new Map());
    off = setPmKeeper(keep);
  });
  afterEach(() => {
    off();
    sessionStore.initPresentation(new Map());
  });
  const shut = (): boolean => sessionStore.getPresentation('pm').suspended;

  it('one the user closed stays closed', () => {
    lay({ status: 'suspended', liveId: undefined });
    sessionStore.setPresentation('pm', { ladder: 'hidden', suspended: true, keptClosed: true });
    openPmOnly('pm');
    expect([shut(), sessionStore.getPresentation('pm').keptClosed]).toEqual([true, true]);
  });

  it.each(['hidden', 'collapsed', 'tabbed', 'expanded'] as const)('one that ran when the app quit, its card %s, comes back', (ladder) => {
    lay({ status: 'suspended', liveId: undefined });
    sessionStore.setPresentation('pm', { ladder });
    openPmOnly('pm');
    expect([shut(), steps]).toEqual([false, []]);
  });

  it.each(['ended', 'crashed'])('one that %s by itself is shown closed, and that is not saved as closed by the user', (status) => {
    lay({ status });
    openPmOnly('pm');
    expect([shut(), sessionStore.getPresentation('pm').keptClosed]).toEqual([true, false]);
  });

  it('at work, or never written to: nothing is done to it', () => {
    for (const over of [{ status: 'working' }, { status: 'not-started', liveId: undefined }]) {
      lay(over);
      openPmOnly('pm');
      expect(shut()).toBe(false);
    }
    expect(steps).toEqual([]);
  });

  it('one that was only shown, then ran, and was closed since, stays closed (issue 2316)', () => {
    lay({ status: 'suspended', liveId: undefined });
    keepPmClosed('pm');
    // its button was pressed, it ran, and its own window was closed
    sessionStore.setPresentation('pm', { suspended: false });
    pmHasStarted('pm');
    sessionStore.setPresentation('pm', { suspended: true });
    openPmOnly('pm');
    expect(shut()).toBe(true);
  });

  it('one that only had its board shown comes back at the next click, and one the user closed since does not', () => {
    lay({ status: 'suspended', liveId: undefined });
    keepPmClosed('pm');
    expect(shut()).toBe(true);
    openPmOnly('pm');
    expect(shut()).toBe(false);
    keepPmClosed('pm');
    sessionStore.setPresentation('pm', { keptClosed: true });
    openPmOnly('pm');
    expect(shut()).toBe(true);
  });
});

describe('in a project with several PMs, or none (issue 2352)', () => {
  const pms = (list: string[]): void =>
    sessionStore.setProjects([
      { id: 'p', name: 'Repo', color: 'red', commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], pms: list, worktrees: null },
    ] as never);

  it('asks which one, in the window of the menu, and the briefing goes to that one', async () => {
    pms(['pm', 'old-pm']);
    const going = handToPm('plain');
    expect(getPmQuestion()).toMatchObject({ pms: ['pm', 'old-pm'], doc: document });
    // nothing is read before the user has picked
    expect(handOver).not.toHaveBeenCalled();
    answerWhichPm(getPmQuestion()!.id, 'old-pm');
    await going;
    expect(getPmQuestion()).toBeNull();
    expect([loadDraft('old-pm'), loadDraft('pm')]).toEqual([BRIEFING, '']);
    expect(steps).toEqual(['open old-pm hand-to-pm']);
    clearDraft('old-pm');
  });

  it('picking none does nothing, and says nothing', async () => {
    pms(['pm', 'old-pm']);
    const going = handToPm('plain');
    answerWhichPm(getPmQuestion()!.id, undefined);
    await going;
    expect([handOver.mock.calls, alerts, steps, loadDraft('pm')]).toEqual([[], [], [], '']);
  });

  it('a newer question takes the place of one that still stands', async () => {
    const first = askWhichPm(['a', 'b']);
    const second = askWhichPm(['c', 'd']);
    expect(await first).toBeUndefined();
    answerWhichPm(getPmQuestion()!.id, 'c');
    expect(await second).toBe('c');
  });

  it('a PM that is gone by the time the briefing is there gets nothing', async () => {
    pms(['pm', 'old-pm']);
    handOver.mockImplementationOnce(() => {
      pms(['pm']);
      return Promise.resolve({ ok: true, text: BRIEFING });
    });
    const going = handToPm('plain');
    answerWhichPm(getPmQuestion()!.id, 'old-pm');
    await going;
    expect(alerts[0]?.[0]).toBe(t('pm.hand.refused.noPm'));
    expect([loadDraft('pm'), loadDraft('old-pm')]).toEqual(['', '']);
  });

  it('is not offered where there is no PM', () => {
    pms([]);
    expect(handToPmMenuItems('plain', t)).toEqual([]);
  });
});

describe('what it does', () => {
  it('puts the briefing in the PM’s box, keeps a closed PM closed, and goes there', async () => {
    const off = setPmKeeper((pm) => void steps.push(`keep ${pm} ${loadDraft('pm') === BRIEFING}`));
    sessionStore.setPresentation('pm', { view: 'git' });
    await handToPm('plain');
    off();
    expect(handOver).toHaveBeenCalledWith('live-plain');
    expect(loadDraft('pm')).toBe(BRIEFING);
    // the box is filled, and the card marked, BEFORE it is shown
    expect(steps).toEqual(['keep pm true', 'open pm hand-to-pm']);
    expect(sessionStore.getPresentation('pm').view).toBe('feed');
    expect(alerts).toEqual([]);
  });

  it('goes behind what is typed there, pastes and all', async () => {
    const pastes = [{ id: 1, token: '[Pasted text #1]', text: 'a log' }];
    saveDraft('pm', 'Do the lamp too [Pasted text #1]', pastes);
    await handToPm('plain');
    expect(loadDraft('pm')).toBe(`Do the lamp too [Pasted text #1]\n\n${BRIEFING}`);
    expect(loadDraftPastes('pm')).toEqual(pastes);
  });

  describe('handed over a second time', () => {
    // the difference is behind the beginning it is found by
    const LEAD = `${BRIEFING} ${'Read all of it first. '.repeat(5)}`;
    const OLD = `${LEAD}\nPaint the door red.`;
    const NEW = `${LEAD}\nPaint the door blue, and the frame.`;
    const say = (text: string): void => void handOver.mockResolvedValueOnce({ ok: true, text });

    it('takes the place of its earlier briefing, and what the user typed around it stays', async () => {
      saveDraft('pm', 'First this.');
      say(OLD);
      await handToPm('plain');
      saveDraft('pm', `${loadDraft('pm')}\n\nAnd mind the cat.  `);
      say(NEW);
      await handToPm('plain');
      expect(loadDraft('pm')).toBe(`First this.\n\n${NEW}\n\nAnd mind the cat.  `);
      // the same work read again, in a box that is on screen
      let shown = loadDraft('pm');
      const off = registerDraftBox('pm', (change) => void (shown = change(shown)));
      say(OLD);
      await handToPm('plain');
      off();
      expect(shown).toBe(`First this.\n\n${OLD}\n\nAnd mind the cat.  `);
    });

    it('one the user changed is the user’s own text: both stay', async () => {
      say(OLD);
      await handToPm('plain');
      for (const mine of [OLD.replace('red', 'green'), OLD.replace('Paint', 'Please paint'), OLD.slice(0, -1)]) {
        saveDraft('pm', mine);
        say(NEW);
        await handToPm('plain');
        expect(loadDraft('pm')).toBe(`${mine}\n\n${NEW}`);
        say(OLD);
        await handToPm('plain');
        expect(loadDraft('pm')).toBe(`${mine}\n\n${OLD}`);
      }
    });

    it('only its own: the briefing of another session stays, also one that begins the same', async () => {
      say(OLD);
      await handToPm('plain');
      say(NEW);
      await handToPm('tree');
      expect(loadDraft('pm')).toBe(`${OLD}\n\n${NEW}`);
      say(BRIEFING);
      await handToPm('tree');
      expect(loadDraft('pm')).toBe(`${OLD}\n\n${BRIEFING}`);
    });

    it('fits when it fits in the place of the earlier one', async () => {
      const typed = 'x'.repeat(MAX_DRAFT_CHARS - OLD.length - 10);
      saveDraft('pm', typed);
      say(OLD);
      await handToPm('plain');
      say(OLD);
      await handToPm('plain');
      expect(loadDraft('pm')).toBe(`${typed}\n\n${OLD}`);
      expect(alerts).toEqual([]);
    });
  });

  it('changes the box itself when it is on screen', async () => {
    let shown = 'typed a second ago';
    const off = registerDraftBox('pm', (change) => void (shown = change(shown)));
    await handToPm('plain');
    off();
    expect(shown).toBe(`typed a second ago\n\n${BRIEFING}`);
  });

  it('refuses before it loses a draft: one too long to be kept, and one that fills the box', async () => {
    saveDraft('pm', 'x'.repeat(MAX_DRAFT_CHARS - 5));
    await handToPm('plain');
    expect(loadDraft('pm')).toBe('x'.repeat(MAX_DRAFT_CHARS - 5));
    // longer than is ever saved: only the box itself has it
    saveDraft('pm', 'x'.repeat(MAX_DRAFT_CHARS + 1));
    let shown = 'the box';
    const off = registerDraftBox('pm', (change) => void (shown = change(shown)));
    await handToPm('plain');
    off();
    expect(shown).toBe('the box');
    expect(alerts.map((a) => a[0])).toEqual([t('pm.hand.refused.full'), t('pm.hand.refused.full')]);
    expect(steps).toEqual([]);
  });

  it('a PM that has not started takes a shorter first message', async () => {
    const typed = 'x'.repeat(JOB_TEXT_MAX - 5);
    saveDraft('pm', typed);
    await handToPm('plain');
    expect(loadDraft('pm')).toBe(`${typed}\n\n${BRIEFING}`);
    lay({ status: 'not-started', liveId: undefined });
    saveDraft('pm', typed);
    await handToPm('plain');
    expect(loadDraft('pm')).toBe(typed);
    expect(alerts).toHaveLength(1);
  });

  it('says every refusal in words, where the menu was, and leaves the box and the screen alone', async () => {
    const view = {} as Window;
    const said: [HandOver | null, string][] = [
      [{ ok: false, reason: 'empty' }, 'empty'],
      [{ ok: false, reason: 'unreadable' }, 'unreadable'],
      [{ ok: false, reason: 'notTyped' }, 'notTyped'],
      [{ ok: false, reason: 'notFound' }, 'notFound'],
      [{ ok: false, reason: 'gone' }, 'gone'],
      [{ ok: false, reason: 'other-ai', ai: 'Codex' }, 'otherAi'],
      [null, 'noAnswer'],
    ];
    for (const [answer, key] of said) {
      handOver.mockResolvedValueOnce(answer as HandOver);
      await handToPm('plain', view);
      expect(alerts.pop(), key).toEqual([t(`pm.hand.refused.${key}`, { ai: 'Codex' }), view]);
    }
    handOver.mockRejectedValueOnce(new Error('gone'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    await handToPm('plain');
    await handToPm('closed');
    expect(alerts.map((a) => a[0])).toEqual([t('pm.hand.refused.noAnswer'), t('pm.hand.refused.gone')]);
    expect(loadDraft('pm')).toBe('');
    expect(steps).toEqual([]);
  });
});
