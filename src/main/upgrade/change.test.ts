// Every row of the table in DESIGN 5.40 part J has its test here, by the row's
// own words (issue 2260). The state is what the store's own reader makes of an
// invented 0.8.167 file, and what comes out is read back by it too.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { allJobs, currentJobs, PAST_JOBS_READ_MAX, withJobs, type Job, type PmRecord } from '../../shared/pm';
import { draftKeyOf, MAX_DRAFT_CHARS } from '../../shared/composer-draft-keys';
import type { UpgradeSummary } from '../../shared/upgrade';
import { WorkspaceStore, type PersistedSession, type WorkspaceState } from '../workspace/store';
import { JobPauses } from '../pm/job-pause';
import { boardJob } from '../pm/job-record';
import { at, card, file, finished, item, job, project, record, startedBy, worker } from './fixture';
import type { RepoLook } from './git-dirs';
import { upgradeState, type Upgraded } from './change';
import { unreadOf } from './unread';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-upgrade-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

interface Done extends Upgraded {
  /** the state as the next start reads it */
  next: WorkspaceState;
  counts: UpgradeSummary['counts'];
  session(id: string): PersistedSession;
  board(cardId: string): PmRecord | undefined;
  box(cardId: string): string;
}

function upgrade(
  raw: Record<string, unknown>,
  facts: { used?: Record<string, string>; repos?: Record<string, RepoLook> } = {}
): Done {
  const body = JSON.stringify(raw);
  const at167 = path.join(dir, 'workspace.json');
  fs.writeFileSync(at167, body);
  const state = new WorkspaceStore(at167).load();
  let made = 0;
  const done = upgradeState(
    state,
    { used: new Map(Object.entries(facts.used ?? {})), repos: new Map(Object.entries(facts.repos ?? {})) },
    {
      at: at(50),
      backup: '/data/backup',
      products: '/data/operator/products.md',
      newId: () => `new-${++made}`,
      unread: unreadOf(body, state),
      reportsFile: (id) => `/data/reports/${id}.md`,
    }
  );
  // what the file holds is what the reader says it holds: nothing here may write what it would drop
  const after = path.join(dir, 'after.json');
  fs.writeFileSync(after, JSON.stringify(done.state));
  const next = new WorkspaceStore(after).load();
  for (const part of ['sessions', 'projects', 'pmRecords'] as const) expect(next[part], part).toEqual(done.state[part]);
  return {
    ...done,
    next,
    counts: done.summary?.counts ?? {},
    session: (id) => next.sessions.find((s) => s.id === id)!,
    board: (id) => next.pmRecords.find((r) => r.cardId === id),
    box: (id) => ((next.ui as Record<string, unknown>)[draftKeyOf(id)] as string | undefined) ?? '',
  };
}

const pmOf = (d: Done, id: string): string | undefined => d.next.projects.find((p) => p.id === id)?.pm;

describe("a project's one PM session", () => {
  const raw = file({
    projects: [project('shop')],
    sessions: [card('pm', '/work/shop', { pm: true, note: { text: 'mine', at: at(4) } })],
    pmRecords: [record('pm', { job: job('j', { items: [item('7')] }), past: [finished('old', 1)] })],
  });

  it("is that project's PM, keeps its conversation, and its job is the first on the board", () => {
    const d = upgrade(raw);
    expect(pmOf(d, 'shop')).toBe('pm');
    expect(d.session('pm')).toMatchObject({ pm: true, nativeSessionId: 'native-pm', identity: { title: 'Session pm' }, note: { text: 'mine' } });
    expect(currentJobs(d.board('pm')).map((j) => j.id)).toEqual(['j']);
    expect(d.counts).toEqual({ pms: 1, jobsOpen: 1, jobsPast: 1 });
  });

  it('is told nothing: it inherited nothing', () => {
    expect(upgrade(raw).box('pm')).toBe('');
  });
});

describe('a project with no PM session', () => {
  it('gets one that nobody has written to: a card, and no conversation', () => {
    const d = upgrade(file({ projects: [project('shop')], sessions: [card('a', '/work/shop')] }));
    const pm = d.session(pmOf(d, 'shop')!);
    expect(pm).toMatchObject({ pm: true, identity: { title: 'PM: Shop', folder: '/work/shop', providerId: 'claude-code' } });
    expect(pm.nativeSessionId).toBeUndefined();
    expect(d.counts).toEqual({ pmsNew: 1 });
  });
});

describe('two or more PM sessions in one project', () => {
  const two = (more: Record<string, unknown> = {}): Record<string, unknown> =>
    file({
      projects: [project('shop')],
      sessions: [
        card('first', '/work/shop', { pm: true }),
        card('second', '/work/shop', { pm: true }),
        card('w1', '/work/shop', { startedBy: startedBy('first') }),
        card('w2', '/work/shop', { startedBy: startedBy('second', { reported: 'done', untold: 'All of it is in.' }) }),
        card('r2', '/work/shop', { startedBy: startedBy('second') }),
      ],
      pmRecords: [
        record('first', { job: job('one', { atOnce: 2, items: [item('12', { sessions: [worker('w1')] })] }), past: [finished('p1', 5), finished('p3', 20)] }),
        record('second', {
          job: job('two', {
            startedAt: at(9),
            atOnce: 4,
            finish: '/close {item}',
            template: { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] },
            overrides: { mergePolicy: 'open-pr' },
            turn: true,
            items: [
              item('12', { sessions: [worker('w2'), worker('r2', 'review')], pr: 'https://example.com/pull/1' }),
              item('13', { ending: { kind: 'done', at: at(11) }, after: { step: 'finish', rule: 'close-remove', left: [] } }),
            ],
          }),
          past: [finished('p2', 10)],
        }),
      ],
      ...more,
    });

  it('the one used most recently is the PM; the other is a plain session with its conversation', () => {
    const d = upgrade(two(), { used: { first: at(30), second: at(20) } });
    expect(pmOf(d, 'shop')).toBe('first');
    expect(d.session('second').pm).toBeUndefined();
    expect(d.session('second')).toMatchObject({ nativeSessionId: 'native-second', identity: { title: 'Session second' } });
    expect(upgrade(two(), { used: { first: at(20), second: at(30) } }).next.projects[0].pm).toBe('second');
    expect(d.counts).toMatchObject({ pms: 1, pmsPlain: 1, jobsMoved: 1, itemsRenamed: 1, jobsOpen: 2, jobsPast: 3 });
  });

  it('nobody can say which: the one further down the list, which was made later', () => {
    expect(pmOf(upgrade(two()), 'shop')).toBe('second');
  });

  it('its running job is on the board with all it had, and its worker sessions report to the PM', () => {
    const d = upgrade(two(), { used: { first: at(30) } });
    const [own, moved] = currentJobs(d.board('first'));
    expect(own).toMatchObject({ id: 'one', no: 1 });
    expect(moved).toMatchObject({
      id: 'two',
      state: 'running',
      finish: '/close {item}',
      overrides: { mergePolicy: 'open-pr' },
      template: { name: 'Simple', stages: ['Queued', 'Working', 'Done'] },
      startedAt: at(9),
    });
    // the turn that was cut off was of a session that is no PM now
    expect(moved.turn).toBeUndefined();
    expect(moved.items[0]).toMatchObject({ id: '12.2', was: '12', stage: 'Working', pr: 'https://example.com/pull/1' });
    expect(moved.items[0].sessions.map((s) => [s.cardId, s.purpose])).toEqual([['w2', 'work'], ['r2', 'review']]);
    // a finish command that was half way goes on
    expect(moved.items[1]).toMatchObject({ id: '13', after: { step: 'finish', rule: 'close-remove' } });
    expect(d.session('w1').startedBy).toMatchObject({ cardId: 'first' });
    expect(d.session('w2').startedBy).toEqual({ cardId: 'first', name: 'Session first', at: at(1), reported: 'done', untold: 'All of it is in.' });
    expect(d.session('r2').startedBy).toMatchObject({ cardId: 'first', name: 'Session first' });
    expect(d.next.pmRecords).toHaveLength(1);
  });

  it('a job from before jobs named their project names it now', () => {
    const raw = two() as { pmRecords: PmRecord[] };
    for (const r of raw.pmRecords) delete r.job?.project;
    const d = upgrade({ ...raw }, { used: { first: at(30) } });
    expect(currentJobs(d.board('first')).at(-1)?.project).toEqual({ id: 'shop', name: 'Shop' });
  });

  it('every job has a number, none of them twice, and the finished ones stand by time', () => {
    const d = upgrade(two(), { used: { first: at(30) } });
    const r = d.board('first')!;
    expect(r.past.map((j) => j.id)).toEqual(['p1', 'p2', 'p3']);
    // by when they were started: one, p1, two, p2, p3
    expect(allJobs(r).map((j) => [j.id, j.no])).toEqual([['p1', 2], ['p2', 4], ['p3', 5], ['one', 1], ['two', 3]]);
  });

  it('the jobs stand oldest first, whichever PM they were with', () => {
    const d = upgrade(two(), { used: { second: at(30) } });
    expect(currentJobs(d.board('second')).map((j) => [j.id, j.no])).toEqual([['one', 1], ['two', 3]]); // 2 is a finished one
  });

  it('numbers that are there stay', () => {
    const d = upgrade(
      two({
        pmRecords: [
          record('first', { job: job('one', { no: 7 }), past: [{ ...finished('p1', 5), no: 6 }] }),
          record('second', { job: job('two', { no: 7, startedAt: at(9) }) }),
        ],
      }),
      { used: { first: at(30) } }
    );
    expect(allJobs(d.board('first')).map((j) => [j.id, j.no])).toEqual([['p1', 6], ['one', 7], ['two', 8]]);
  });

  it('the project may have as many worker sessions at once as the PM that had most', () => {
    expect(upgrade(two(), { used: { first: at(30) } }).board('first')?.atOnce).toBe(4);
  });

  it('the PM gets one message about it, which waits in its box', () => {
    const d = upgrade(two({ ui: { [draftKeyOf('first')]: 'half a sentence' } }), { used: { first: at(30) } });
    const box = d.box('first');
    expect(box.startsWith('half a sentence\n\n')).toBe(true);
    for (const words of ['not sent', '"Session second"', '2 items, 1 not ended', '"Session r2"', '"12" is "12.2" here', '1 finished job', '1 report'])
      expect(box).toContain(words);
    expect(d.box('second')).toBe('');
  });

  it('a pause is of the whole board, so work the user held up stays held up', () => {
    const paused = (why: 'user' | 'stop' | 'week'): Done =>
      upgrade(
        two({
          pmRecords: [
            record('first', { job: job('one', { items: [item('1')] }) }),
            record('second', { job: job('two', { startedAt: at(9), state: 'paused', paused: { why, at: at(12) }, items: [item('2')] }) }),
          ],
        }),
        { used: { first: at(30) } }
      );
    for (const why of ['user', 'week'] as const) {
      const jobs = currentJobs(paused(why).board('first'));
      expect(jobs.map((j) => j.paused?.why)).toEqual([why, why]);
      expect(boardJob(paused(why).board('first'))?.state).toBe('paused');
    }
    // `stop` asked the sessions of its own job to wrap up; nobody asked the others
    expect(currentJobs(paused('stop').board('first')).map((j) => j.paused?.why)).toEqual(['user', 'stop']);
    expect(paused('user').box('first')).toContain('paused');
  });

  describe('one of them paused by the user, one by the week', () => {
    const both = (users: 'user' | 'stop', own: 'user' | 'week'): Done => {
      const week = { why: 'week' as const, at: at(12), percent: 90, resetsAt: at(40) };
      const theirs = { why: users, at: at(13) };
      const held = (id: string, paused: Job['paused'], minute: number): Job => job(id, { startedAt: at(minute), state: 'paused', paused, items: [item(id)] });
      return upgrade(
        two({
          pmRecords: [
            record('first', { job: held('one', own === 'week' ? week : theirs, 2) }),
            record('second', { job: held('two', own === 'week' ? theirs : week, 9) }),
          ],
        }),
        { used: { first: at(30) } }
      );
    };
    /** the week's reset passes, with the app's own rules for it */
    const afterTheReset = (d: Done): (string | undefined)[] => {
      let r = d.board('first')!;
      const pauses = new JobPauses({
        book: {
          cards: () => ['first'],
          record: () => r,
          change: (_, id, f) => {
            const was = currentJobs(r).find((j) => j.id === id)!;
            const next = f(was);
            if (next) r = withJobs(r, currentJobs(r).map((j) => (j.id === id ? next : j)));
            return next;
          },
        },
        slowDown: () => ({ on: true, percent: 90 }),
        limits: () => [],
        isRunning: () => true,
        stateOf: () => 'idle',
        tell: () => true,
        now: () => Date.parse(at(59)),
        log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never,
      });
      pauses.week();
      pauses.stop();
      return currentJobs(r).map((j) => j.state);
    };

    it.each([
      ['user', 'week'],
      ['stop', 'week'],
      ['user', 'user'],
      ['stop', 'user'],
    ] as const)('%s, and the PM that stays has the pause of the %s: the reset resumes nothing', (users, own) => {
      const d = both(users, own);
      expect(afterTheReset(d)).toEqual(['paused', 'paused']);
      expect(d.counts).toMatchObject({ jobsPaused: 2 });
      expect(d.counts.jobsPausedWeek).toBeUndefined();
      expect(d.box('first')).toContain('when the user presses Resume the work');
    });

    it('by the week alone, it goes on after the reset', () => {
      const d = upgrade(
        two({
          pmRecords: [
            record('first', { job: job('one', { items: [item('1')] }) }),
            record('second', { job: job('two', { startedAt: at(9), state: 'paused', paused: { why: 'week', at: at(12), percent: 90, resetsAt: at(40) }, items: [item('2')] }) }),
          ],
        }),
        { used: { first: at(30) } }
      );
      expect(d.counts).toMatchObject({ jobsPausedWeek: 2 });
      expect(d.box('first')).toContain('goes on by itself when the weekly limit has reset');
      expect(afterTheReset(d)).toEqual(['running', 'running']);
    });
  });

  it("the PM's own job is named when the other one's pause stops it", () => {
    const d = upgrade(
      two({
        pmRecords: [
          record('first', { job: job('one', { items: [item('1', { sessions: [{ ...worker('w1'), working: true }] })] }) }),
          record('second', { job: job('two', { startedAt: at(9), state: 'paused', paused: { why: 'user', at: at(12) }, items: [item('2')] }) }),
        ],
      }),
      { used: { first: at(30) } }
    );
    expect(d.box('first')).toContain('This one was running, and is paused too now: job 1 ("Do one"), your own.');
    expect(d.counts).toMatchObject({ jobsPaused: 2 });
    expect(d.counts.jobsOpen).toBeUndefined();
  });

  describe('what goes on by itself, and what does not', () => {
    const of = (more: Partial<Job>, w2: Partial<ReturnType<typeof startedBy>> = {}): Done =>
      upgrade(
        two({
          sessions: [
            card('first', '/work/shop', { pm: true }),
            card('second', '/work/shop', { pm: true }),
            card('w2', '/work/shop', { startedBy: startedBy('second', w2) }),
          ],
          pmRecords: [record('first', { job: job('one') }), record('second', { job: job('two', { startedAt: at(9), ...more }) })],
        }),
        { used: { first: at(30) } }
      );
    const on = (more: object = {}): Partial<Job> => ({ items: [item('5', { sessions: [{ ...worker('w2'), ...more }] })] });

    it('a PM that steps back in the middle of a turn: the box and the summary say that nobody goes on with it', () => {
      const d = of({ turn: true });
      expect(d.box('first')).toContain('"Session second" was in the middle of a turn when Switchboard closed. Nobody goes on with it');
      expect(d.counts).toMatchObject({ pmsPlain: 1, pmsCutOff: 1, jobsOpen: 1, jobsWaiting: 1 });
      expect(of({}).counts.pmsCutOff).toBeUndefined();
      expect(of({}).box('first')).not.toContain('in the middle of a turn');
    });

    it('a job with no items, and one with a session that is quiet, wait until the message is sent, and are named in it', () => {
      expect(of({}).box('first')).toContain('- Job 2 ("Do two"), which has no items yet');
      const quiet = of(on(), { toldIdle: true });
      expect(quiet.counts).toMatchObject({ jobsOpen: 1, jobsWaiting: 1 });
      expect(quiet.box('first')).toContain('It waits until this message is sent');
      // one the user has taken over goes on when they do
      expect(of(on({ working: true, youAt: at(20) })).counts).toMatchObject({ jobsWaiting: 1 });
      expect(of(on({ youAt: at(20) })).counts).toMatchObject({ jobsWaiting: 1 });
      // the PM was told that it ended, and a restart does not say it again
      expect(of(on({ working: true }), { toldEnded: true }).counts).toMatchObject({ jobsWaiting: 1 });
    });

    it.each([
      ['a worker session that was cut off', on({ working: true }), {}],
      ['a quiet worker session, which the PM has not heard', on(), {}],
      ['a report the PM was never given', on(), { reported: 'done' as const, untold: 'All in.' }],
      ['a worker session that died, which the PM has not heard', on({ failed: 'died' }), {}],
      ['a start that was cut off', { items: [item('5', { starting: { name: 'w', at: at(8), purpose: 'work' } })] }, {}],
    ])('%s is picked up at the start, so the job does not wait', (_, more, link) => {
      const d = of(more, link);
      expect(d.counts).toMatchObject({ jobsOpen: 2 });
      expect(d.counts.jobsWaiting).toBeUndefined();
      expect(d.box('first')).not.toContain('Nobody is at work');
    });
  });

  it('PM sessions on another AI only: a new PM has the job, and nobody says that there was none', () => {
    const other = card('x', '/work/shop', { pm: true });
    (other.identity as { providerId: string }).providerId = 'codex';
    const d = upgrade(file({ projects: [project('shop')], sessions: [other], pmRecords: [record('x', { job: job('one') })] }));
    expect(d.counts).toEqual({ pmsNewAi: 1, jobsMoved: 1, jobsWaiting: 1 });
    expect(d.session('x').pm).toBeUndefined();
    expect(currentJobs(d.board(pmOf(d, 'shop')!)).map((j) => j.id)).toEqual(['one']);
  });

  it('a report that the other PM was asked for and did not write is asked of this one', () => {
    const done = { ...finished('two', 9), report: 'asked' as const };
    const d = upgrade(two({ pmRecords: [record('first', { job: job('one') }), record('second', { job: done })] }), { used: { first: at(30) } });
    expect(currentJobs(d.board('first')).map((j) => [j.id, j.report])).toEqual([['one', undefined], ['two', 'owed']]);
  });

  it('news of closed sessions goes along, and what is too much for the PM is in its box', () => {
    const news = (who: string, n: number): object[] =>
      Array.from({ length: n }, (_, i) => ({ cardId: `${who}${i}`, name: `${who} ${i}`, reported: 'done', untold: `What ${who} ${i} did.` }));
    const d = upgrade(
      two({
        sessions: [card('first', '/work/shop', { pm: true, keptNews: news('own', 8) }), card('second', '/work/shop', { pm: true, keptNews: news('their', 15) })],
        pmRecords: [],
      }),
      { used: { first: at(30) } }
    );
    const kept = d.session('first').keptNews!;
    expect(kept).toHaveLength(20);
    expect(d.session('second').keptNews).toBeUndefined();
    const box = d.box('first');
    for (let i = 0; i < 3; i++) expect(box).toContain(`What own ${i} did.`);
    expect(kept.map((k) => k.untold)).toEqual([...news('own', 8), ...news('their', 15)].slice(3).map((k) => (k as { untold: string }).untold));
  });

  it('finished jobs the list has no room for are kept in the file, and counted', () => {
    const many = (who: string): ReturnType<typeof finished>[] => Array.from({ length: 200 }, (_, i) => finished(`${who}${i}`, i * 2 + (who === 'a' ? 0 : 1)));
    const d = upgrade(two({ pmRecords: [record('first', { past: many('a') }), record('second', { past: many('b') })] }), { used: { first: at(30) } });
    expect(d.board('first')?.past).toHaveLength(PAST_JOBS_READ_MAX);
    expect(d.counts).toMatchObject({ jobsPast: 300, jobsPastKept: 100 });
    const kept = d.next.unread!.map((u) => (u.record as { job: { id: string } }).job.id);
    expect(new Set([...kept, ...d.board('first')!.past.map((j) => j.id)]).size).toBe(400);
  });

  it('three of them, and a project beside it that has its own', () => {
    const d = upgrade(
      file({
        projects: [project('shop'), project('blog')],
        sessions: ['a', 'b', 'c'].map((id) => card(id, '/work/shop', { pm: true })).concat(card('d', '/work/blog', { pm: true })),
        pmRecords: ['a', 'b', 'c'].map((id, i) => record(id, { job: job(`j${id}`, { startedAt: at(i), items: [item('1')] }) })),
      }),
      { used: { a: at(1), b: at(3), c: at(2) } }
    );
    expect([pmOf(d, 'shop'), pmOf(d, 'blog')]).toEqual(['b', 'd']);
    expect(currentJobs(d.board('b')).map((j) => [j.id, j.items[0].id])).toEqual([['ja', '1.2'], ['jb', '1'], ['jc', '1.3']]);
    expect(d.box('d')).toBe('');
  });
});

describe('a PM session outside any project', () => {
  const raw = file({
    sessions: [card('x', '/work/site/docs', { pm: true }), card('y', '/work/site', { pm: true })],
    pmRecords: [record('x', { job: job('j', { project: undefined, folder: '/work/site/docs' }) })],
  });
  const repo: RepoLook = { kind: 'repo', commonDir: '/work/site/.git', primaryPath: '/work/site' };

  it("its repository is a project, once, and it is that project's PM", () => {
    const d = upgrade(raw, { repos: { x: repo, y: repo }, used: { x: at(9), y: at(8) } });
    expect(d.next.projects).toHaveLength(1);
    expect(d.next.projects[0]).toMatchObject({ name: 'site', primaryPath: '/work/site', commonDir: '/work/site/.git', pm: 'x' });
    expect(d.counts).toEqual({ projectsOpened: 1, pms: 1, pmsPlain: 1, jobsOpen: 1 });
  });

  it('a worktree of a project that git alone knows of is in that project', () => {
    const d = upgrade(
      file({ projects: [project('shop')], sessions: [card('x', '/elsewhere/shop-2', { pm: true })] }),
      { repos: { x: { kind: 'repo', commonDir: '/work/shop/.git', primaryPath: '/work/shop' } } }
    );
    expect(d.next.projects.map((p) => p.pm)).toEqual(['x']);
  });

  it('whose folder cannot be read is left as it was, job and all, and counted', () => {
    const d = upgrade(raw, { repos: { x: { kind: 'unknown' }, y: repo } });
    expect(d.session('x').pm).toBe(true);
    expect(currentJobs(d.board('x')).map((j) => j.id)).toEqual(['j']);
    expect(d.counts).toMatchObject({ pmsLeft: 1 });
  });

  it('in no repository at all: a plain session, unless it has jobs', () => {
    const d = upgrade(raw, { repos: { x: { kind: 'none' }, y: { kind: 'none' } } });
    expect(d.session('y').pm).toBeUndefined();
    expect(d.session('x').pm).toBe(true);
    expect(d.counts).toEqual({ pmsLeft: 1, pmsPlain: 1, jobsOpen: 1 });
  });
});

describe('a worker session of a running job', () => {
  it('stays under its item, and still reports to its PM', () => {
    const link = startedBy('pm');
    const d = upgrade(
      file({
        projects: [project('shop')],
        sessions: [card('pm', '/work/shop', { pm: true }), card('w', '/work/shop-w', { startedBy: link, standing: 'your words' })],
        pmRecords: [record('pm', { job: job('j', { items: [item('1', { sessions: [worker('w')] })] }) })],
      })
    );
    expect(d.session('w')).toMatchObject({ startedBy: link, standing: 'your words' });
    expect(currentJobs(d.board('pm'))[0].items[0].sessions[0].cardId).toBe('w');
    expect(d.counts).toEqual({ pms: 1, jobsOpen: 1 });
  });
});

describe('a session a plain session started', () => {
  const raw = (more: Record<string, unknown> = {}, ui: Record<string, unknown> = {}): Record<string, unknown> =>
    file({
      sessions: [
        card('boss', '/work/shop', more),
        card('busy', '/work/shop', { startedBy: startedBy('boss') }),
        card('said', '/work/shop', { startedBy: startedBy('boss', { reported: 'failed', untold: 'It broke in the middle.' }) }),
        card('read', '/work/shop', { startedBy: startedBy('boss', { reported: 'done' }) }),
        card('orphan', '/work/shop', { startedBy: startedBy('gone', { reported: 'done', untold: 'For nobody.' }) }),
      ],
      ui,
    });

  it('is a plain session with its conversation, and the link is gone', () => {
    const d = upgrade(raw());
    for (const id of ['busy', 'said', 'read', 'orphan']) {
      expect(d.session(id).startedBy).toBeUndefined();
      expect(d.session(id).nativeSessionId).toBe(`native-${id}`);
    }
    expect(d.counts).toEqual({ unlinked: 4, unreported: 1, reports: 1, reportsLeft: 1 });
  });

  it("what it still wanted to report waits in the starter's message box, behind what was typed there", () => {
    const d = upgrade(raw({}, { [draftKeyOf('boss')]: 'my own words' }));
    const box = d.box('boss');
    expect(box.startsWith('my own words\n\n')).toBe(true);
    expect(box).toContain('It broke in the middle.');
    expect(box).toContain('"Session said" (failed)');
    // one still at work is named, so that the user knows where to look
    expect(box).toContain('- "Session busy"');
    expect(box).not.toContain('Session read');
  });

  it('so does news of the ones that were closed', () => {
    const d = upgrade(
      raw({
        keptNews: [
          { cardId: 'k1', name: 'Closed one', reported: 'done', untold: 'Done before it was closed.' },
          { cardId: 'k2', name: 'Closed two', byUser: true },
        ],
      })
    );
    expect(d.session('boss').keptNews).toBeUndefined();
    expect(d.box('boss')).toContain('Done before it was closed.');
    expect(d.box('boss')).toContain('- "Closed two", by the user');
    expect(d.counts).toMatchObject({ reports: 2 });
  });

  it('more than a box keeps is in a file, and the box says which', () => {
    const typed = 'x'.repeat(MAX_DRAFT_CHARS - 1500);
    const d = upgrade(raw({ keptNews: [{ cardId: 'k', name: 'Long', reported: 'done', untold: 'y'.repeat(2000) }] }, { [draftKeyOf('boss')]: typed }));
    expect(d.files).toHaveLength(1);
    expect(d.files[0].file).toBe('/data/reports/boss.md');
    expect(d.files[0].text).toContain('y'.repeat(2000));
    expect(d.files[0].text).toContain('It broke in the middle.');
    expect(d.box('boss')).toContain('/data/reports/boss.md');
    expect(d.box('boss').startsWith(typed)).toBe(true);
    expect(d.box('boss').length).toBeLessThanOrEqual(MAX_DRAFT_CHARS);
  });

  it('one that a worker session started is one too: only a PM has sessions that report to it', () => {
    const d = upgrade(
      file({
        projects: [project('shop')],
        sessions: [
          card('pm', '/work/shop', { pm: true }),
          card('w', '/work/shop', { startedBy: startedBy('pm') }),
          card('h', '/work/shop', { startedBy: startedBy('w') }),
        ],
      })
    );
    expect(d.session('w').startedBy?.cardId).toBe('pm');
    expect(d.session('h').startedBy).toBeUndefined();
  });
});

describe('what is left alone', () => {
  it('a dispatched session stays under the one that sent it', () => {
    const lineage = { r: { parent: 'a', at: 1 } };
    const d = upgrade(file({ sessions: [card('a', '/w'), card('r', '/w')], ui: { dispatchLineage: lineage } }));
    expect((d.next.ui as Record<string, unknown>).dispatchLineage).toEqual(lineage);
    expect(d.summary).toBeUndefined();
  });

  it('every other session keeps its name, colour, note and place in the list', () => {
    const sessions = ['c', 'a', 'b'].map((id) =>
      card(id, `/w/${id}`, { note: { text: `note ${id}`, at: at(1) }, taskLabel: id, labelSource: 'user', autonomy: 'plan', sound: 'chime' })
    );
    const d = upgrade(file({ sessions }));
    expect(d.next.sessions).toEqual(new WorkspaceStore(path.join(dir, 'workspace.json')).load().sessions);
    expect(d.next.sessions.map((s) => s.id)).toEqual(['c', 'a', 'b']);
  });

  it('the order of worktrees, the hidden ones and the made ones, and the old switch', () => {
    const more = { worktreeOrder: ['/work/shop-b'], hiddenWorktrees: ['/work/shop-c'], made: ['/work/shop-b'], purposes: { '/work/shop-b': 'why' } };
    const d = upgrade(file({ projects: [project('shop', more)], startedSessionsOn: true, maxStartedSessions: 9 }));
    expect(d.next.projects[0]).toMatchObject(more);
    expect(d.next).toMatchObject({ startedSessionsOn: true, maxStartedSessions: 9 });
  });

  it('settings, rules, layout and the rest of what the window remembers', () => {
    const ui = { theme: 'nordic', pinned: ['a'], railWidth: 300, groupColours: { g: 1 }, pinsOnScreen: 0 };
    const extra = { layout: { grid: 1 }, workspaces: { on: 'shop' }, aiLabels: false, waitingNotes: true, push: { enabled: false, webhook: false } };
    const d = upgrade(file({ sessions: [card('a', '/w')], ui, ...extra }));
    expect(d.next.ui).toEqual(ui);
    expect(d.next).toMatchObject({ layout: { grid: 1 }, workspaces: { on: 'shop' }, aiLabels: false, waitingNotes: true });
  });
});

describe('groups', () => {
  it('a session group is gone, and who was in it is kept for the first order', () => {
    const d = upgrade(
      file({
        groups: [{ id: 'g', name: 'Docs', color: '#4a90d9' }, { id: 'empty', name: 'Empty', color: '#4a90d9' }],
        sessions: [card('a', '/w', { groupId: 'g' }), card('b', '/w')],
        ui: {
          railOrder: { g: ['a'], ungrouped: ['b'] },
          railCollapsed: ['g', 'auto:/w', 'ungrouped', 'worktree:x', 'pm:a', 'project:shop', 'project:shop:/work', 'helpers-open:a'],
          groupStyle: 'box',
          projectGroupStyle: 'rule',
        },
      })
    );
    expect(d.next.groups).toEqual([]);
    expect(d.session('a').groupId).toBeUndefined();
    expect(d.next.orderFrom).toEqual({ groups: ['g', 'empty'], groupOf: { a: 'g' }, starters: {}, pms: [], projects: [], cards: ['a', 'b'] });
    expect(d.next.ui).toEqual({ railOrder: { g: ['a'], ungrouped: ['b'] }, railCollapsed: ['project:shop', 'helpers-open:a'] });
    expect(d.counts).toEqual({ groups: 1, groupsEmpty: 1 });
  });

  it('an order the user has made already is not made again', () => {
    const d = upgrade(file({ sessions: [card('a', '/w')], groups: [{ id: 'g', name: 'G', color: '#4a90d9' }], ui: { plainOrder: ['a'] } }));
    expect(d.next.orderFrom).toBeUndefined();
    expect((d.next.ui as Record<string, unknown>).plainOrder).toEqual(['a']);
  });

  it('a project group is for `products.md`: its name and its projects', () => {
    const d = upgrade(
      file({
        projects: [project('shop'), project('blog'), project('api')],
        projectGroups: [{ id: 'pg', name: 'Storefront', color: '#4a90d9', projectIds: ['api', 'shop', 'gone'] }],
      })
    );
    expect(d.productGroups.map((g) => [g.name, g.projects.map((p) => p.id)])).toEqual([['Storefront', ['api', 'shop']]]);
    expect(d.next.projectGroups).toEqual([]);
    expect(d.summary).toMatchObject({ products: '/data/operator/products.md', counts: { products: 1, pmsNew: 3 } });
  });
});

describe('the stages of the next job', () => {
  const withLast = (template: string, settings: Record<string, unknown> = {}): Done =>
    upgrade(
      file({
        projects: [project('shop')],
        sessions: [card('pm', '/work/shop', { pm: true }), card('old', '/work/shop', { pm: true })],
        pmRecords: [
          record('pm', { past: [finished('p', 1)] }),
          record('old', { job: job('j', { startedAt: at(20), template: { id: 't', name: template, stages: ['Queued', 'Done'] } }) }),
        ],
        pmSettings: settings,
      }),
      { used: { pm: at(30) } }
    );

  it('are those of the latest job of the project, whichever PM had it', () => {
    const d = withLast('Simple');
    expect(d.next.projects[0].template).toBe('Simple');
    expect(d.counts.templates).toBe(1);
  });

  it('are the ones in Settings when that is what it had, or when that template is gone', () => {
    expect(withLast('Code').next.projects[0].template).toBeUndefined();
    expect(withLast('Never there').next.projects[0].template).toBeUndefined();
    expect(withLast('Simple', { defaultTemplate: 'simple' }).next.projects[0].template).toBeUndefined();
  });
});

describe('the two rows that are done by the window', () => {
  it('the one workspace is there for it to split, and counted (issue 2252)', () => {
    const d = upgrade(file({ projects: [project('shop')], layout: { grid: 1 } }));
    expect(d.next.workspaces).toBeNull();
    expect(d.next.layout).toEqual({ grid: 1 });
    expect(d.counts.workspaces).toBe(1);
    expect(upgrade(file({ projects: [project('shop')], layout: { grid: 1 }, workspaces: { on: null } })).counts.workspaces).toBeUndefined();
  });

  it('pinned sessions stay pinned, and the summary says how many (issue 2253)', () => {
    const ui = { pinned: ['a', 'b', 'not-there'] };
    const sessions = [card('a', '/w'), card('b', '/w')];
    const d = upgrade(file({ sessions, ui }));
    expect((d.next.ui as Record<string, unknown>).pinned).toEqual(ui.pinned);
    expect(d.counts).toEqual({ pinned: 2 });
    // it was told of already, in 0.8.167, and nothing else changed: there is nothing to say
    expect(upgrade(file({ sessions, ui: { ...ui, pinsOnScreen: 0 } })).summary).toBeUndefined();
  });
});

describe('what cannot be read', () => {
  it('is kept as it was found, and counted', () => {
    const odd = { id: 9, identity: 'what' };
    const noJob = { id: 'x y z', text: 4 };
    const d = upgrade(
      file({
        sessions: [card('pm', '/work/shop', { pm: true }), odd, card('pm', '/twice')],
        projects: [project('shop'), { id: 'half' }],
        groups: ['no group', { id: 'g', name: 'G', color: '#4a90d9' }],
        projectGroups: [{ id: 'pg', name: 'All gone', projectIds: ['none'] }],
        pmRecords: [
          record('pm', { job: job('j', { items: [item('1'), { title: 'no id' } as never, item('1', { title: 'the same id' })] }), past: [noJob as never] }),
          record('gone', { past: [finished('p', 1)] }),
        ],
      })
    );
    expect(d.next.unread!.map((u) => u.what).sort()).toEqual([
      'group', 'item', 'item', 'job', 'pm-record', 'project', 'project-group', 'session', 'session',
    ]);
    expect(d.next.unread!.find((u) => u.what === 'session')!.record).toEqual(odd);
    expect(d.counts.unread).toBe(9);
    // and the rest of what they stood in is there
    expect(currentJobs(d.board('pm'))[0].items.map((i) => i.title)).toEqual(['Item 1']);
  });

  it('a file with nothing odd in it has none', () => {
    const d = upgrade(
      file({
        projects: [project('shop')],
        sessions: [card('pm', '/work/shop', { pm: true })],
        pmRecords: [record('pm', { job: job('j', { items: [item('#12'), item('two  words')] }), also: [job('k')], past: [finished('p', 1)] })],
      })
    );
    expect(d.next.unread).toBeUndefined();
  });

  it('a window blob that is no object is left alone', () => {
    expect(upgrade(file({ sessions: [card('a', '/w')], ui: 'what' })).next.ui).toBe('what');
  });
});

it('nothing to change is nothing to say', () => {
  const d = upgrade(file({ sessions: [card('a', '/w')] }));
  expect(d.summary).toBeUndefined();
  expect(d.next).toMatchObject({ version: 5 });
  expect(d.next.upgrade).toBeUndefined();
});
