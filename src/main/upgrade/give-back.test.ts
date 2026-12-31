// The way from 0.9.0 (issue 2356): each odd case of the plan has its test here.
// `fixtures/from-0.9.0.json` is what the code of tag v0.9.0 made of the invented
// `from-0.8.167.json`, which is also the copy that version kept. So the two can be
// held against each other: upgraded straight, and by way of 0.9.0.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { draftKeyOf, MAX_DRAFT_CHARS } from '../../shared/composer-draft-keys';
import { allJobs, currentJobs, projectAtOnce, type Job, type PmRecord } from '../../shared/pm';
import type { StartedBy } from '../../shared/started-sessions';
import { WorkspaceStore, type PersistedSession, type WorkspaceState } from '../workspace/store';
import { upgradeState, type Upgraded } from './change';
import type { Repos } from './facts';
import { at, finished, item, job } from './fixture';
import { giveBack } from './give-back';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-give-back-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

type Raw = Record<string, unknown>;
interface File extends Raw {
  sessions: (Raw & { id: string; startedBy?: StartedBy; keptNews?: Raw[] })[];
  projects: (Raw & { id: string; pm?: string; pms?: string[] })[];
  pmRecords: PmRecord[];
  ui: Record<string, string>;
  unread?: Raw[];
}
const fixture = (version: '0.8.167' | '0.9.0'): File =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `from-${version}.json`), 'utf8')) as File;
const load = (raw: unknown): WorkspaceState => {
  const file = path.join(dir, 'workspace.json');
  fs.writeFileSync(file, JSON.stringify(raw));
  return new WorkspaceStore(file).load();
};

interface Done extends Upgraded {
  counts: Raw;
  session(id: string): PersistedSession;
  pms(project: string): readonly string[] | undefined;
  board(cardId: string): PmRecord | undefined;
  jobs(cardId: string): string[];
  box(cardId: string): string;
}
function seen(done: Upgraded): Done {
  // what the file holds is what the reader says it holds
  const next = load(done.state);
  for (const part of ['sessions', 'projects', 'pmRecords'] as const) expect(next[part], part).toEqual(done.state[part]);
  const board = (id: string): PmRecord | undefined => next.pmRecords.find((r) => r.cardId === id);
  return {
    ...done,
    state: next,
    counts: done.summary?.counts ?? {},
    session: (id) => next.sessions.find((s) => s.id === id)!,
    pms: (id) => next.projects.find((p) => p.id === id)?.pms,
    board,
    jobs: (id) => currentJobs(board(id)).map((j) => j.id),
    box: (id) => ((next.ui as Raw)[draftKeyOf(id)] as string | undefined) ?? '',
  };
}

const HOW = { at: at(59), backup: '/data/backup-before-0.9.1', reportsFile: (id: string) => `/data/reports/${id}.md` };
/** The file of 0.9.0, changed since by `change`, upgraded with the copy that version made. */
function from090(change: (now: File) => void = () => undefined, more: { copy?: (old: File) => unknown; repos?: Repos } = {}): Done {
  const now = fixture('0.9.0');
  change(now);
  const old = fixture('0.8.167');
  const copy = more.copy ? more.copy(old) : old;
  return seen(giveBack(load(now), copy === undefined ? undefined : load(copy), more.repos ?? new Map(), HOW));
}
/** the PM of shop that 0.9.0 kept; the others there are `build` and `design` */
const KEPT = 'labels';
const kept = (now: File): PmRecord => now.pmRecords.find((r) => r.cardId === KEPT)!;
const jobIn = (now: File, id: string): Job => allJobs(kept(now)).find((j) => j.id === id)!;
const cardIn = (now: File, id: string): File['sessions'][number] => now.sessions.find((s) => s.id === id)!;
const ended = (j: Job): Partial<Job> => ({ state: 'finished', items: j.items.map((i) => ({ ...i, stage: 'Done', ending: { kind: 'done', at: at(54) } })) });
const close = (now: File, id: string): void => void (now.sessions = now.sessions.filter((s) => s.id !== id));

describe('the same data straight from 0.8.167, and by way of 0.9.0', () => {
  /** who is a PM of what, what each has, and who reports to whom; not what a restart in between ended */
  const without = (j: Job, ...keys: (keyof Job)[]): Partial<Job> => Object.fromEntries(Object.entries(j).filter(([k]) => !keys.includes(k as keyof Job)));
  const asIs = (d: Upgraded): { projects: unknown; sessions: unknown; boards: Record<string, { atOnce: number; jobs: Partial<Job>[]; past: Partial<Job>[] }> } => {
    const { state } = d;
    // the PM on Claude that 0.9.0 made beside one on another AI has another id each time
    const id = (cardId: string): string => (/^(new-\d+|[0-9a-f-]{36})$/.test(cardId) ? 'made' : cardId);
    return {
      projects: state.projects.map((p) => [p.id, p.pm, p.pms!.map(id)]),
      sessions: state.sessions.map((s) => [id(s.id), s.pm, s.identity, s.nativeSessionId, s.startedBy, s.keptNews]),
      boards: Object.fromEntries(
        state.pmRecords.map((r) => [
          id(r.cardId),
          {
            atOnce: projectAtOnce(r, state.pmSettings),
            jobs: currentJobs(r).map((j) => without(j, 'no', 'turn')),
            past: r.past.map((j) => without(j, 'no')),
          },
        ])
      ),
    };
  };

  it('are the same PMs in the same order, each with the same jobs, items, finished jobs, reports and worker sessions', () => {
    let made = 0;
    const straight = upgradeState(load(fixture('0.8.167')), new Map(), {
      ...HOW, products: '', newId: () => `new-${++made}`, unread: [],
    });
    const d = from090();
    // the one difference there is meant to be: 0.9.0 had made a PM on Claude beside one on another
    // AI, with its open job. That one stays; coming straight from 0.8.167 there is none (issue 2345)
    const [by090, by0167] = [asIs(d), asIs(straight)];
    const left = by0167.boards['blog-pm'].jobs;
    expect(left).toHaveLength(1);
    expect(by090.boards.made.jobs).toEqual(left);
    for (const x of [by090, by0167]) for (const id of ['made', 'blog-pm']) delete x.boards[id];
    const without0 = (rows: unknown): unknown[] => (rows as unknown[][]).filter(([id]) => id !== 'made');
    expect(without0(by090.sessions)).toHaveLength((by090.sessions as unknown[]).length - 1);
    by090.sessions = without0(by090.sessions);
    by090.projects = (by090.projects as [string, unknown, string[]][]).map(([id, pm, pms]) => [id, pm, pms.filter((p) => p !== 'made')]);
    expect(by090).toEqual(by0167);
    expect(d.pms('shop')).toEqual(['labels', 'build', 'design']);
    expect(d.state.version).toBe(6);
  });

  it('and the summary says what went back', () => {
    const d = from090();
    expect(d.counts).toEqual({ pmsBack: 3, jobsBack: 2, jobsLeft: 1, jobsPastBack: 2, itemsBack: 1 });
    expect(d.summary).toMatchObject({ from: '0.9.0', backup: HOW.backup });
  });

  it('a second time there is nothing to do: the file is not of 0.9.0 any more', () => {
    const file = path.join(dir, 'again.json');
    fs.writeFileSync(file, JSON.stringify(from090().state));
    const store = new WorkspaceStore(file);
    store.load();
    expect(store.needsUpgrade()).toBe(false);
  });
});

describe('a job that goes back', () => {
  it('goes as it stands now: what happened to it since is kept', () => {
    const d = from090((now) => {
      const j = jobIn(now, 'j-design');
      j.items[0].stage = 'PR';
      j.items[0].pr = 'https://example.com/pull/7';
      j.items.push(item('15', { title: 'Added since' }));
    });
    const [design] = currentJobs(d.board('design'));
    expect(design).toMatchObject({ id: 'j-design', no: 4 });
    expect(design.items.map((i) => [i.id, i.was, i.stage])).toEqual([['12', undefined, 'PR'], ['14', undefined, 'Working'], ['15', undefined, 'Working']]);
    expect(design.items[0].pr).toBe('https://example.com/pull/7');
  });

  it('is a finished one of its PM when it has finished since', () => {
    const d = from090((now) => {
      const r = kept(now);
      const j = jobIn(now, 'j-build');
      Object.assign(r, { job: r.also![0], also: undefined, past: [...r.past, { ...j, ...ended(j), finishedAt: at(55) }] });
    });
    expect(d.jobs('build')).toEqual([]);
    expect(d.board('build')!.past.map((j) => j.id)).toEqual(['p-build', 'j-build']);
    expect(d.counts).toMatchObject({ jobsBack: 1, jobsPastBack: 3 });
  });

  it('...and is on its board, but counted with the finished ones, while its report is still to come', () => {
    const d = from090((now) => void Object.assign(jobIn(now, 'j-build'), ended(jobIn(now, 'j-build')), { finishedAt: at(55), report: 'owed' }));
    expect(currentJobs(d.board('build'))).toMatchObject([{ id: 'j-build', state: 'finished', report: 'owed' }]);
    expect(d.counts).toMatchObject({ jobsBack: 1, jobsPastBack: 3 });
  });

  it('...with the ids its items had: a finished job has them to itself', () => {
    const d = from090((now) => {
      const r = kept(now);
      const j = jobIn(now, 'j-design');
      delete r.also;
      r.past = [...r.past, { ...j, ...ended(j), finishedAt: at(55) }];
      r.job = { ...r.job!, items: [...r.job!.items] };
    });
    expect(d.board('design')!.past.at(-1)!.items.map((i) => [i.id, i.was])).toEqual([['12', undefined], ['14', undefined]]);
    expect(d.counts).toMatchObject({ itemsBack: 1 });
  });

  it('one begun since stays with the PM that has it, with its worker session', () => {
    const d = from090((now) => {
      kept(now).also!.push(job('j-new', { no: 6, startedAt: at(52), items: [item('20', { sessions: [{ cardId: 'w-new', name: 'w-new', at: at(53), purpose: 'work' }] })] }));
      now.sessions.push({ ...cardIn(now, 'w-build'), id: 'w-new', nativeSessionId: 'native-w-new' });
    });
    expect(d.jobs(KEPT)).toEqual(['j-new']);
    expect(d.session('w-new').startedBy?.cardId).toBe(KEPT);
    expect(d.box(KEPT)).toBe('');
  });

  it('that is not in the file any more is not made again', () => {
    const d = from090((now) => {
      const r = kept(now);
      Object.assign(r, { job: r.also![0], also: undefined });
    });
    expect(d.jobs('build')).toEqual([]);
    expect(d.board('build')!.past.map((j) => j.id)).toEqual(['p-build']);
  });

  it('an item keeps its new id when its old one is taken by now', () => {
    const d = from090((now) => void jobIn(now, 'j-design').items.push(item('12', { title: 'Another one' })));
    expect(currentJobs(d.board('design'))[0].items.map((i) => [i.id, i.was])).toEqual([['12.2', '12'], ['14', undefined], ['12', undefined]]);
    expect(d.counts.itemsBack).toBeUndefined();
  });

  it('a pause of a board that nobody shared is that PM’s own, and one for the week is said to nobody', () => {
    const pause = (id: string, why: 'user' | 'week') => (now: File): void => {
      for (const j of currentJobs(now.pmRecords.find((r) => r.cardId === id))) Object.assign(j, { state: 'paused', paused: { why, at: at(12) } });
    };
    expect(currentJobs(from090(pause('api-pm', 'user')).board('api-pm'))[0].paused).toEqual({ why: 'user', at: at(12) });
    expect(currentJobs(from090(pause(KEPT, 'week')).board('build'))[0].paused).toEqual({ why: 'week', at: at(12) });
  });

  it('...and of the job that stays, when another one goes', () => {
    const d = from090((now) => {
      const r = now.pmRecords.find((x) => x.cardId === KEPT)!;
      r.also = [...(r.also ?? []), job('begun-since', { no: 9 })];
      for (const j of currentJobs(r)) Object.assign(j, { state: 'paused', paused: { why: 'stop', at: at(12) } });
    });
    expect(currentJobs(d.board(KEPT)).map((j) => [j.id, j.paused?.all])).toEqual([['begun-since', true]]);
  });

  it('paused stays paused, also when only the other one was: nobody starts what the user stopped', () => {
    const paused = { why: 'user' as const, at: at(12) };
    const d = from090((now) => {
      for (const j of currentJobs(kept(now))) Object.assign(j, { state: 'paused', paused });
    });
    // the one pause was the whole project's, so Resume all ends it on every board
    for (const id of ['build', 'design']) expect(currentJobs(d.board(id))[0]).toMatchObject({ state: 'paused', paused: { ...paused, all: true } });
    expect(d.counts).toMatchObject({ jobsPaused: 2 });
    expect(d.counts.jobsWaiting).toBeUndefined();
    expect(d.box('build')).toContain('2 items, 2 not ended, paused.');
    expect(d.box('build')).toContain('when the user presses Resume the work');
  });

  it('a turn the other PM was in on it does not go on, and a report it was asked for is asked of its own PM', () => {
    const d = from090((now) => {
      jobIn(now, 'j-build').turn = true;
      const j = jobIn(now, 'j-design');
      Object.assign(j, ended(j), { finishedAt: at(54), report: 'asked' });
    });
    expect(currentJobs(d.board('build'))[0].turn).toBeUndefined();
    expect(d.box('build')).toContain('"Labels" was in the middle of a turn on this work when Switchboard closed.');
    expect(currentJobs(d.board('design'))[0].report).toBe('owed');
  });
});

describe('finished jobs', () => {
  it('that the one list had no room for come back out of the file, and out of the copy when they fell out since', () => {
    const d = from090(
      (now) => {
        const r = kept(now);
        // one was kept aside by 0.9.0, one was cut off the list by newer ones
        now.unread = [
          { what: 'finished-job', record: { projectId: 'shop', job: r.past.find((j) => j.id === 'p-build') } },
          { what: 'finished-job', record: { projectId: 'shop', job: finished('p-old', 1) } },
          { what: 'session', record: { odd: true } },
        ];
        r.past = r.past.filter((j) => j.id === 'p-labels');
      },
      { copy: (old) => (old.pmRecords.find((r) => r.cardId === KEPT)!.past.unshift(finished('p-old', 1)), old) }
    );
    expect(d.board('build')!.past.map((j) => j.id)).toEqual(['p-build']);
    expect(d.board('design')!.past.map((j) => j.id)).toEqual(['p-design']);
    expect(d.board(KEPT)!.past.map((j) => j.id)).toEqual(expect.arrayContaining(['p-old', 'p-labels']));
    expect(d.state.unread).toEqual([{ what: 'session', record: { odd: true } }]);
  });
});

describe('a session that was a PM', () => {
  it('and is closed is not made again: its jobs stay where they are, and the PM that has them is told', () => {
    const d = from090((now) => close(now, 'build'));
    expect(d.pms('shop')).toEqual([KEPT, 'design']);
    expect(d.state.sessions.some((s) => s.id === 'build')).toBe(false);
    expect(d.jobs(KEPT)).toEqual(['j-build']);
    expect(d.board(KEPT)!.past.map((j) => j.id).sort()).toEqual(['p-build', 'p-labels']);
    expect(d.session('w-build').startedBy?.cardId).toBe(KEPT);
    expect(d.counts).toMatchObject({ pmsBack: 2, pmsGone: 1 });
    // 0.9.0's text was not sent, and is not true any more; this one is
    expect(d.box(KEPT)).not.toContain('0.9.0');
    expect(d.box(KEPT)).toContain('This job on your board is from a session that was a PM here and is closed now, so it stays with you');
    expect(d.box(KEPT)).toContain('Job 3 ("Build the front")');
  });

  it('all of them closed: nothing moves', () => {
    const d = from090((now) => ['build', 'design', 'blog-pm'].forEach((id) => close(now, id)));
    expect(d.pms('shop')).toEqual([KEPT]);
    expect(d.jobs(KEPT)).toEqual(['j-build', 'j-design']);
    expect(d.counts).toEqual({ pmsGone: 3 });
  });

  it('and is used for something else, or on another AI, is a PM again with its whole conversation', () => {
    const d = from090((now) => {
      Object.assign(cardIn(now, 'design'), { nativeSessionId: 'native-later', nativeSessionLineage: ['native-design'] });
      (cardIn(now, 'build').identity as Raw).providerId = 'codex';
    });
    expect(d.session('design')).toMatchObject({ pm: true, nativeSessionId: 'native-later', nativeSessionLineage: ['native-design'] });
    expect(d.session('build')).toMatchObject({ pm: true, identity: { providerId: 'codex' } });
    expect(d.pms('shop')).toEqual([KEPT, 'build', 'design']);
  });

  it('whose project was taken off the list is a PM of no project, with its jobs, and no project is opened for it', () => {
    const shop = { kind: 'repo' as const, commonDir: '/work/shop/.git', primaryPath: '/work/shop' };
    const d = from090((now) => void (now.projects = now.projects.filter((p) => p.id !== 'shop')), { repos: new Map([['build', shop], ['design', shop]]) });
    expect(d.state.projects.map((p) => p.id)).toEqual(['blog', 'api']);
    expect(d.session('build').pm).toBe(true);
    expect(d.jobs('build')).toEqual(['j-build']);
    expect(d.counts).toMatchObject({ pmsBack: 3, pmsLeft: 2 });
    expect(d.box('build')).toContain('It is a PM again');
  });

  it('in a worktree that git alone knows of is a PM of that project', () => {
    const d = from090(
      (now) => {
        (cardIn(now, 'build').identity as Raw).folder = '/elsewhere/shop-2';
        ((now.upgrade as Raw).counts as Raw).jobsMoved = 2;
      },
      {
        repos: new Map([['build', { kind: 'repo', commonDir: '/work/shop/.git', primaryPath: '/work/shop' }]]),
        copy: (old) => (delete old.pmRecords.find((r) => r.cardId === 'build')!.job, old),
      }
    );
    expect(d.pms('shop')).toContain('build');
  });
});

describe('who reports to whom', () => {
  it('a worker session of a job that goes back reports to its PM, also one that was started since', () => {
    const d = from090((now) => {
      now.sessions.push({ ...cardIn(now, 'w-build'), id: 'w-late', nativeSessionId: 'native-w-late', startedBy: { cardId: KEPT, name: 'Labels', at: at(52), reported: 'done', untold: 'The window is in.' } });
      jobIn(now, 'j-build').items[1].sessions.push({ cardId: 'w-late', name: 'w-late', at: at(52), purpose: 'work' });
    });
    expect(d.session('w-build').startedBy).toMatchObject({ cardId: 'build', name: 'Build the shop' });
    expect(d.session('w-late').startedBy).toEqual({ cardId: 'build', name: 'Build the shop', at: at(52), reported: 'done', untold: 'The window is in.' });
    // on no item: the copy says who had started it
    expect(d.session('w-extra').startedBy).toMatchObject({ cardId: 'design', name: 'Design work' });
    expect(d.box('build')).toContain('2 reports that nobody had been given yet');
  });

  it('news of worker sessions that are closed goes along, and the rest of it stays', () => {
    const d = from090((now) => {
      jobIn(now, 'j-design').items[1].sessions.push({ cardId: 'w-gone', name: 'w-gone', at: at(52), purpose: 'work' });
      cardIn(now, KEPT).keptNews!.push({ cardId: 'w-gone', name: 'Sign', reported: 'done', untold: 'The sign is drawn.' }, { cardId: 'x', name: 'Own', reported: 'done', untold: 'Its own.' });
    });
    expect(d.session('build').keptNews?.map((k) => k.untold)).toEqual(['The shelves are up.']);
    expect(d.session('design').keptNews?.map((k) => k.untold)).toEqual(['The sign is drawn.']);
    expect(d.session(KEPT).keptNews?.map((k) => k.untold)).toEqual(['Its own.']);
  });

  it('a plain session is not made to report to anybody again', () => {
    const d = from090((now) => void delete cardIn(now, 'w-extra').startedBy);
    expect(d.session('w-extra').startedBy).toBeUndefined();
  });
});

describe('the message boxes', () => {
  it("0.9.0's text about what the PM inherited is taken out when it is as that version wrote it; what the user typed around it stays", () => {
    const d = from090((now) => void (now.ui[draftKeyOf(KEPT)] = `before\n\n${now.ui[draftKeyOf(KEPT)]}\n\nand after`));
    expect(d.box(KEPT)).toBe('before\n\nand after');
    expect(from090().box(KEPT)).toBe('');
    expect(Object.keys(from090().state.ui as Raw)).not.toContain(draftKeyOf(KEPT));
  });

  it.each([
    ['a line of their own', (t: string) => t.replace('- 2 finished jobs', 'Do the door first.\n- 2 finished jobs')],
    ['words behind one of its lines', (t: string) => t.replace('2 items, 2 not ended.', '2 items, 2 not ended. The door first.')],
    ['its end is gone', (t: string) => t.replace('Read the board with read_job, and carry on from there.', '')],
  ])('changed by the user, it is left alone: %s', (_, change) => {
    let mine = '';
    const d = from090((now) => void (mine = now.ui[draftKeyOf(KEPT)] = change(now.ui[draftKeyOf(KEPT)])));
    expect(d.box(KEPT).startsWith(mine.trimEnd())).toBe(true);
    // it may have been read, so the PM is told what is so now
    expect(d.box(KEPT)).toContain('These sessions are PM again');
  });

  it.each([
    ['one of a PM with a paused board', 'All the work of this project is paused, because a project has one Pause and work that came to your board was paused. This one was running, and is paused too now: job 1 ("Do one"), your own. It goes on when the user presses Resume the work.'],
    ['...by the week', 'All the work of this project is paused, because a project has one Pause and work that came to your board was paused. It goes on by itself when the weekly limit has reset, or when the user presses Resume the work.'],
    ['a job without a number', '- The job, from "Design work": no items yet, paused.'],
  ])('every line 0.9.0 could write is known: %s', (_, line) => {
    const d = from090((now) => void (now.ui[draftKeyOf(KEPT)] = now.ui[draftKeyOf(KEPT)].replace('- 2 finished jobs', `${line}\n- 2 finished jobs`)));
    expect(d.box(KEPT)).toBe('');
  });

  it('sent or thrown away already: the PM is told what went back to whom', () => {
    const d = from090((now) => void delete now.ui[draftKeyOf(KEPT)]);
    const box = d.box(KEPT);
    expect(box).toContain('and not sent');
    expect(box).toContain('- "Build the shop": job 3 ("Build the front"); 1 finished job.');
    expect(box).toContain('- "Design work": job 4 ("Draw the front"); 1 finished job.');
  });

  it('a PM that has its jobs back is told how they stand, behind what the user had typed there', () => {
    const d = from090();
    expect(d.box('build').startsWith('half a sentence\n\nWritten by the update to Switchboard 0.9.1, and not sent.')).toBe(true);
    for (const words of ['It is a PM of "Shop" again', 'given its work to "Labels"', '- Job 3 ("Build the front"): 2 items, 2 not ended.', '12, "Fit the door", is with the worker session', '1 report that nobody'])
      expect(d.box('build')).toContain(words);
    // a worker session of Design is brought back by the start, and Build is given its report by
    // it: a PM that hears anything then is told to go on with its board, so neither job waits
    for (const id of ['design', 'build']) expect(d.box(id)).not.toContain('Nobody is at work');
  });

  it('a PM that gets no news from the start is told that its job waits, and one closed worker without a report is no report', () => {
    const d = from090((now) => {
      const news = now.sessions.find((s) => s.id === KEPT)!.keptNews![0];
      delete news.untold;
      delete news.reported;
    });
    expect(d.box('build')).toContain('It waits until this message is sent');
    expect(d.box('build')).not.toContain('that nobody had been given');
    expect(d.counts).toMatchObject({ jobsWaiting: 1 });
  });
});

describe('a PM that runs on another AI', () => {
  // it cannot work on a job yet, and the PM on Claude that has the job can
  const switched = (now: File): void => void ((cardIn(now, 'build').identity as Raw).providerId = 'codex');

  it('is a PM again, and its job that is not finished stays with the PM that has it. It is told so, and nothing it cannot do', () => {
    const d = from090(switched);
    expect(d.session('build').pm).toBe(true);
    expect(d.jobs('build')).toEqual([]);
    expect(d.jobs(KEPT)).toEqual(['j-build']);
    expect(d.session('w-build').startedBy?.cardId).toBe(KEPT);
    expect(d.session(KEPT).keptNews).toHaveLength(1);
    expect(d.board('build')!.past.map((j) => j.id)).toEqual(['p-build']);
    expect(d.counts).toEqual({ pmsBack: 3, jobsBack: 1, jobsLeft: 2, jobsPastBack: 2, itemsBack: 1 });
    expect(d.box('build')).toContain('So what is not finished stays on the board of "Labels", which goes on with it:');
    expect(d.box('build')).toContain('Job 3 ("Build the front")');
    expect(d.box('build')).not.toMatch(/read_job|waits until/);
    // 0.9.0's text was taken out of this box, so what is left of it that is true is said
    expect(d.box(KEPT)).toContain('This job on your board is from a PM that runs on another AI, so it stays with you:');
  });

  it('gets a job back that has finished since', () => {
    const d = from090((now) => {
      switched(now);
      const r = kept(now);
      const j = jobIn(now, 'j-build');
      Object.assign(r, { job: r.also![0], also: undefined, past: [...r.past, { ...j, ...ended(j), finishedAt: at(55) }] });
    });
    expect(d.board('build')!.past.map((j) => j.id)).toEqual(['p-build', 'j-build']);
    expect(d.box('build')).not.toContain('does not run on Claude');
  });

  it('the PM that has the job has its own number at once, or that of the job when it has none', () => {
    // 0.9.0 made the PM of blog, and its only job is the one that stays: 2 at once
    const d = from090();
    const made = d.pms('blog')!.find((id) => id !== 'blog-pm')!;
    expect(d.jobs(made)).toEqual(['j-blog']);
    expect(projectAtOnce(d.board(made), d.state.pmSettings)).toBe(2);
  });
});

it('what does not fit in a message box is in a file, and a box that has no room for a word more is left alone', () => {
  const typed = (n: number) => (now: File): void => void (now.ui[draftKeyOf('build')] = 'x'.repeat(MAX_DRAFT_CHARS - n));
  const d = from090(typed(400));
  expect(d.files.map((f) => f.file)).toEqual(['/data/reports/build.md']);
  expect(d.files[0].text).toContain('Job 3 ("Build the front")');
  expect(d.box('build')).toContain('All of it is in this file:\n/data/reports/build.md');
  expect(d.box('build').length).toBeLessThanOrEqual(MAX_DRAFT_CHARS);
  const full = from090(typed(10));
  expect(full.box('build')).toBe('x'.repeat(MAX_DRAFT_CHARS - 10));
  expect(full.files).toHaveLength(1);
});

describe('how many worker sessions at once', () => {
  it('is its own for a PM that stayed and that no open job came to: 0.9.0 let go of it', () => {
    const own = job('j-own', { atOnce: 1, startedAt: at(8) });
    const d = from090(
      (now) => {
        const r = kept(now);
        delete r.also;
        delete r.atOnce;
        r.job = { ...own, no: 6 };
        delete ((now.upgrade as Raw).counts as Raw).jobsMoved;
      },
      {
        copy: (old) => {
          for (const r of old.pmRecords) if (r.cardId === 'build' || r.cardId === 'design') delete r.job;
          old.pmRecords.find((r) => r.cardId === KEPT)!.job = own;
          return old;
        },
      }
    );
    expect(d.jobs(KEPT)).toEqual(['j-own']);
    expect(projectAtOnce(d.board(KEPT), d.state.pmSettings)).toBe(1);
  });

  it('is what each PM had, and the one that stayed has no other number than its own', () => {
    const d = from090();
    expect(['build', 'design'].map((id) => d.board(id)?.atOnce)).toEqual([2, 4]);
    expect(d.board(KEPT)?.atOnce).toBeUndefined();
  });

  it('one that the user has set since stays', () => {
    expect(from090((now) => void (kept(now).atOnce = 7)).board(KEPT)?.atOnce).toBe(7);
  });
});

describe('nothing to give back', () => {
  /** a project with one PM, as most are: 0.9.0 left everybody else alone */
  const quiet = (now: File): void => {
    now.projects = now.projects.filter((p) => p.id === 'api');
    now.sessions = now.sessions.filter((s) => s.id === 'api-pm' || s.id === 'mine');
    now.pmRecords = now.pmRecords.filter((r) => r.cardId === 'api-pm');
    now.ui = {};
    (now.upgrade as Raw).counts = { pms: 1, jobsOpen: 1 };
  };

  it('the project lists its PM, and what 0.9.0 said stays under Help', () => {
    const d = from090(quiet, { copy: () => undefined });
    expect(d.state.projects[0]).toMatchObject({ id: 'api', pms: ['api-pm'] });
    expect(d.state.projects[0]).not.toHaveProperty('pm');
    expect(d.jobs('api-pm')).toEqual(['j-api']);
    expect(d.summary).toBeUndefined();
    expect(d.state.upgrade).toMatchObject({ counts: { pms: 1, jobsOpen: 1 }, backup: '/data/backup-before-0.9.0-2026-11-01-085000' });
  });

  it('a project whose PM is not there gets one when the app opens, and one that says it has none has none', () => {
    const d = from090((now) => {
      quiet(now);
      now.sessions = now.sessions.filter((s) => s.id !== 'api-pm');
      now.projects.push({ ...now.projects[0], id: 'none', commonDir: '/work/none/.git', primaryPath: '/work/none', pm: undefined, pms: [] });
    });
    expect(d.pms('api')).toBeUndefined();
    expect(d.pms('none')).toEqual([]);
  });

  it.each([
    ['no copy', () => undefined],
    ['a copy that is not of before 0.9.0', (old: File) => ({ ...old, version: 5 })],
  ])('%s: nothing is moved, and the summary says it', (_, copy) => {
    const d = from090(undefined, { copy });
    expect(d.pms('shop')).toEqual([KEPT]);
    expect(d.jobs(KEPT)).toEqual(['j-build', 'j-design']);
    expect(d.session('build').pm).toBeUndefined();
    expect(d.box(KEPT)).toContain('Written by the update to Switchboard 0.9.0');
    expect(d.counts).toEqual({ pmsNoCopy: 3 });
  });
});
