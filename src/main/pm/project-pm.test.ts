// Every project's one PM (issue 2254): which session it is, for a project that is
// added and for one that is there from before, with the store as plain objects.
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
    git: new Map<string, string>(),
    asked: [] as string[],
    idle: new Set<string>(),
    readOnly: false,
    changes: 0,
    roles: [] as Array<[string, boolean]>,
    pms: undefined as unknown as ProjectPms,
  };
  w.pms = new ProjectPms({
    store: {
      listProjects: () => structuredClone(w.projects),
      upsertProject: (p) => {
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
    commonDir: (folder) => {
      w.asked.push(folder);
      return Promise.resolve(w.git.get(folder) ?? null);
    },
    isIdle: (id) => w.idle.has(id),
    changed: () => void w.changes++,
    role: (id, on) => void w.roles.push([id, on]),
    log,
  });
  return w;
}
const pmOf = (w: ReturnType<typeof world>, id = 'a') => w.projects.find((p) => p.id === id)?.pm;

describe('a project with no PM', () => {
  it('gets one: a card in its main folder, with the role and nothing else', async () => {
    const w = world([project('a')]);
    const id = await w.pms.ensure('a');
    expect(pmOf(w)).toBe(id);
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
  ])('of several it is %s, and the others stay', async (_what, records, want) => {
    const w = world([project('a')], old, records);
    const [was, had] = [structuredClone(w.sessions), structuredClone([...w.records])];
    expect(await w.pms.ensure('a')).toBe(want);
    expect(w.sessions).toEqual(was);
    expect([...w.records]).toEqual(had);
  });

  it('one in another project, in no project, on another AI, or with no role is not it', async () => {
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
    expect(['b1', 'loose', 'other-ai', 'plain']).not.toContain(made);
    expect(w.sessions).toHaveLength(5);
    expect(await w.pms.ensure('b')).toBe('b1');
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
  it('a PM that is there keeps its place; one that went missing is found or made again', async () => {
    const w = world([project('a', { pm: 'one' })], [session('one', '/a'), session('two', '/a')], [{ cardId: 'two', job: job('2026-12-20', 'running'), past: [] }]);
    expect(await w.pms.ensure('a')).toBe('one');
    w.sessions = w.sessions.filter((s) => s.id !== 'one');
    expect(await w.pms.ensure('a')).toBe('two');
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
