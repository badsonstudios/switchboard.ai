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
import { setPmKeeper } from './hand-to-pm';
import { subscribeAnnouncements } from './live-region';
import { PM_REFUSALS, pmRefusalWords } from './pm-refusals';
import { controlProject, pmMenuItems, pmRoleMenuItems, projectWorkItems, stoppedWords } from './pm-role';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { resetStartedForTest, setStartedBy } from './started-sessions';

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

describe('Make this a PM, Make this a plain session, Remove this PM (issue 2352)', () => {
  const make = vi.fn<(id: string) => Promise<unknown>>();
  const unmake = vi.fn<(id: string) => Promise<unknown>>();
  const lay = (): void => {
    sessionStore.setProjects([
      { id: 'p', name: 'Repo', color: 'red', commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], pms: [], worktrees: null },
    ] as never);
    sessionStore.setSessions([
      { id: 'a', title: 'Talk', folder: '/r', repoKey: '/r/.git', status: 'idle' },
      { id: 'loose', title: 'Loose', folder: '/x', status: 'idle' },
    ] as never);
  };
  const role = (s: Partial<typeof S> = {}) => pmRoleMenuItems({ ...S, ...s }, t);
  const names = (s: Partial<typeof S> = {}): string[] => role(s).map((i) => i.id);
  beforeEach(() => {
    lay();
    sessionStore.initLineage(new Map());
    resetStartedForTest();
    make.mockReset().mockResolvedValue({ ok: true });
    unmake.mockReset().mockResolvedValue({ ok: false, reason: 'job-open', message: 'x' });
    (window as unknown as { switchboard: unknown }).switchboard = { pm: { make, unmake } };
  });
  afterEach(() => {
    sessionStore.setProjects([]);
    sessionStore.setSessions([]);
  });

  it('a session of the user’s in a project can be made one; not one in no project, not started, or somebody else’s', () => {
    expect(names()).toEqual(['pm-make']);
    expect(names({ id: 'loose' })).toEqual([]);
    // on any AI: main says when that one cannot be a PM (issue 2345)
    expect(names({ providerId: 'codex-acp' })).toEqual(['pm-make']);
    expect(names({ status: 'not-started' })).toEqual([]);
    setStartedBy({ cardId: 'a', startedBy: { cardId: 'pm', name: 'pm', at: 'x' } });
    expect(names()).toEqual([]);
    resetStartedForTest();
    sessionStore.initLineage(new Map([['a', 'loose']]));
    expect(names()).toEqual([]);
  });

  it('a PM can be made a plain session, dimmed with the reason while it has a job open; removing is offered for every one, and says there what is in its way (issue 2380)', () => {
    hold({ past: [job('finished')] });
    const remove = { id: 'pm-remove', can: true };
    expect(role()).toMatchObject([{ id: 'pm-unmake', can: true }, remove]);
    for (const state of ['running', 'paused'] as const) {
      hold({ job: job(state) });
      expect(role()).toMatchObject([{ id: 'pm-unmake', can: false, title: t('pm.menu.unmakeJobOpen') }, remove]);
    }
    hold({});
    expect(names({ status: 'not-started' })).toEqual(['pm-remove']);
    // one with a past has worked, whatever became of its conversation
    hold({ past: [job('finished')] });
    expect(names({ status: 'not-started' })).toEqual(['pm-unmake', 'pm-remove']);
    // the project's own command is under way in its name
    hold({ job: { ...job('finished'), report: 'wrap-up' } });
    expect(role()).toMatchObject([{ id: 'pm-unmake', can: false, title: t('pm.menu.unmakeCommandsRun') }, remove]);
  });

  it('asks main, and says main’s refusal in the window’s words', async () => {
    role()[0].run();
    await vi.waitFor(() => expect(make).toHaveBeenCalledWith('a'));
    expect(alerts).toEqual([]);
    hold({});
    role()[0].run();
    await vi.waitFor(() => expect(alerts).toHaveLength(1));
    expect(alerts[0][0]).toBe(t('pm.refused.jobOpen'));
    // no answer at all
    unmake.mockRejectedValueOnce(new Error('gone'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    role()[0].run();
    await vi.waitFor(() => expect(alerts).toHaveLength(2));
    expect(alerts[1][0]).toBe(t('pm.role.noAnswer'));
  });

  it('is in the lists’ menu and in the tab’s', () => {
    const noop = (): void => {};
    const run: SessionMenuRuns = { diff: noop, rename: noop, pin: noop, close: noop, seen: noop, copy: noop };
    const facts = { session: { ...S, title: 'Talk' }, pinned: false, finished: false };
    expect(sessionMenuItems(facts, run, t).map((i) => i.id)).toContain('pm-make');
    const tab = sessionTabMenuItems(facts, run, { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } }, t);
    expect(tab.map((i) => i.id)).toContain('pm-make');
  });
});

describe('the PM item on a session menu', () => {
  it('an ordinary session has none, and a PM its board with the board’s buttons (issues 2254 and 2256)', () => {
    expect(ids()).toEqual([]);
    for (const over of [{}, { job: job('finished') }]) {
      hold(over);
      expect(ids()).toEqual(['board']);
    }
    hold({ job: job('running') });
    expect(ids()).toEqual(['board', 'pm-pause', 'pm-stop']);
  });

  it('Show the board brings the card up on it, and what keeps a closed PM closed is asked first (issue 2255)', () => {
    hold({});
    sessionStore.initPresentation(new Map());
    sessionStore.setSessions([{ id: S.id, title: 'a', status: 'suspended' }]);
    const done: string[] = [];
    setSessionOpener((id) => done.push(`shown ${id} on ${sessionStore.getPresentation(id).view}`));
    // which PM it leaves alone is the grid's to know (`keepClosed`, `SessionGrid.restored-start.test`)
    const off = setPmKeeper((id) => done.push(`kept ${id}`));
    pmMenuItems(S, t)[0].run();
    expect(done).toEqual([`kept ${S.id}`, `shown ${S.id} on pm-board`]);
    off();
    resetSessionOpenerForTest();
    sessionStore.setSessions([]);
    sessionStore.initPresentation(new Map());
  });

  it('Resume is there while the work is paused, with the PM running or closed (issue 2172), whichever job is first', () => {
    hold({ job: job('paused') });
    for (const status of ['idle', 'working', 'suspended', 'ended']) expect(ids({ status })).toEqual(['board', 'pm-resume', 'pm-stop']);
    hold({ job: job('finished'), also: [job('paused', 'k')] });
    expect(ids()).toEqual(['board', 'pm-resume', 'pm-stop']);
    // stopped: there is nothing left to stop
    hold({ job: { ...job('paused'), paused: { why: 'stop', at: '2026-12-22T10:00:00Z' } } });
    expect(ids()).toEqual(['board', 'pm-resume']);
    // on another AI too (issue 2345)
    expect(ids({ providerId: 'codex-acp' })).toEqual(['board', 'pm-resume']);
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

  it('Pause and Stop ask main too, and say what came of it (issue 2256)', async () => {
    hold({ job: job('running') });
    const run = async (id: string, answer: unknown): Promise<void> => {
      control.mockResolvedValueOnce(answer);
      pmMenuItems(S, t).find((i) => i.id === id)!.run();
      await new Promise((r) => setTimeout(r, 0));
    };
    await run('pm-pause', { ok: true });
    await run('pm-stop', { ok: true, asked: 2 });
    expect(control.mock.calls).toEqual([
      ['a', 'pause'],
      ['a', 'stop'],
    ]);
    expect(alerts).toEqual([]);
    await run('pm-stop', undefined);
    expect(String(alerts[0][0])).toContain('did not answer');
  });

  it('a Stop names the sessions that could not be asked, and counts only the ones that were (issue 2344)', () => {
    expect(stoppedWords(t, { asked: 1, held: ['W-1'] })).toBe(
      '1 worker session was asked to save its work, stop and report. Not asked: “W-1”. Only you can write to it now, and the line on its card says why.'
    );
    expect(stoppedWords(t, { asked: 0, held: ['W-1', 'W-2'] })).toMatch(/^Not asked: “W-1”, “W-2”. Only you can write to them now/);
    expect(stoppedWords(t, { asked: 0 })).toBe('No worker session was running.');
  });

  it("is in the lists' menu and in the tab's, and hands the keyboard back first", () => {
    hold({ job: job('paused') });
    const calls: string[] = [];
    control.mockImplementation(async (_c, what) => (calls.push(what), { ok: true }));
    const noop = (): void => {};
    const runs: SessionMenuRuns = {
      diff: noop, rename: noop, pin: noop, close: noop, seen: noop, copy: noop,
      back: () => calls.push('back'),
    };
    const facts = { session: { ...S, title: 'a' }, pinned: false, finished: false };
    const list = sessionMenuItems(facts, runs, t);
    const tab = sessionTabMenuItems(
      facts, runs, { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } }, t
    );
    expect(tab.some((i) => i.id === 'pm-resume')).toBe(true);
    list.find((i) => i.id === 'pm-resume')!.run();
    expect(calls).toEqual(['back', 'resume']);
  });
});

describe('all PMs of a project at once (issue 2353)', () => {
  const controlAll = vi.fn<(project: string, what: string) => Promise<unknown>>();
  const project = (pms: string[]): void =>
    sessionStore.setProjects([{ id: 'p', name: 'Shop', color: GROUP_PALETTE[0], commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], worktrees: [], pms }]);
  const holdOn = (cardId: string, over: Partial<Job>): void =>
    setPmRecord({ cardId, record: { cardId, past: [], job: { ...job('running', cardId), ...over } } });
  const menu = () => projectWorkItems('p', t).map((i) => `${i.id}${i.can ? '' : ' (dimmed)'}`);
  const AT = '2026-12-22T10:00:00Z';

  beforeEach(() => {
    controlAll.mockReset();
    (window as unknown as { switchboard: unknown }).switchboard = { pm: { control, controlProject: controlAll } };
    sessionStore.setSessions([
      { id: 'a', title: 'PM: Shop', status: 'idle' },
      { id: 'b', title: 'PM: Till', status: 'idle' },
    ]);
  });
  afterEach(() => {
    sessionStore.setProjects([]);
    sessionStore.setSessions([]);
  });

  it('is offered with more than one PM only, and only what would change something', () => {
    holdOn('a', {});
    project(['a']);
    expect(menu()).toEqual([]);
    project(['a', 'b']);
    expect(menu()).toEqual(['all-pause', 'all-stop']);
    holdOn('b', { state: 'paused', paused: { why: 'user', at: AT } });
    expect(menu()).toEqual(['all-pause', 'all-resume (dimmed)', 'all-stop']);
    expect(projectWorkItems('p', t)[1].title).toContain('by itself');
    holdOn('a', { state: 'paused', paused: { why: 'user', at: AT, all: true } });
    expect(menu()).toEqual(['all-resume', 'all-stop']);
    // one on another AI counts as any other (issue 2345)
    sessionStore.setSessions([{ id: 'a', title: 'PM: Shop', status: 'idle' }, { id: 'b', title: 'x', status: 'idle', providerId: 'codex-acp' }]);
    expect(menu()).toEqual(['all-resume', 'all-stop']);
  });

  it('what is about one of several says which: its board, and what came of a button', async () => {
    holdOn('a', {});
    const board = (): string => pmMenuItems(S, t)[0].label;
    project(['a']);
    expect(board()).toBe('Show the board');
    control.mockResolvedValue(undefined);
    const pause = async (): Promise<string> => {
      pmMenuItems(S, t).find((i) => i.id === 'pm-pause')!.run();
      await new Promise((r) => setTimeout(r, 0));
      return String(alerts.pop()?.[0]);
    };
    expect(await pause()).toMatch(/^Switchboard did not answer/);
    project(['a', 'b']);
    expect(board()).toBe('Show the board of PM: Shop');
    expect(await pause()).toMatch(/^PM: Shop: Switchboard did not answer/);
  });

  it('Resume all says on screen, and to a screen reader, which PM stays paused; and nothing when none does', async () => {
    const view = {} as Window;
    const heard: string[] = [];
    const off = subscribeAnnouncements((words) => heard.push(words));
    controlAll.mockResolvedValueOnce({ ok: true, done: ['b'], left: ['a'], refused: [], asked: 0 });
    await controlProject('p', 'resume', view);
    const words = 'The work of 1 PM goes on. PM: Shop stays paused, because you paused it by itself.';
    expect(alerts).toEqual([[words, view]]);
    expect(heard).toEqual([words]);
    controlAll.mockResolvedValueOnce({ ok: true, done: ['a', 'b'], left: [], refused: [], asked: 0 });
    await controlProject('p', 'resume', view);
    expect(alerts).toHaveLength(1);
    // one that stays and one that could not: one box with both
    controlAll.mockResolvedValueOnce({ ok: true, done: [], left: ['a'], refused: [{ cardId: 'b', reason: 'folder-gone', message: 'x' }], asked: 0 });
    await controlProject('p', 'resume', view);
    expect(alerts).toHaveLength(2);
    expect(String(alerts[1][0])).toMatch(/PM: Shop stays paused[^]*PM: Till: The work is still paused/);
    off();
  });

  it('Resume all that has to open a closed PM first says so, and only then', async () => {
    vi.useFakeTimers();
    const heard: string[] = [];
    const off = subscribeAnnouncements((words) => heard.push(words));
    try {
      const ok = { ok: true, done: ['a', 'b'], left: [], refused: [], asked: 0 };
      controlAll.mockResolvedValueOnce(ok);
      await controlProject('p', 'resume');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(heard).toEqual(['The work of 2 PMs goes on.']);
      controlAll.mockReturnValueOnce(new Promise((r) => setTimeout(() => r(ok), 4_000)));
      const answer = controlProject('p', 'resume');
      await vi.advanceTimersByTimeAsync(2_000);
      expect(heard.slice(1)).toEqual(['The PMs that are open go on. The closed ones are being opened.']);
      await vi.advanceTimersByTimeAsync(3_000);
      await answer;
      expect(heard.slice(2)).toEqual(['The work of 2 PMs goes on.']);
    } finally {
      off();
      vi.useRealTimers();
    }
  });

  it('asks main once for the project, and a PM that could not go on is named', async () => {
    const answer = { ok: true, done: ['a'], left: [], refused: [{ cardId: 'b', reason: 'folder-gone', message: 'x' }], asked: 0 };
    controlAll.mockResolvedValueOnce(answer);
    await controlProject('p', 'resume');
    expect(controlAll.mock.calls).toEqual([['p', 'resume']]);
    expect(String(alerts[0][0])).toMatch(/^PM: Till: The work is still paused/);
    controlAll.mockResolvedValueOnce(undefined);
    await controlProject('p', 'pause');
    controlAll.mockRejectedValueOnce(new Error('x'));
    await controlProject('p', 'pause');
    expect(alerts.slice(1).map((a) => String(a[0]).slice(0, 26))).toEqual(['Switchboard did not answer', 'Switchboard did not answer']);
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
