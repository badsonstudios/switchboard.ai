// `railOrder` and projects (issue 2256): a project's row is its PM, its running
// work is under it, and the user's own sessions are none of its business,
// whichever folder they are in. Projects come first in `flat`, which is what
// Ctrl+1..9 counts.
import { describe, it, expect } from 'vitest';
import { railOrder, workFolderOf, type ProjectForOrder } from './groups';
import { NO_PINS } from './pinning';
import { NO_ORDER } from './rail-order';
import { NO_LINEAGE } from './dispatch-lineage';
import { pathKey } from '../../../shared/projects';
import { stayingOf, type PmWork } from './session-tree';

const REPO = 'C:\\Projects\\Switchboard.ai';
const COMMON = `${REPO}\\.git`;
const WT1 = 'C:\\Projects\\sb-wt-1';
const WT2 = 'C:\\Projects\\sb-wt-2';

const project = (over: Partial<ProjectForOrder> = {}): ProjectForOrder => ({
  id: 'p1',
  commonDir: COMMON,
  hiddenWorktrees: [],
  worktrees: [
    { path: REPO, primary: true, branch: 'main', head: 'a', detached: false },
    { path: WT1, primary: false, branch: 'feat/x', head: 'b', detached: false },
    { path: WT2, primary: false, branch: 'feat/y', head: 'c', detached: false },
  ],
  ...over,
});

const inRepo = (id: string, folder: string, extra: Record<string, unknown> = {}) => ({
  id,
  folder,
  repoKey: pathKey(COMMON),
  autoKey: folder.toLowerCase(),
  ...extra,
});

type Sessions = Parameters<typeof railOrder>[0];
interface With {
  groups?: Array<{ id: string }>;
  starters?: Record<string, string>;
  sent?: Record<string, string>;
  reviews?: Record<string, string>;
  pms?: string[];
  pins?: string[];
  work?: Record<string, PmWork>;
  /** needs the user, in the words of the counters */
  needing?: string[];
}
const order = (sessions: Sessions, projects: ProjectForOrder[], w: With = {}) => {
  const work = new Map(Object.entries(w.work ?? {}));
  const staying = stayingOf(sessions, work, {
    pinned: new Set(w.pins ?? []),
    needing: new Set(w.needing ?? []),
    background: new Map(),
    held: [],
  });
  return railOrder(
    sessions,
    w.groups ?? [],
    w.pins ? new Set(w.pins) : NO_PINS,
    NO_ORDER,
    w.sent ? new Map(Object.entries(w.sent)) : NO_LINEAGE,
    projects,
    new Map(Object.entries(w.starters ?? {})),
    new Set(w.pms ?? []),
    new Map(Object.entries(w.reviews ?? {})),
    work,
    staying
  );
};
const ids = (list: ReadonlyArray<{ id: string }>): string[] => list.map((s) => s.id);
/** the rows as they are painted, each with its depth in front: "0 pm", "1 w1" */
const drawn = (r: ReturnType<typeof order>): string[] =>
  r.listed.map((s) => `${r.depthOf.get(s.id) ?? 0} ${s.id}`);

describe('railOrder with projects', () => {
  it("the user's own sessions are plain ones, whichever of the project's folders they are in", () => {
    const r = order(
      [inRepo('a', REPO), inRepo('b', WT1), inRepo('pm', REPO), { id: 'z', folder: 'C:\\elsewhere' }],
      [project({ pm: 'pm' })],
      { pms: ['pm'] }
    );
    expect(r.projects).toHaveLength(1);
    expect(r.projects[0].pm?.id).toBe('pm');
    expect(ids(r.projects[0].members)).toEqual(['pm']);
    expect(ids(r.loose)).toEqual(['a', 'b', 'z']);
  });

  it('two of them in one folder of a project are not an automatic group: they are at the bottom, one by one', () => {
    const r = order([inRepo('a', REPO), inRepo('b', REPO)], [project()]);
    expect(r.autoGroups).toEqual([]);
    expect(ids(r.loose)).toEqual(['a', 'b']);
  });

  it('draws projects first in flat, so Ctrl+1..9 counts them first', () => {
    const r = order([{ id: 'z', folder: 'C:\\elsewhere' }, inRepo('b', WT1), inRepo('pm', REPO)], [project({ pm: 'pm' })]);
    expect(ids(r.flat)).toEqual(['pm', 'z', 'b']);
  });

  it('a group the user filed one in is kept, until groups go', () => {
    const r = order(
      [inRepo('a', REPO, { groupId: 'g1' }), inRepo('b', REPO), { id: 'c', folder: 'C:\\other', groupId: 'g1' }],
      [project()],
      { groups: [{ id: 'g1' }] }
    );
    expect(ids(r.groups[0].members)).toEqual(['a', 'c']);
    expect(ids(r.loose)).toEqual(['b']);
  });

  it("a project's PM is on the project's row and nowhere else, whatever group it was filed in", () => {
    const r = order([inRepo('pm', REPO, { groupId: 'g1' })], [project({ pm: 'pm' })], { groups: [{ id: 'g1' }], pms: ['pm'] });
    expect(ids(r.projects[0].members)).toEqual(['pm']);
    expect(ids(r.groups[0].members)).toEqual([]);
    expect(r.bucketOf.has('pm')).toBe(false);
    expect(r.flat).toHaveLength(1);
  });

  it('a project with no PM yet has a row all the same', () => {
    for (const pm of [undefined, 'closed long ago']) {
      const r = order([inRepo('a', REPO)], [project(pm ? { pm } : {})]);
      expect(r.projects.map((p) => [p.id, p.pm, p.members])).toEqual([['p1', undefined, []]]);
    }
  });

  it("an older version's PM that is no project's stands with the plain sessions, its tree under it", () => {
    const r = order(
      [inRepo('mine', REPO), inRepo('w', WT2), inRepo('old', REPO), inRepo('pm', REPO)],
      [project({ pm: 'pm' })],
      { pms: ['pm', 'old'], starters: { w: 'old' } }
    );
    expect(drawn(r)).toEqual(['0 pm', '0 old', '1 w', '0 mine']);
    expect(ids(r.loose)).toEqual(['old', 'w', 'mine']);
  });

  it('draws one row for two records of the same repo (the first wins), and nobody is lost', () => {
    const r = order(
      [inRepo('pm', REPO), inRepo('pm2', REPO)],
      [project({ pm: 'pm' }), project({ id: 'p2', pm: 'pm2' })]
    );
    expect(r.projects.map((p) => p.id)).toEqual(['p1']);
    expect(ids(r.loose)).toEqual(['pm2']);
  });

  it('with no projects at all, two in one folder are an automatic group as ever', () => {
    const r = order([inRepo('a', REPO), inRepo('b', REPO), { id: 'c', folder: 'C:\\x' }], []);
    expect(r.projects).toEqual([]);
    expect(r.autoGroups.map((g) => ids(g.members))).toEqual([['a', 'b']]);
  });
});

describe("a project's running work (issue 2256)", () => {
  const p = project({ pm: 'pm' });
  const line = (key: string, work: string[] = [], cards = work): PmWork['lines'][number] => ({ key, work, cards });
  const works = (lines: PmWork['lines'], ended: string[] = []): With['work'] => ({ pm: { lines, ended: new Set(ended) } });
  const at = (id: string) => inRepo(id, WT1);

  it('one line for each item, in the order of the PM; the line is the row of its worker session', () => {
    const r = order([at('w2'), at('w1'), at('pm')], [p], {
      starters: { w1: 'pm', w2: 'pm' },
      work: works([line('j/1', ['w1']), line('j/2', ['w2']), line('j/3')]),
    });
    expect(r.bodyOf.get('pm')!.lines.map((l) => [l.key, l.lead?.id])).toEqual([
      ['j/1', 'w1'],
      ['j/2', 'w2'],
      ['j/3', undefined],
    ]);
    expect([...r.leads]).toEqual(['w1', 'w2']);
    expect(drawn(r)).toEqual(['0 pm', '1 w1', '1 w2']);
  });

  it('a retry is the line, and the first try is one step in under it with the reviewer of each', () => {
    const r = order([at('pm'), at('first'), at('look'), at('again'), at('look2')], [p], {
      starters: { first: 'pm', look: 'pm', again: 'pm', look2: 'pm' },
      reviews: { look: 'first', look2: 'again' },
      work: works([line('j/1', ['again', 'first'], ['first', 'look', 'again', 'look2'])]),
    });
    expect(drawn(r)).toEqual(['0 pm', '1 again', '2 first', '3 look', '2 look2']);
  });

  it("a session the user dispatched from a worker session is under that item's line, and so is one it started", () => {
    const r = order([at('pm'), at('w'), at('sent'), at('kid')], [p], {
      starters: { w: 'pm', kid: 'w' },
      sent: { sent: 'w' },
      work: works([line('j/1', ['w'])]),
    });
    expect(drawn(r)).toEqual(['0 pm', '1 w', '2 sent', '2 kid']);
  });

  it('with its worker session closed, what is left of an item is under the line itself', () => {
    const r = order([at('pm'), at('look'), at('sent')], [p], {
      starters: { w: 'pm', look: 'pm' },
      sent: { sent: 'w' },
      reviews: { look: 'w' },
      work: works([line('j/1', ['w'], ['w', 'look'])]),
    });
    const [l] = r.bodyOf.get('pm')!.lines;
    expect([l.lead, ids(l.under)]).toEqual([undefined, ['look', 'sent']]);
    expect(drawn(r)).toEqual(['0 pm', '2 look', '2 sent']);
    expect(r.parentOf.get('look')).toBe('pm');
  });

  it('the session of an ended item leaves the list, and what it started goes up to the PM', () => {
    const r = order([at('pm'), at('done'), at('kid'), at('w')], [p], {
      starters: { done: 'pm', kid: 'done', w: 'pm' },
      work: works([line('j/2', ['w'])], ['done']),
    });
    expect(drawn(r)).toEqual(['0 pm', '1 w', '1 kid']);
    expect(ids(r.bodyOf.get('pm')!.rest)).toEqual(['kid']);
    // it is still a session of the workspace: last, and in nobody's count
    expect([...r.offList]).toEqual(['done']);
    expect(ids(r.flat)).toEqual(['pm', 'w', 'kid', 'done']);
    expect(ids(r.listed)).toEqual(['pm', 'w', 'kid']);
    expect(r.projects.flatMap((x) => ids(x.members))).not.toContain('done');
  });

  it('...but not one that stays (`stayingOf`): it is a row of the PM like any other', () => {
    const crashed = order([at('pm'), at('done')], [p], { starters: { done: 'pm' }, work: works([], ['done']), needing: ['done'] });
    expect(drawn(crashed)).toEqual(['0 pm', '1 done']);
    expect(crashed.flat).toBe(crashed.listed);
    const pinned = order([at('pm'), at('done')], [p], { starters: { done: 'pm' }, work: works([], ['done']), pins: ['done'] });
    expect(drawn(pinned)).toEqual(['0 pm', '1 done']);
  });

  it('a review still at work when its item was cancelled goes up to the PM, and leaves when it stops', () => {
    const given = (status: string) =>
      order([at('pm'), at('w'), { ...at('look'), status }], [p], {
        starters: { w: 'pm', look: 'pm' },
        reviews: { look: 'w' },
        work: works([], ['w', 'look']),
      });
    expect(drawn(given('working'))).toEqual(['0 pm', '1 look']);
    expect(drawn(given('idle'))).toEqual(['0 pm']);
  });

  it('a closed PM: its sessions are the plain ones they would be without it, and none is dropped', () => {
    const r = order([at('w'), at('done'), at('look')], [p], {
      starters: { w: 'pm', done: 'pm', look: 'pm' },
      reviews: { look: 'w' },
      work: works([line('j/1', ['w'], ['w', 'look'])], ['done']),
    });
    expect(r.offList.size).toBe(0);
    expect(drawn(r)).toEqual(['0 w', '1 look', '0 done']);
  });

  it('a pinned worker session comes before the other lines', () => {
    const r = order([at('pm'), at('w1'), at('w2')], [p], {
      work: works([line('j/1', ['w1']), line('j/2', ['w2'])]),
      pins: ['w2'],
    });
    expect(drawn(r)).toEqual(['0 pm', '1 w2', '1 w1']);
  });
});

describe('the folder a session works in (#1616)', () => {
  it('workFolderOf: the work folder, else the start folder', () => {
    expect(workFolderOf({ folder: REPO, workFolder: WT1 })).toBe(WT1);
    expect(workFolderOf({ folder: REPO })).toBe(REPO);
    expect(workFolderOf({})).toBeUndefined();
  });
});
