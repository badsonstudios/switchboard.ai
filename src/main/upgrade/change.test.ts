// Every row of the table in DESIGN 5.40 part J has its test here, by the row's
// own words (issues 2260 and 2356); the ones for 0.9.0 are in `give-back.test.ts`. The state is what the store's own reader makes of an
// invented 0.8.167 file, and what comes out is read back by it too.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { currentJobs, type PmRecord } from '../../shared/pm';
import { draftKeyOf, MAX_DRAFT_CHARS } from '../../shared/composer-draft-keys';
import type { UpgradeSummary } from '../../shared/upgrade';
import { WorkspaceStore, type PersistedSession, type WorkspaceState } from '../workspace/store';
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
  repos: Record<string, RepoLook> = {}
): Done {
  const body = JSON.stringify(raw);
  const at167 = path.join(dir, 'workspace.json');
  fs.writeFileSync(at167, body);
  const state = new WorkspaceStore(at167).load();
  let made = 0;
  const done = upgradeState(
    state,
    new Map(Object.entries(repos)),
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

const pmsOf = (d: Done, id: string): readonly string[] | undefined => d.next.projects.find((p) => p.id === id)?.pms;

describe("a project's one PM session", () => {
  const raw = file({
    projects: [project('shop')],
    sessions: [card('pm', '/work/shop', { pm: true, note: { text: 'mine', at: at(4) } })],
    pmRecords: [record('pm', { job: job('j', { items: [item('7')] }), past: [finished('old', 1)] })],
  });

  it("is that project's PM, keeps its conversation, and its job is on its board", () => {
    const d = upgrade(raw);
    expect(pmsOf(d, 'shop')).toEqual(['pm']);
    expect(d.session('pm')).toMatchObject({ pm: true, nativeSessionId: 'native-pm', identity: { title: 'Session pm' }, note: { text: 'mine' } });
    expect(currentJobs(d.board('pm')).map((j) => j.id)).toEqual(['j']);
    expect(d.counts).toEqual({ pms: 1, jobsOpen: 1, jobsPast: 1 });
  });

  it('is told nothing', () => {
    expect(upgrade(raw).box('pm')).toBe('');
  });
});

describe('a project with no PM session', () => {
  it('gets one that nobody has written to: a card, and no conversation', () => {
    const d = upgrade(file({ projects: [project('shop')], sessions: [card('a', '/work/shop')] }));
    const pm = d.session(pmsOf(d, 'shop')![0]);
    expect(pm).toMatchObject({ pm: true, identity: { title: 'PM: Shop', folder: '/work/shop', providerId: 'claude-code' } });
    expect(pm.nativeSessionId).toBeUndefined();
    expect(d.counts).toEqual({ pmsNew: 1 });
  });
});

describe('two or more PM sessions in one project', () => {
  const three = (more: Record<string, unknown> = {}): Record<string, unknown> =>
    file({
      projects: [project('shop'), project('blog')],
      sessions: [
        card('first', '/work/shop', { pm: true }),
        card('second', '/work/shop', { pm: true, keptNews: [{ cardId: 'k', name: 'Closed', reported: 'done', untold: 'News.' }] }),
        card('third', '/work/shop/deep', { pm: true }),
        card('other', '/work/blog', { pm: true }),
        card('w1', '/work/shop', { startedBy: startedBy('first') }),
        card('w2', '/work/shop', { startedBy: startedBy('second', { reported: 'done', untold: 'All of it is in.' }) }),
        card('r2', '/work/shop', { startedBy: startedBy('second') }),
      ],
      pmRecords: [
        record('first', { job: job('one', { atOnce: 2, items: [item('12', { sessions: [worker('w1')] })] }), past: [finished('p1', 5), finished('p3', 20)] }),
        record('second', {
          job: job('two', { startedAt: at(9), atOnce: 4, turn: true, state: 'paused', paused: { why: 'user', at: at(12) }, items: [item('12', { sessions: [worker('w2'), worker('r2', 'review')] })] }),
          past: [finished('p2', 10)],
        }),
      ],
      ...more,
    });

  it('are all PMs of it, each with its own jobs, finished jobs, number at once and pause: nothing about them changes', () => {
    const raw = three();
    const d = upgrade(raw);
    expect(pmsOf(d, 'shop')).toEqual(['first', 'second', 'third']);
    expect(pmsOf(d, 'blog')).toEqual(['other']);
    const before = new WorkspaceStore(path.join(dir, 'workspace.json')).load();
    expect(d.next.pmRecords).toEqual(before.pmRecords);
    expect(d.next.sessions).toEqual(before.sessions);
    expect(d.next.ui).toEqual({});
    expect(d.counts).toEqual({ pms: 4, jobsOpen: 1, jobsPaused: 1, jobsPast: 3 });
  });

  it('stand in the order the list had them in, and the ones nobody moved behind those', () => {
    const ui = { railOrder: { 'project:shop:/work/shop': ['third', 'w1', 'first'], 'project:blog:/work/blog': ['other', 'second'] } };
    expect(pmsOf(upgrade(three({ ui })), 'shop')).toEqual(['third', 'first', 'second']);
    // the worktree the user had put on top comes first
    const order = { 'project:shop:/work/shop': ['first'], 'project:shop:/work/shop/deep': ['third'], 'project:shop:/work/gone': ['second'] };
    const d = upgrade(three({ projects: [project('shop', { worktreeOrder: ['/work/shop/deep'] })], ui: { railOrder: order } }));
    expect(pmsOf(d, 'shop')).toEqual(['third', 'first', 'second']);
  });

  it('one that a PM had started is a PM still, and reports to nobody', () => {
    const d = upgrade(three({ sessions: [card('first', '/work/shop', { pm: true }), card('second', '/work/shop', { pm: true, startedBy: startedBy('first', { reported: 'done', untold: 'I am ready.' }) })] }));
    expect(pmsOf(d, 'shop')).toEqual(['first', 'second']);
    expect(d.session('second').startedBy).toBeUndefined();
    expect(d.box('first')).toContain('I am ready.');
  });

  it('one on another AI is a PM still, and when there is no other, one on Claude is beside it. That one stands first', () => {
    const codex = (id: string): Record<string, unknown> => {
      const c = card(id, '/work/shop', { pm: true });
      (c.identity as { providerId: string }).providerId = 'codex';
      return c;
    };
    const only = upgrade(file({ projects: [project('shop')], sessions: [codex('x')], pmRecords: [record('x', { job: job('one') })] }));
    expect(pmsOf(only, 'shop')).toEqual(['new-1', 'x']);
    expect(only.session('new-1')).toMatchObject({ pm: true, identity: { title: 'PM: Shop', providerId: 'claude-code' } });
    expect(currentJobs(only.board('x')).map((j) => j.id)).toEqual(['one']);
    expect(only.counts).toEqual({ pms: 1, pmsOtherAi: 1, jobsOpen: 1 });
    const both = upgrade(file({ projects: [project('shop')], sessions: [codex('x'), card('y', '/work/shop', { pm: true })] }));
    expect(pmsOf(both, 'shop')).toEqual(['y', 'x']);
    expect(both.counts).toEqual({ pms: 2 });
  });
});

describe('a PM session outside any project', () => {
  const raw = file({
    sessions: [card('x', '/work/site/docs', { pm: true }), card('y', '/work/site', { pm: true })],
    pmRecords: [record('x', { job: job('j', { project: undefined, folder: '/work/site/docs' }) })],
  });
  const repo: RepoLook = { kind: 'repo', commonDir: '/work/site/.git', primaryPath: '/work/site' };

  it("its repository is a project, once, and it is that project's PM", () => {
    const d = upgrade(raw, { x: repo, y: repo });
    expect(d.next.projects).toHaveLength(1);
    expect(d.next.projects[0]).toMatchObject({ name: 'site', primaryPath: '/work/site', commonDir: '/work/site/.git', pms: ['x', 'y'] });
    expect(d.counts).toEqual({ projectsOpened: 1, pms: 2, jobsOpen: 1 });
  });

  it('a worktree of a project that git alone knows of is in that project', () => {
    const d = upgrade(
      file({ projects: [project('shop')], sessions: [card('x', '/elsewhere/shop-2', { pm: true })] }),
      { x: { kind: 'repo', commonDir: '/work/shop/.git', primaryPath: '/work/shop' } }
    );
    expect(d.next.projects.map((p) => p.pms)).toEqual([['x']]);
  });

  it('whose folder cannot be read is left as it was, job and all, and counted', () => {
    const d = upgrade(raw, { x: { kind: 'unknown' }, y: repo });
    expect(d.session('x').pm).toBe(true);
    expect(currentJobs(d.board('x')).map((j) => j.id)).toEqual(['j']);
    expect(d.counts).toMatchObject({ pmsLeft: 1 });
  });

  it('in no repository at all: a PM as it was, of no project', () => {
    const d = upgrade(raw, { x: { kind: 'none' }, y: { kind: 'none' } });
    expect([d.session('x').pm, d.session('y').pm]).toEqual([true, true]);
    expect(d.next.projects).toEqual([]);
    expect(d.counts).toEqual({ pmsLeft: 2, jobsOpen: 1 });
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
    expect(d.next.ui).toEqual({ railOrder: { g: ['a'], ungrouped: ['b'] }, railCollapsed: ['pm:a', 'project:shop', 'helpers-open:a'] });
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
      })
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
  expect(d.next).toMatchObject({ version: 6 });
  expect(d.next.upgrade).toBeUndefined();
});
