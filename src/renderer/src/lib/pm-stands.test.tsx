// @vitest-environment jsdom
// Whose a session that calls the user is, with several PMs in a project (issue
// 2353): each is counted once, under its PM or as the user's own there, and the
// project is the sum. The counting itself is `shared/pm-board`'s own test.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Job, JobItem } from '../../../shared/pm';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { resetPmRecordsForTest, setPmRecord, usePmStands, useProjectStands, type ProjectStanding } from './pm-records';
import type { PmStands } from '../../../shared/pm-board';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-27T10:00:00.000Z';
const project = (id: string, pms: string[]): RailProject => ({
  id,
  name: id,
  color: GROUP_PALETTE[0],
  commonDir: `C:/${id}/.git`,
  primaryPath: `C:/${id}`,
  hiddenWorktrees: [],
  worktrees: null,
  pms,
});
const s = (id: string, status: string, repo = 'shop', startedBy?: string): RailSession =>
  ({ id, title: id, folder: `C:/${repo}`, repoKey: `c:/${repo}/.git`, status, liveId: `live-${id}`, ...(startedBy ? { startedBy: { cardId: startedBy } } : {}) }) as RailSession;
const item = (id: string, stage: string, worker?: string): JobItem => ({
  id,
  title: id,
  stage,
  history: [{ stage, at: AT }],
  sessions: worker ? [{ cardId: worker, name: worker, at: AT, purpose: 'work' }] : [],
});
const job = (id: string, items: JobItem[], over: Partial<Job> = {}): Job => ({
  id,
  text: id,
  folder: 'C:/shop',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items,
  ...over,
});
const hold = (cardId: string, items: JobItem[], over?: Partial<Job>): void =>
  act(() => setPmRecord({ cardId, record: { cardId, past: [], job: job(`j-${cardId}`, items, over) } }));

const NONE = { needs: 0, crashed: 0, stuck: 0, looping: 0, waiting: 0 };

let root: Root;
let host: HTMLElement;
let of: Record<string, PmStands>;
let sum: ProjectStanding;
let drawn: number;
function Probe(props: { pms: string[] }): React.JSX.Element {
  sum = useProjectStands('shop');
  drawn++;
  return <>{props.pms.map((id) => <One key={id} id={id} />)}</>;
}
function One({ id }: { id: string }): null {
  of[id] = usePmStands(id).stands;
  return null;
}
const draw = (): void => act(() => root.render(<Probe pms={['a', 'b']} />));

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  resetPmRecordsForTest();
  of = {};
  drawn = 0;
  sessionStore.setProjects([project('shop', ['a', 'b']), project('else', ['z'])]);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sessionStore.setProjects([]);
  sessionStore.setSessions([]);
  resetPmRecordsForTest();
});

describe('how the PMs of a project stand', () => {
  it('each PM has its own, the user’s own sessions are in the sum alone, and another project is in none', () => {
    sessionStore.setSessions([
      s('a', 'idle'),
      s('b', 'needs-input'),
      s('wa', 'needs-permission'),
      s('wb', 'working'),
      s('mine', 'needs-input'),
      s('z', 'needs-input', 'else'),
      s('theirs', 'needs-input', 'else'),
    ]);
    hold('a', [item('1', 'Working', 'wa'), item('2', 'Working')]);
    hold('b', [item('1', 'Working', 'wb')]);
    hold('z', [item('1', 'Working')]);
    draw();
    expect(of.a).toEqual({ ...NONE, needs: 1, working: 1, paused: false });
    expect(of.b).toEqual({ ...NONE, needs: 1, working: 1, paused: false });
    expect(sum.stands).toEqual({ ...NONE, needs: 3, working: 2, paused: false, pausedPms: 0 });
    expect(sum.pms.map((p) => [p.cardId, p.calls.map((c) => c.id)])).toEqual([['a', ['wa']], ['b', ['b']]]);
    expect(sum.called.map((c) => [c.call, c.pm, c.cardId, c.row?.item.id])).toEqual([
      ['needs', 'a', 'wa', '1'],
      ['needs', 'b', 'b', undefined],
      ['needs', undefined, 'mine', undefined],
    ]);
  });

  it('a pause of one is said of that one, and the sum counts it', () => {
    sessionStore.setSessions([s('a', 'idle'), s('b', 'working')]);
    hold('a', [item('1', 'Queued')], { state: 'paused' });
    hold('b', []);
    draw();
    expect(of.a).toEqual({ ...NONE, working: 0, paused: true });
    expect(of.b).toEqual({ ...NONE, working: 0, paused: false, word: 'working' });
    expect(sum.stands).toMatchObject({ paused: false, pausedPms: 1 });
  });

  it('another project’s job that moves draws none of this again', () => {
    hold('a', [item('1', 'Working')]);
    draw();
    const before = drawn;
    hold('z', [item('1', 'Working')]);
    expect(drawn).toBe(before);
    hold('a', [item('1', 'Queued')]);
    expect(drawn).toBeGreaterThan(before);
    expect(sum.stands.word).toBe('calm');
  });

  it('a project that is gone has nothing', () => {
    sessionStore.setProjects([]);
    draw();
    expect(sum).toMatchObject({ pms: [], stands: { needs: 0, working: 0, word: 'idle' } });
  });
});
