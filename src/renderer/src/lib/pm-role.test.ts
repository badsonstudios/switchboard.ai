// @vitest-environment jsdom
// The PM's item in the session menu, and main's refusals in words (issue 2143, part B).
import { describe, it, expect, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import type { Job, PmRecord } from '../../../shared/pm';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { sessionMenuItems, sessionTabMenuItems, type SessionMenuRuns } from './session-menu';
import { sessionStore } from '../store/session-store';
import { resetPmRecordsForTest, setPmRecord } from './pm-records';
import { resetSessionOpenerForTest, setSessionOpener } from './session-link';
import { PM_REFUSALS, pmMenuItems, pmRefusalWords } from './pm-role';

const alerts = vi.hoisted(() => [] as unknown[][]);
vi.mock('./native-dialog', () => ({ nativeAlert: (...a: unknown[]) => void alerts.push(a) }));

const t = (key: string, vars?: Record<string, unknown>): string => String(i18next.t(key, vars));
const S = { id: 'a', status: 'idle', providerId: CLAUDE_PROVIDER_ID };
const job = (state: Job['state'], id = 'j'): Job => ({
  id,
  text: 'x',
  folder: '/r',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Done'] },
  atOnce: 5,
  overrides: {},
  state,
  startedAt: '2026-12-22T10:00:00Z',
  items: [],
});
const hold = (over: Partial<PmRecord>): void => setPmRecord({ cardId: 'a', record: { cardId: 'a', past: [], ...over } });
const control = vi.fn<(card: string, what: string) => Promise<unknown>>();
const ids = (s: Partial<typeof S> = {}): string[] => pmMenuItems({ ...S, ...s }, t).map((i) => i.id);

beforeAll(async () => initI18nForTests());
beforeEach(() => {
  resetPmRecordsForTest();
  alerts.length = 0;
  control.mockReset();
  (window as unknown as { switchboard: unknown }).switchboard = { pm: { control } };
});
afterEach(() => void delete (window as unknown as { switchboard?: unknown }).switchboard);

describe('the PM item on a session menu', () => {
  it('an ordinary session is offered no role, and a PM only its board: neither a job form nor a way out of its role (issue 2254)', () => {
    expect(ids()).toEqual([]);
    for (const over of [{}, { job: job('running') }, { job: job('finished') }]) {
      hold(over);
      expect(ids()).toEqual(['board']);
    }
  });

  it('Show the board brings the card up on it, and a closed PM stays closed (issue 2255)', () => {
    hold({});
    const shown: string[] = [];
    setSessionOpener((id) => shown.push(id));
    const press = (status: string, ladder: 'hidden' | 'expanded', liveId?: string) => {
      sessionStore.initPresentation(new Map());
      sessionStore.setSessions([{ id: 'a', title: 'a', status: status as 'idle', ...(liveId ? { liveId } : {}) }]);
      sessionStore.setPresentation('a', { ladder });
      pmMenuItems(S, t)[0].run();
      const { view, suspended } = sessionStore.getPresentation('a');
      return [view, suspended];
    };
    // folded away with its session gone: seeing its card would start it
    expect(press('suspended', 'hidden')).toEqual(['pm-board', true]);
    expect(press('ended', 'hidden')).toEqual(['pm-board', true]);
    // on the card list, in this workspace or in one that is not on screen: it has not been looked at since the app opened
    expect(press('suspended', 'expanded')).toEqual(['pm-board', true]);
    // running, folded away; on screen already; and one that never started, which main does not start for being looked at
    expect(press('idle', 'hidden', 'live')).toEqual(['pm-board', false]);
    expect(press('ended', 'expanded')).toEqual(['pm-board', false]);
    expect(press('not-started', 'hidden')).toEqual(['pm-board', false]);
    expect(shown).toHaveLength(6);
    resetSessionOpenerForTest();
    sessionStore.setSessions([]);
    sessionStore.initPresentation(new Map());
  });

  it('Resume is there while the work is paused, with the PM running or closed (issue 2172), whichever job is first', () => {
    hold({ job: job('paused') });
    for (const status of ['idle', 'working', 'suspended', 'ended']) expect(ids({ status })).toEqual(['board', 'pm-resume']);
    hold({ job: job('finished'), also: [job('paused', 'k')] });
    expect(ids()).toEqual(['board', 'pm-resume']);
    // on another AI main could only refuse
    expect(ids({ providerId: 'codex-acp' })).toEqual([]);
  });

  it('asks main, and says in the window the menu was in what main would not do', async () => {
    hold({ job: job('paused') });
    const view = {} as Window;
    const run = async (answer: unknown): Promise<void> => {
      control.mockResolvedValueOnce(answer);
      pmMenuItems(S, t, view).find((i) => i.id === 'pm-resume')!.run();
      await vi.waitFor(() => expect(control).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
    };
    await run({ ok: true });
    expect(control.mock.calls).toEqual([['a', 'resume']]);
    expect(alerts).toEqual([]);
    await run({ ok: false, reason: 'folder-gone', message: 'x' });
    await run(undefined);
    expect(alerts.map((a) => [String(a[0]).split('.')[0], a[1]])).toEqual([
      ['The work is still paused', view],
      ['Switchboard did not answer, so the work may still be paused', view],
    ]);
  });

  it("is in the lists' menu and in the tab's, and hands the keyboard back first", () => {
    hold({ job: job('paused') });
    const calls: string[] = [];
    control.mockImplementation(async (_c, what) => (calls.push(what), { ok: true }));
    const noop = (): void => {};
    const runs: SessionMenuRuns = {
      diff: noop, rename: noop, pin: noop, close: noop, seen: noop, move: noop, copy: noop,
      back: () => calls.push('back'),
    };
    const facts = { session: { ...S, title: 'a' }, groups: [], pinned: false, finished: false };
    const list = sessionMenuItems(facts, runs, t);
    const tab = sessionTabMenuItems(
      facts, runs, { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } }, t
    );
    expect(tab.some((i) => i.id === 'pm-resume')).toBe(true);
    list.find((i) => i.id === 'pm-resume')!.run();
    expect(calls).toEqual(['back', 'resume']);
  });
});

describe('main\'s refusals', () => {
  it('each has a sentence of its own', () => {
    const said = PM_REFUSALS.map((reason) => pmRefusalWords(t, { reason }));
    for (const s of said) expect(s).toMatch(/^[A-Z].+\.$/);
    expect(said.filter((s) => s.startsWith('pm.'))).toEqual([]);
    expect(new Set(said).size).toBe(PM_REFUSALS.length);
  });

  it('a bad request says what main found, and no answer says that', () => {
    expect(pmRefusalWords(t, { reason: 'bad-request', message: 'The message is too long.' })).toBe('The message is too long.');
    expect(pmRefusalWords(t, null)).toContain('did not answer');
  });
});
