// The session menu's PM items and main's refusals in words (issue 2143, part B).
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import type { Job, PmRecord } from '../../../shared/pm';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { sessionMenuItems, sessionTabMenuItems, type SessionMenuRuns } from './session-menu';
import { resetStartedForTest, setStartedBy } from './started-sessions';
import {
  PM_REFUSALS,
  applyPmChange,
  initPmRoles,
  pmMenuItems,
  pmRefusalWords,
  pmRoleOf,
  resetPmRolesForTest,
  setPmActions,
} from './pm-role';

const t = (key: string, vars?: Record<string, unknown>): string => String(i18next.t(key, vars));
const S = { id: 'a', status: 'idle', providerId: CLAUDE_PROVIDER_ID };
const job = (state: Job['state']): Job => ({
  id: 'j',
  text: 'x',
  folder: '/r',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Done'] },
  atOnce: 5,
  overrides: {},
  state,
  startedAt: '2026-12-22T10:00:00Z',
  items: [],
});
const record = (state?: Job['state']): PmRecord => ({ cardId: 'a', past: [], ...(state ? { job: job(state) } : {}) });

let calls: unknown[][];
beforeAll(async () => initI18nForTests());
beforeEach(() => {
  resetPmRolesForTest();
  resetStartedForTest();
  calls = [];
  setPmActions({
    openForm: (id, view) => calls.push(['open', id, view]),
    turnOff: (id, view) => calls.push(['off', id, view]),
    resume: (id, view) => calls.push(['resume', id, view]),
    editJob: (id, view) => calls.push(['edit', id, view]),
  });
});
const ids = (s = S): string[] => pmMenuItems(s, t).map((i) => i.id);

describe('the PM items on a session menu', () => {
  it('offers an ordinary Claude session the role, in the window the menu was in', () => {
    const view = {} as Window;
    const items = pmMenuItems(S, t, view);
    expect(items.map((i) => [i.id, i.label, i.can])).toEqual([['pm-make', 'Make this a PM session…', true]]);
    items[0].run();
    expect(calls).toEqual([['open', 'a', view]]);
  });

  it('is not offered on another AI, on one not known, or on a session another one started', () => {
    expect(ids({ ...S, providerId: 'codex-acp' })).toEqual([]);
    expect(pmMenuItems({ id: 'a', status: 'idle' }, t)).toEqual([]);
    setStartedBy({ cardId: 'a', startedBy: { cardId: 'boss', name: 'boss', at: '2026-12-22T10:00:00Z' } });
    expect(ids()).toEqual([]);
  });

  it('is dimmed, with the reason, on a session that never started', () => {
    const [make] = pmMenuItems({ ...S, status: 'not-started' }, t);
    expect(make.can).toBe(false);
    expect(make.title).toBe('This session has not started yet.');
  });

  it('is not offered at all when nothing can do it', () => {
    setPmActions(null);
    expect(ids()).toEqual([]);
  });

  it('a PM session with no job, or a finished one, can take a job or drop the role', () => {
    for (const r of [record(), record('finished')]) {
      applyPmChange({ cardId: 'a', record: r });
      expect(ids()).toEqual(['pm-job', 'pm-off']);
    }
    const [again, off] = pmMenuItems(S, t);
    again.run();
    off.run();
    expect(off.can).toBe(true);
    expect(calls).toEqual([['open', 'a', undefined], ['off', 'a', undefined]]);
  });

  it('while a job runs or is paused, off is there, dimmed, and says why', () => {
    for (const state of ['running', 'paused'] as const) {
      applyPmChange({ cardId: 'a', record: record(state) });
      const off = pmMenuItems(S, t).find((i) => i.id === 'pm-off');
      expect(off?.can).toBe(false);
      expect(off?.title).toContain('The job is not finished');
    }
  });

  it('Resume is there while the job is paused, with the session running or closed, and at no other time (issue 2172)', () => {
    const view = {} as Window;
    for (const state of [undefined, 'running', 'finished'] as const) {
      applyPmChange({ cardId: 'a', record: record(state) });
      expect(ids()).not.toContain('pm-resume');
    }
    applyPmChange({ cardId: 'a', record: record('paused') });
    for (const status of ['idle', 'working', 'suspended', 'ended', 'not-started']) {
      const [resume, ...rest] = pmMenuItems({ ...S, status }, t, view);
      expect([resume.id, resume.label, resume.can]).toEqual(['pm-resume', 'Resume the job', true]);
      expect(rest.map((i) => i.id)).toEqual(['pm-edit', 'pm-off']);
    }
    pmMenuItems(S, t, view)[0].run();
    expect(calls).toEqual([['resume', 'a', view]]);
    // known from the first pull too: after a restart nothing has been pushed yet
    resetPmRolesForTest();
    setPmActions({ openForm: () => {}, turnOff: () => {}, resume: () => {}, editJob: () => {} });
    initPmRoles([record('paused')]);
    expect(ids()).toEqual(['pm-resume', 'pm-edit', 'pm-off']);
    // on another AI main could only refuse
    expect(ids({ ...S, providerId: 'codex-acp' })).toEqual(['pm-off']);
  });

  it('Edit the job is there while a job runs or is paused, and not for a finished one (issue 2194)', () => {
    const view = {} as Window;
    for (const state of ['running', 'paused'] as const) {
      applyPmChange({ cardId: 'a', record: record(state) });
      const edit = pmMenuItems({ ...S, status: 'suspended' }, t, view).find((i) => i.id === 'pm-edit');
      expect([edit?.label, edit?.can]).toEqual(['Edit the job…', true]);
      edit!.run();
    }
    expect(calls).toEqual([['edit', 'a', view], ['edit', 'a', view]]);
    for (const state of [undefined, 'finished'] as const) {
      applyPmChange({ cardId: 'a', record: record(state) });
      expect(ids()).not.toContain('pm-edit');
    }
  });

  it('a PM session switched to another AI can still drop the role, and is offered no job', () => {
    applyPmChange({ cardId: 'a', record: record() });
    expect(ids({ ...S, providerId: 'codex-acp' })).toEqual(['pm-off']);
  });

  it('is in the lists\' menu and in the tab\'s, and hands the keyboard back first', () => {
    const noop = (): void => {};
    const runs: SessionMenuRuns = {
      diff: noop, rename: noop, pin: noop, close: noop, seen: noop, move: noop, copy: noop,
      back: () => calls.push(['back']),
    };
    const facts = { session: { ...S, title: 'a' }, groups: [], pinned: false, finished: false };
    const list = sessionMenuItems(facts, runs, t);
    const tab = sessionTabMenuItems(
      facts, runs, { popOut: { poppedOut: false, run: noop }, closeOthers: { can: false, run: noop } }, t
    );
    expect(tab.some((i) => i.id === 'pm-make')).toBe(true);
    list.find((i) => i.id === 'pm-make')!.run();
    expect(calls).toEqual([['back'], ['open', 'a', undefined]]);
  });
});

describe('which sessions are PM sessions', () => {
  it('keeps a push that landed before the first pull', () => {
    applyPmChange({ cardId: 'a' });
    initPmRoles([record('running'), { cardId: 'b', past: [] }]);
    expect([pmRoleOf('a'), pmRoleOf('b')]).toEqual(['none', 'idle']);
  });
});

describe('main\'s refusals', () => {
  it('each has a sentence of its own', () => {
    const said = PM_REFUSALS.map((reason) => pmRefusalWords(t, { reason }));
    for (const s of said) expect(s).toMatch(/^[A-Z].+\.$/);
    expect(said.filter((s) => s.startsWith('pmJob.'))).toEqual([]);
    expect(new Set(said).size).toBe(PM_REFUSALS.length);
  });

  it('a bad request says what main found, and no answer says that', () => {
    expect(pmRefusalWords(t, { reason: 'bad-request', message: 'The job is too long.' })).toBe('The job is too long.');
    expect(pmRefusalWords(t, null)).toContain('did not answer');
  });
});
