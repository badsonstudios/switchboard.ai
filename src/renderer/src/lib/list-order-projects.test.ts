// `railOrder` and projects (issues 2256 and 2354): a project's row is a heading,
// its PMs are under it with their running work, and then the user's own sessions
// in it. Projects come first in `flat`, which is what Ctrl+1..9 counts.
import { describe, it, expect } from 'vitest';
import { railOrder, workFolderOf, type ProjectForOrder } from './list-order';
import { NO_PINS } from './pinning';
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
  starters?: Record<string, string>;
  sent?: Record<string, string>;
  reviews?: Record<string, string>;
  pms?: string[];
  pins?: string[];
  work?: Record<string, PmWork>;
  /** needs the user, in the words of the counters */
  needing?: string[];
  /** which project a session is in, as the workspaces have it */
  inProject?: Record<string, string>;
}
const order = (sessions: Sessions, projects: ProjectForOrder[], w: With = {}) => {
  const work = new Map(Object.entries(w.work ?? {}));
  const staying = stayingOf(sessions, work, {
    pinned: new Set(w.pins ?? []),
    calling: new Map((w.needing ?? []).map((id) => [id, 'needs'])),
    background: new Map(),
    held: [],
  });
  return railOrder(
    sessions,
    w.pins ? new Set(w.pins) : NO_PINS,
    undefined,
    w.sent ? new Map(Object.entries(w.sent)) : NO_LINEAGE,
    projects,
    new Map(Object.entries(w.starters ?? {})),
    new Set(w.pms ?? []),
    new Map(Object.entries(w.reviews ?? {})),
    work,
    staying,
    new Map(Object.entries(w.inProject ?? {}))
  );
};
const ids = (list: ReadonlyArray<{ id: string }>): string[] => list.map((s) => s.id);
/** the rows as they are painted, each with its depth in front: "0 pm", "1 w1" */
const drawn = (r: ReturnType<typeof order>): string[] =>
  r.listed.map((s) => `${r.depthOf.get(s.id) ?? 0} ${s.id}`);

describe('railOrder with projects', () => {
  it("the user's own sessions in a project stand under it, after its PM; only what is in none is a plain one", () => {
    const r = order(
      [inRepo('a', REPO), inRepo('b', WT1), inRepo('kid', REPO), inRepo('pm', REPO), { id: 'z', folder: 'C:\\elsewhere' }],
      [project({ pm: 'pm' })],
      { pms: ['pm'], inProject: { a: 'p1', b: 'p1', kid: 'p1', pm: 'p1' }, starters: { kid: 'a' } }
    );
    expect(r.projects).toHaveLength(1);
    expect([ids(r.projects[0].pms), ids(r.projects[0].own)]).toEqual([['pm'], ['a', 'kid', 'b']]);
    expect(ids(r.projects[0].members)).toEqual(['pm', 'a', 'kid', 'b']);
    expect(ids(r.plain)).toEqual(['z']);
    expect(drawn(r)).toEqual(['0 pm', '0 a', '1 kid', '0 b', '0 z']);
  });

  it('one started for another is where that one is, whatever folder it works in', () => {
    const r = order([inRepo('a', REPO), { id: 'kid', folder: 'C:\\elsewhere' }, { id: 'z', folder: 'C:\\elsewhere' }], [project({})], {
      inProject: { a: 'p1' },
      starters: { kid: 'a' },
    });
    expect([ids(r.projects[0].own), ids(r.plain)]).toEqual([['a', 'kid'], ['z']]);
  });

  it('a session in a project the list has no row for is a plain one: nobody is lost', () => {
    const r = order([inRepo('a', REPO)], [], { inProject: { a: 'gone' } });
    expect(ids(r.plain)).toEqual(['a']);
  });

  it('draws projects first in flat, so Ctrl+1..9 counts them first', () => {
    const r = order([{ id: 'z', folder: 'C:\\elsewhere' }, inRepo('b', WT1), inRepo('pm', REPO)], [project({ pm: 'pm' })]);
    expect(ids(r.flat)).toEqual(['pm', 'z', 'b']);
  });

  it("a project's PM is on the project's row and nowhere else, whatever group it was once in", () => {
    const r = order([inRepo('pm', REPO, { groupId: 'g1' }), inRepo('a', REPO, { groupId: 'g1' })], [project({ pm: 'pm' })], { pms: ['pm'] });
    expect(ids(r.projects[0].members)).toEqual(['pm']);
    expect(ids(r.plain)).toEqual(['a']);
    // the app places it: it is no part of the order the user makes
    expect(r.plainIds).toEqual(['a']);
    expect(r.flat).toHaveLength(2);
  });

  it('a project with no PM yet has a row all the same', () => {
    for (const pm of [undefined, 'closed long ago']) {
      const r = order([inRepo('a', REPO)], [project(pm ? { pm } : {})]);
      expect(r.projects.map((p) => [p.id, p.pms, p.members])).toEqual([['p1', [], []]]);
    }
  });

  it("an older version's PM that is no project's stands with the plain sessions, its tree under it", () => {
    const r = order(
      [inRepo('mine', REPO), inRepo('w', WT2), inRepo('old', REPO), inRepo('pm', REPO)],
      [project({ pm: 'pm' })],
      { pms: ['pm', 'old'], starters: { w: 'old' } }
    );
    expect(drawn(r)).toEqual(['0 pm', '0 old', '1 w', '0 mine']);
    expect(ids(r.plain)).toEqual(['old', 'w', 'mine']);
  });

  it('with several PMs the row is the project’s, and each PM has one under it with its own work (issue 2352)', () => {
    const r = order(
      [inRepo('w2', WT2), inRepo('two', REPO), inRepo('mine', REPO), inRepo('w1', WT1), inRepo('one', REPO)],
      [project({ pms: ['one', 'two'], pm: 'old field' })],
      { pms: ['one', 'two'], starters: { w1: 'one', w2: 'two' } }
    );
    expect(ids(r.projects[0].pms)).toEqual(['one', 'two']);
    expect(drawn(r)).toEqual(['0 one', '1 w1', '0 two', '1 w2', '0 mine']);
    expect(ids(r.plain)).toEqual(['mine']);
    // counted, once each, in the order they are drawn
    expect(ids(r.flat)).toEqual(['one', 'w1', 'two', 'w2', 'mine']);
  });

  it('one of several that is not in the list yet does not make the other the project’s row', () => {
    const r = order([inRepo('one', REPO)], [project({ pms: ['one', 'two'] })], { pms: ['one'] });
    expect(ids(r.projects[0].pms)).toEqual(['one']);
  });

  it('draws one row for two records of the same repo (the first wins), and nobody is lost', () => {
    const r = order(
      [inRepo('pm', REPO), inRepo('pm2', REPO)],
      [project({ pm: 'pm' }), project({ id: 'p2', pm: 'pm2' })]
    );
    expect(r.projects.map((p) => p.id)).toEqual(['p1']);
    expect(ids(r.plain)).toEqual(['pm2']);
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
