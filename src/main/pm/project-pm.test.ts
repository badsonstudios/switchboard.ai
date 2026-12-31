// Which PMs a project has (issue 2352): for one that is added, for one that is
// there from before, and after everything the user can ask for, with the store as
// plain objects.
import { describe, expect, it } from 'vitest';
import type { Job, PmRecord } from '../../shared/pm';
import type { ProjectRecord } from '../../shared/projects';
import type { Logger } from '../log/logger';
import type { PersistedSession } from '../workspace/store';
import { newJob } from './job-record';
import { ProjectPms } from './project-pm';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const project = (id: string, over: Partial<ProjectRecord> = {}): ProjectRecord => ({
  id,
  name: id.toUpperCase(),
  color: '#fff',
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  ...over,
});
const session = (id: string, folder: string, over: Partial<PersistedSession> = {}): PersistedSession => ({
  id,
  identity: { title: id, folder, providerId: 'claude-code' },
  layoutSlot: 0,
  suspendedAt: '',
  pm: true,
  ...over,
});
const job = (startedAt: string, state: Job['state'] = 'finished'): Job => ({
  ...newJob({
    text: 'Old work',
    folder: '/a',
    template: { id: 's', name: 'S', stages: ['Queued', 'Done'] },
    atOnce: 1,
    overrides: {},
    startedAt,
  }),
  state,
});

function world(projects: ProjectRecord[], sessions: PersistedSession[] = [], records: PmRecord[] = []) {
  const w = {
    projects: structuredClone(projects),
    sessions: structuredClone(sessions),
    records: new Map(records.map((r) => [r.cardId, r])),
    /** what the AIs can do (issue 2345) */
    forNew: 'claude-code',
    cannot: new Set<string>(),
    atWork: new Set<string>(),
    restarted: [] as string[],
    git: new Map<string, string>(),
    asked: [] as string[],
    idle: new Set<string>(),
    trees: ['/a'] as string[] | null,
    starting: new Set<string>(),
    dispatched: new Set<string>(),
    readOnly: false,
    changes: 0,
    roles: [] as Array<[string, boolean]>,
    /** what happened to the store, in order */
    steps: [] as string[],
    copied: [] as Array<[number, string]>,
    pms: undefined as unknown as ProjectPms,
  };
  w.pms = new ProjectPms({
    store: {
      listProjects: () => structuredClone(w.projects),
      upsertProject: (p) => {
        w.steps.push(`project ${(p.pms ?? []).join(' ')}`);
        w.projects = w.projects.map((x) => (x.id === p.id ? structuredClone(p) : x));
        return true;
      },
      listSessions: () => structuredClone(w.sessions),
      upsertSession: (s) => {
        w.sessions = [...w.sessions.filter((x) => x.id !== s.id), structuredClone(s)];
      },
      removeSession: (id) => void (w.sessions = w.sessions.filter((s) => s.id !== id)),
      pmRecord: (id) => w.records.get(id),
      isReadOnly: () => w.readOnly,
    },
    ais: {
      forNew: () => w.forNew,
      refusal: (ai) =>
        Promise.resolve(w.cannot.has(ai) ? { ok: false, reason: 'other-ai', message: 'Sign in first.', ai: { no: 'signed-out', name: ai } } : undefined),
    },
    atWork: (id) => w.atWork.has(id),
    restart: (id) => void w.restarted.push(id),
    commonDir: (folder) => {
      w.asked.push(folder);
      return Promise.resolve(w.git.get(folder) ?? null);
    },
    worktrees: () => Promise.resolve(w.trees),
    isIdle: (id) => w.idle.has(id),
    isStarting: (id) => w.starting.has(id),
    dispatched: (id) => w.dispatched.has(id),
    changed: () => void w.changes++,
    role: (id, on) => void w.roles.push([id, on]),
    copyJobs: (jobs, name) => void w.copied.push([jobs.length, name]),
    closeForGood: (id) => {
      w.steps.push(`gone ${id}`);
      w.sessions = w.sessions.filter((s) => s.id !== id);
      w.records.delete(id);
    },
    log,
  });
  return w;
}
const pmsOf = (w: ReturnType<typeof world>, id = 'a') => w.projects.find((p) => p.id === id)?.pms;
const isPm = (w: ReturnType<typeof world>, id: string) => w.sessions.find((s) => s.id === id)?.pm === true;
const why = (r: { ok: boolean }): string | undefined => (r as { reason?: string }).reason;

describe('a project with no PM', () => {
  it('gets one on the AI the user’s sessions start on (issue 2345)', async () => {
    const w = world([project('a')]);
    w.forNew = 'codex';
    await w.pms.ensure('a');
    expect(w.sessions[0].identity.providerId).toBe('codex');
  });

  it('gets one: a card in its main folder, with the role and nothing else', async () => {
    const w = world([project('a')]);
    const id = await w.pms.ensure('a');
    expect(pmsOf(w)).toEqual([id]);
    expect(w.sessions).toEqual([
      { id, identity: { title: 'PM: A', folder: '/a', providerId: 'claude-code' }, layoutSlot: 0, suspendedAt: '', pm: true },
    ]);
    expect(w.pms.isProjectPm(id!)).toBe(true);
    expect(w.changes).toBe(1);
    // the window marks its row by this: there is no job yet to say so
    expect(w.roles).toEqual([[id, true]]);
    // and only one, however often it is asked
    expect(await w.pms.ensure('a')).toBe(id);
    expect(w.sessions).toHaveLength(1);
    expect(w.changes).toBe(1);
  });

  it('is there before anything waits, so the first list a window asks for has it', () => {
    const w = world([project('a'), project('b')]);
    void w.pms.ensureAll();
    expect(w.sessions.map((s) => s.identity.folder)).toEqual(['/a', '/b']);
  });

  it('two that ask at once make one', async () => {
    const w = world([project('a')], [session('elsewhere', '/x')]);
    const [one, two] = await Promise.all([w.pms.ensure('a'), w.pms.ensure('a')]);
    expect(one).toBe(two);
    expect(w.sessions).toHaveLength(2);
  });

  it('in a file from a newer version nothing is made', async () => {
    const w = world([project('a')]);
    w.readOnly = true;
    expect(await w.pms.ensure('a')).toBeUndefined();
    expect(w.sessions).toEqual([]);
  });
});

describe('a project that had PM sessions in version 0.8.167', () => {
  const old = [session('one', '/a'), session('two', '/a'), session('three', '/a')];

  it('its only one is its PM, as it is', async () => {
    const w = world([project('a')], [session('one', '/a', { identity: { title: 'My runner', folder: '/a', providerId: 'claude-code' } })]);
    const before = structuredClone(w.sessions);
    expect(await w.pms.ensure('a')).toBe('one');
    expect(w.sessions).toEqual(before);
    expect(w.roles).toEqual([]);
  });

  it.each<[string, PmRecord[], string]>([
    ['the one with a job open', [{ cardId: 'one', job: job('2026-12-01', 'paused'), past: [] }, { cardId: 'two', past: [job('2026-12-20')] }], 'one'],
    ['else the one whose last job is the newest', [{ cardId: 'one', past: [job('2026-12-20')] }, { cardId: 'three', past: [job('2026-12-01')] }], 'one'],
    ['else the one made last', [], 'three'],
  ])('of several %s stands first, and the others are its PMs too, with their boards', async (_what, records, want) => {
    const w = world([project('a')], old, records);
    const [was, had] = [structuredClone(w.sessions), structuredClone([...w.records])];
    expect(await w.pms.ensure('a')).toBe(want);
    expect(w.sessions).toEqual(was);
    expect([...w.records]).toEqual(had);
    expect(pmsOf(w)?.[0]).toBe(want);
    expect([...pmsOf(w)!].sort()).toEqual(['one', 'three', 'two']);
  });

  it('one in another project, in no project, or with no role is not it; one on another AI is (issue 2345)', async () => {
    const w = world(
      [project('a'), project('b')],
      [
        session('b1', '/b'),
        session('loose', '/nowhere'),
        session('other-ai', '/a', { identity: { title: 'x', folder: '/a', providerId: 'ollama' } }),
        session('plain', '/a', { pm: undefined }),
      ]
    );
    const made = await w.pms.ensure('a');
    expect(made).toBe('other-ai');
    expect(w.sessions).toHaveLength(4);
    expect(pmsOf(w)).toEqual(['other-ai']);
    expect(await w.pms.ensure('b')).toBe('b1');
  });

  it('one that another project lists already stays with that one', async () => {
    const w = world([project('a', { pms: ['x'] }), project('b')], [session('x', '/b')]);
    expect(await w.pms.ensure('b')).not.toBe('x');
    expect(pmsOf(w)).toEqual(['x']);
  });

  it('a project from 0.9.0 keeps its PM first, gets the others beside it, and its old field stays as it was', async () => {
    const w = world([project('a', { pm: 'one' })], old, [{ cardId: 'two', job: job('2026-12-20', 'running'), past: [] }]);
    expect(await w.pms.ensure('a')).toBe('one');
    expect(pmsOf(w)).toEqual(['one', 'two', 'three']);
    expect(w.projects[0].pm).toBe('one');
  });

  it('...also when its folder is gone, so that nobody can say which project it is in', async () => {
    const w = world([project('a', { pm: 'far' })], [session('far', '/gone/tree'), session('stray', '/gone/other')]);
    expect(await w.pms.ensure('a')).toBe('far');
    expect(pmsOf(w)).toEqual(['far']);
    expect(w.sessions).toHaveLength(2);
  });

  it('one in a worktree is, and git is asked only about a folder the app does not know', async () => {
    const w = world([project('a', { made: ['/wt/a1'] })], [session('in-tree', '/wt/a1')]);
    expect(await w.pms.ensure('a')).toBe('in-tree');
    expect(w.asked).toEqual([]);
    const outside = world([project('a')], [session('far', '/far')]);
    outside.git.set('/far', '/a/.git');
    expect(await outside.pms.ensure('a')).toBe('far');
  });
});

describe('what happens to the project later', () => {
  it('a list with a PM that is gone loses that one, and none is made in its place', async () => {
    const w = world([project('a', { pms: ['one', 'two'] })], [session('one', '/a'), session('two', '/a')]);
    w.sessions = w.sessions.filter((s) => s.id !== 'one');
    expect(await w.pms.ensure('a')).toBe('two');
    expect(pmsOf(w)).toEqual(['two']);
    w.sessions = [];
    expect(await w.pms.ensure('a')).toBeUndefined();
    expect(pmsOf(w)).toEqual([]);
  });

  it('a project whose PMs the user closed or changed gets none behind their back, at any launch', async () => {
    const w = world([project('a', { pms: [] })], [session('plain', '/a', { pm: undefined })]);
    await w.pms.ensureAll();
    await w.pms.ensureAll();
    expect(pmsOf(w)).toEqual([]);
    expect(w.sessions).toHaveLength(1);
    expect(w.changes).toBe(0);
  });

  it('a new name goes to a PM that is called after it, and not to one the user named', async () => {
    const w = world([project('a')]);
    const id = await w.pms.ensure('a');
    const before = w.projects[0];
    w.pms.renamed(before, { ...before, name: 'New' });
    expect(w.sessions[0].identity.title).toBe('PM: New');
    w.sessions[0].identity.title = 'Boss';
    w.pms.renamed({ ...before, name: 'New' }, { ...before, name: 'Newer' });
    expect(w.sessions.find((s) => s.id === id)?.identity.title).toBe('Boss');
  });

  it('...and to the numbered ones + PM suggests', async () => {
    const w = world([project('a')]);
    await w.pms.ensure('a');
    await w.pms.add('a', { name: '' });
    await w.pms.add('a', { name: 'PM: A 2 tickets' });
    w.pms.renamed(w.projects[0], { ...w.projects[0], name: 'New' });
    expect(w.sessions.map((s) => s.identity.title).sort()).toEqual(['PM: A 2 tickets', 'PM: New', 'PM: New 2']);
  });

  it('removed: a PM nobody has written to goes with it, one that has worked stays', async () => {
    const w = world([project('a')]);
    const id = (await w.pms.ensure('a'))!;
    w.pms.removed(w.projects[0]);
    expect(w.sessions).toHaveLength(1);
    w.idle.add(id);
    w.records.set(id, { cardId: id, past: [job('2026-12-20')] });
    w.pms.removed(w.projects[0]);
    expect(w.sessions).toHaveLength(1);
    w.records.clear();
    w.pms.removed(w.projects[0]);
    expect(w.sessions).toEqual([]);
    expect(w.roles).toEqual([[id, true], [id, false]]);
  });
});

describe('+ PM (issue 2352)', () => {
  it('adds one that has not started, after the others, in the main folder or in a worktree as git spells it', async () => {
    const w = world([project('a')]);
    const first = await w.pms.ensure('a');
    w.trees = ['/a', '/wt/docs'];
    const two = await w.pms.add('a', { name: '  Docs  ' });
    const three = await w.pms.add('a', { name: 'Site', folder: '/wt/docs/' });
    if (!two.ok || !three.ok) throw new Error('refused');
    expect(pmsOf(w)).toEqual([first, two.cardId, three.cardId]);
    expect(w.sessions.slice(1).map((s) => [s.identity.title, s.identity.folder, s.pm, s.suspendedAt])).toEqual([
      ['Docs', '/a', true, ''],
      ['Site', '/wt/docs', true, ''],
    ]);
    expect(w.pms.namesIn('a')).toEqual(['PM: A', 'Docs', 'Site']);
    expect(w.pms.beside(two.cardId)).toEqual([first, three.cardId]);
  });

  it('with no name it takes the first one that is free', async () => {
    const w = world([project('a')]);
    await w.pms.ensure('a');
    await w.pms.add('a', { name: '' });
    expect(w.pms.namesIn('a')).toEqual(['PM: A', 'PM: A 2']);
  });

  it('is how a project whose list is empty gets one again', async () => {
    const w = world([project('a', { pms: [] })]);
    const r = await w.pms.add('a', { name: 'New' });
    expect(pmsOf(w)).toEqual([(r as { cardId: string }).cardId]);
  });

  it('a project that is only now getting its first PM ends up with both', async () => {
    const w = world([project('a')], [session('far', '/far')]);
    const [first, added] = await Promise.all([w.pms.ensure('a'), w.pms.add('a', { name: 'Two' })]);
    expect(pmsOf(w)).toEqual([first, (added as { cardId: string }).cardId]);
  });

  it('refuses what it cannot do, and makes nothing', async () => {
    const w = world([project('a', { pms: [] })]);
    expect(why(await w.pms.add('a', null))).toBe('bad-request');
    expect(why(await w.pms.add('a', { name: 'x'.repeat(61) }))).toBe('bad-request');
    expect(why(await w.pms.add('gone', { name: 'x' }))).toBe('no-project');
    expect(why(await w.pms.add('a', { name: 'x', folder: '/elsewhere' }))).toBe('no-worktree');
    w.trees = null;
    expect(why(await w.pms.add('a', { name: 'x', folder: '/wt' }))).toBe('no-worktree');
    w.readOnly = true;
    expect(why(await w.pms.add('a', { name: 'x' }))).toBe('read-only');
    expect(w.sessions).toEqual([]);
    expect(pmsOf(w)).toEqual([]);
  });
});

describe('Make this a PM, and Make this a plain session (issue 2352)', () => {
  const talk = () => session('talk', '/a', { pm: undefined, identity: { title: 'Talk', folder: '/a', providerId: 'claude-code' } });

  it('there and back: the session, its conversation and its board are the same, and it is a PM of the project', async () => {
    const w = world([project('a', { pms: ['one'] })], [session('one', '/a'), talk()], [{ cardId: 'talk', past: [job('2026-12-20')] }]);
    const [was, board] = [structuredClone(w.sessions[1]), structuredClone(w.records.get('talk'))];
    expect(await w.pms.make('talk')).toEqual({ ok: true });
    expect(pmsOf(w)).toEqual(['one', 'talk']);
    expect(w.sessions.find((s) => s.id === 'talk')).toEqual({ ...was, pm: true });
    expect(w.pms.unmake('talk')).toEqual({ ok: true });
    expect(pmsOf(w)).toEqual(['one']);
    expect(isPm(w, 'talk')).toBe(false);
    expect(w.sessions.find((s) => s.id === 'talk')?.identity).toEqual(was.identity);
    expect(w.records.get('talk')).toEqual(board);
    expect(w.roles).toEqual([['talk', true], ['talk', false]]);
  });

  it('the last one can go: the project has none then, and stays so', async () => {
    const w = world([project('a', { pms: ['one'] })], [session('one', '/a')]);
    expect(w.pms.unmake('one').ok).toBe(true);
    await w.pms.ensureAll();
    expect(pmsOf(w)).toEqual([]);
  });

  it('one in a worktree git alone knows is made a PM of its project', async () => {
    const w = world([project('a', { pms: [] })], [{ ...talk(), identity: { title: 'Talk', folder: '/far', providerId: 'claude-code' } }]);
    w.git.set('/far', '/a/.git');
    expect((await w.pms.make('talk')).ok).toBe(true);
    expect(pmsOf(w)).toEqual(['talk']);
  });

  it('a session that cannot be one is refused, with the reason, and stays as it was', async () => {
    const w = world(
      [project('a', { pms: ['one'] })],
      [
        session('one', '/a'),
        session('loose', '/nowhere', { pm: undefined }),
        session('codex', '/a', { pm: undefined, identity: { title: 'x', folder: '/a', providerId: 'codex' } }),
        session('worker', '/a', { pm: undefined, startedBy: { cardId: 'one', name: 'PM: A', at: 'then' } }),
        session('sent', '/a', { pm: undefined }),
      ]
    );
    w.dispatched.add('sent');
    w.cannot.add('codex');
    const before = structuredClone(w.sessions);
    const said = await Promise.all([7, 'gone', 'one', 'loose', 'codex', 'worker', 'sent'].map((id) => w.pms.make(id)));
    expect(said.map(why)).toEqual(['bad-request', 'no-session', 'already-a-pm', 'no-project', 'other-ai', 'not-yours', 'not-yours']);
    w.readOnly = true;
    expect(why(await w.pms.make('loose'))).toBe('read-only');
    expect(w.sessions).toEqual(before);
    expect(pmsOf(w)).toEqual(['one']);
  });

  it('one on another AI is made one, and starts again with a PM’s instructions; not in the middle of a turn (issue 2345)', async () => {
    const codex = session('codex', '/a', { pm: undefined, identity: { title: 'x', folder: '/a', providerId: 'codex' } });
    const w = world([project('a', { pms: [] })], [codex, session('claude', '/a', { pm: undefined })]);
    w.atWork = new Set(['codex', 'claude']);
    expect(why(await w.pms.make('codex'))).toBe('at-work');
    expect(isPm(w, 'codex')).toBe(false);
    // Claude hears it beside the next message, so it need not wait
    expect((await w.pms.make('claude')).ok).toBe(true);
    w.atWork.clear();
    expect((await w.pms.make('codex')).ok).toBe(true);
    expect(w.restarted).toEqual(['codex']);
    expect(pmsOf(w)).toEqual(['claude', 'codex']);
  });

  it('one that closed while git was asked is not made a PM', async () => {
    const w = world([project('a', { pms: [] })], [{ ...talk(), identity: { title: 'Talk', folder: '/far', providerId: 'claude-code' } }]);
    w.git.set('/far', '/a/.git');
    const asked = w.pms.make('talk');
    w.sessions = [];
    expect(why(await asked)).toBe('no-session');
    expect(pmsOf(w)).toEqual([]);
  });

  it.each(['running', 'paused'] as const)('a PM with a job that is %s is not unmade', (state) => {
    const w = world([project('a', { pms: ['one'] })], [session('one', '/a')], [{ cardId: 'one', job: job('2026-12-20', state), past: [] }]);
    expect(why(w.pms.unmake('one'))).toBe('job-open');
    expect(isPm(w, 'one')).toBe(true);
    expect(pmsOf(w)).toEqual(['one']);
  });

  it('nor one that is starting, one nobody has written to, or what is no PM', () => {
    const w = world([project('a', { pms: ['one', 'two'] })], [session('one', '/a'), session('two', '/a'), talk()]);
    w.starting.add('one');
    w.idle.add('two');
    expect(['one', 'two', 'talk', 'gone', 7].map((id) => why(w.pms.unmake(id)))).toEqual([
      'starting', 'not-started', 'not-a-pm', 'no-session', 'bad-request',
    ]);
    w.readOnly = true;
    expect(why(w.pms.unmake('one'))).toBe('read-only');
    expect(pmsOf(w)).toEqual(['one', 'two']);
  });

  it('one with a job behind it and no conversation can be made a plain session, which keeps it', () => {
    const w = world(
      [project('a', { pms: ['old', 'done'] })],
      [session('old', '/a'), session('done', '/a')],
      [{ cardId: 'old', past: [job('2026-12-20')] }, { cardId: 'done', job: job('2026-12-20'), past: [] }]
    );
    w.idle.add('old').add('done');
    for (const id of ['old', 'done']) {
      expect(w.pms.unmake(id)).toEqual({ ok: true });
    }
    expect(w.sessions.map((s) => s.id).sort()).toEqual(['done', 'old']);
    expect(pmsOf(w)).toEqual([]);
  });

  it('nor one while a command of the project runs for a job that is over', () => {
    const over = job('2026-12-20');
    const w = world([project('a', { pms: ['one'] })], [session('one', '/a')], [{ cardId: 'one', job: { ...over, report: 'wrap-up' }, past: [] }]);
    expect(why(w.pms.unmake('one'))).toBe('commands-run');
    w.records.set('one', { cardId: 'one', job: { ...over, report: 'owed' }, past: [] });
    expect(w.pms.unmake('one')).toEqual({ ok: true });
  });
});

describe('Remove this PM (issues 2352 and 2380)', () => {
  it('takes away one with no job open: new, worked in, and with finished jobs behind it', () => {
    const w = world(
      [project('a', { pms: ['new', 'worked', 'old', 'last'] })],
      ['new', 'worked', 'old', 'last'].map((id) => session(id, '/a')),
      [{ cardId: 'old', job: job('2026-12-21'), past: [job('2026-12-20')] }]
    );
    w.idle.add('new');
    for (const id of ['new', 'worked', 'old']) expect(w.pms.remove(id), id).toEqual({ ok: true });
    expect(pmsOf(w)).toEqual(['last']);
    expect(w.sessions.map((s) => s.id)).toEqual(['last']);
    expect(w.roles).toEqual([['new', false], ['worked', false], ['old', false]]);
    // the board goes with the card; the copies to read are written once more first
    expect(w.copied).toEqual([[2, 'old']]);
    expect(why(w.pms.remove('old'))).toBe('no-session');
  });

  it('the project may be without one, and none is made in its place at the next launch', async () => {
    const w = world([project('a', { pms: ['one'] })], [session('one', '/a')]);
    expect(w.pms.remove('one')).toEqual({ ok: true });
    await w.pms.ensureAll();
    expect(pmsOf(w)).toEqual([]);
    expect(w.sessions).toEqual([]);
  });

  it('the card goes before the list, so a crash between them leaves nobody half there', async () => {
    const w = world([project('a', { pms: ['one', 'two'] })], [session('one', '/a'), session('two', '/a')]);
    w.pms.remove('one');
    expect(w.steps).toEqual(['gone one', 'project two']);
    // the file as it is after the first step alone
    const half = world([project('a', { pms: ['one', 'two'] })], [session('two', '/a')]);
    await half.pms.ensureAll();
    expect(pmsOf(half)).toEqual(['two']);
  });

  it('not one that still has work, or is on its way up, and then nothing changes', () => {
    const over = job('2026-12-20');
    const w = world(
      [project('a', { pms: ['busy', 'paused', 'last', 'starting'] })],
      [...['busy', 'paused', 'last', 'starting'].map((id) => session(id, '/a')), session('plain', '/a', { pm: undefined })],
      [
        { cardId: 'busy', job: job('2026-12-20', 'running'), past: [] },
        { cardId: 'paused', job: job('2026-12-20', 'paused'), past: [] },
        { cardId: 'last', job: { ...over, report: 'wrap-up' }, past: [] },
      ]
    );
    w.starting.add('starting');
    expect(['busy', 'paused', 'last', 'starting', 'plain', 'gone', 7].map((id) => why(w.pms.remove(id)))).toEqual([
      'job-open', 'job-open', 'commands-run', 'starting', 'not-a-pm', 'no-session', 'bad-request',
    ]);
    w.records.set('last', { cardId: 'last', job: over, past: [] });
    w.readOnly = true;
    expect(why(w.pms.remove('last'))).toBe('read-only');
    expect(w.steps).toEqual([]);
    expect(w.sessions).toHaveLength(5);
  });
});

describe('the PMs in another order (issue 2354)', () => {
  it('is written as the user left it, and once', () => {
    const w = world([project('a', { pms: ['x', 'y', 'z'] }), project('b', { pms: ['other'] })]);
    expect(w.pms.arrange('a', ['z', 'x', 'y'])).toBe(true);
    expect(pmsOf(w)).toEqual(['z', 'x', 'y']);
    expect(pmsOf(w, 'b')).toEqual(['other']);
    expect(w.pms.arrange('a', ['z', 'x', 'y'])).toBe(false);
    expect(pmsOf(w)).toEqual(['z', 'x', 'y']);
  });

  it('moves places only: nobody joins, nobody is lost, and nobody is there twice', () => {
    const w = world([project('a', { pms: ['x', 'y', 'z'] })]);
    // the window did not know of y: it keeps its place
    expect(w.pms.arrange('a', ['z', 'stranger', 'z', 'x'])).toBe(true);
    expect(pmsOf(w)).toEqual(['z', 'y', 'x']);
    expect(w.pms.arrange('a', ['stranger'])).toBe(false);
    expect(w.pms.arrange('nowhere', ['z'])).toBe(false);
    expect(pmsOf(w)).toEqual(['z', 'y', 'x']);
  });

  it('is not written in a workspace that is only read', () => {
    const w = world([project('a', { pms: ['x', 'y'] })]);
    w.readOnly = true;
    expect(w.pms.arrange('a', ['y', 'x'])).toBe(false);
    expect(pmsOf(w)).toEqual(['x', 'y']);
  });
});
