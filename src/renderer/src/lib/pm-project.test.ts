// @vitest-environment jsdom
// Which project + PM starts at (issue 2193), and Ctrl+Shift+N (issue 2237): the
// rules in their order.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { RailProject } from '../model/types';
import { newPmFolder, newWorktreeProject, placeClicked, useLastClicked, type Clicked, type SessionPlace, type WhereNow } from './pm-project';

const project = (id: string): RailProject => ({
  id,
  name: id,
  color: GROUP_PALETTE[0],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: null,
});
const BOTH = [project('app'), project('web')];
const SESSIONS: SessionPlace[] = [
  { id: 'in-app', folder: '/app/wt', repoKey: '/app/.git' },
  { id: 'in-web', folder: '/web', repoKey: '/web/.git' },
  { id: 'loose', folder: '/loose' },
];

describe('the folder the top + PM starts at, and the project Ctrl+Shift+N does', () => {
  const now = (over: Partial<WhereNow>): WhereNow => ({ projects: BOTH, sessions: SESSIONS, activeCard: null, ...over });

  it.each<[string, Partial<WhereNow>, string | undefined]>([
    ['the project clicked, before the session in front', { clicked: { project: 'web' }, activeCard: 'in-app' }, '/web'],
    ['the project of the session clicked, before the session in front', { clicked: { session: 'in-web' }, activeCard: 'in-app' }, '/web'],
    ['the session in front, when nothing was clicked', { activeCard: 'in-web' }, '/web'],
    ['its project’s own folder, not the worktree it is in', { activeCard: 'in-app' }, '/app'],
    ['the session in front, when the project clicked is closed', { clicked: { project: 'gone' }, activeCard: 'in-app' }, '/app'],
    ['the session in front, when the session clicked is closed', { clicked: { session: 'gone' }, activeCard: 'in-app' }, '/app'],
    ['none of several, when nothing points at one', {}, undefined],
    ['the own folder of a session in no project, in front', { activeCard: 'loose' }, '/loose'],
    ['the own folder of a session in no project, clicked', { clicked: { session: 'loose' }, activeCard: 'in-app' }, '/loose'],
    ['none of several, when the project clicked is closed', { clicked: { project: 'gone' } }, undefined],
    ['the only one there is', { projects: [project('app')] }, '/app'],
    ['not the only one there is, when a session outside it is in front', { projects: [project('app')], activeCard: 'loose' }, '/loose'],
    ['not the only one there is, when a session outside it was clicked', { projects: [project('app')], clicked: { session: 'loose' } }, '/loose'],
    ['with no projects, the folder of the session in front', { projects: [], activeCard: 'loose' }, '/loose'],
    ['with nothing at all, nothing', { projects: [], sessions: [] }, undefined],
  ])('%s', (_what, over, folder) => {
    expect(newPmFolder(now(over))).toBe(folder);
    // the same project; and where + PM says "a folder in no project" or "none",
    // there is no project to make a worktree in, unless there is only one
    const { projects } = now(over);
    const same = projects.find((p) => p.primaryPath === folder) ?? (projects.length === 1 ? projects[0] : undefined);
    expect(newWorktreeProject(now(over))).toBe(same);
  });

  it.each<[string, Partial<WhereNow>, string | undefined]>([
    ['not the first of several, when nothing points at one', {}, undefined],
    ['not the first of several, for a session in no project', { activeCard: 'loose' }, undefined],
    ['the project clicked, with no session in front', { clicked: { project: 'web' } }, 'web'],
    ['the project clicked, before the session in front', { clicked: { project: 'web' }, activeCard: 'in-app' }, 'web'],
    ['the only one there is, also for a session outside it', { projects: [project('app')], activeCard: 'loose' }, 'app'],
  ])('Ctrl+Shift+N: %s', (_what, over, id) => {
    expect(newWorktreeProject(now(over))?.id).toBe(id);
  });
});

describe('what a click in the list says', () => {
  const at = (html: string): Clicked | undefined => {
    document.body.innerHTML = html;
    return placeClicked(document.querySelector('[data-here]')!);
  };
  const row = (id: string): string => `<div class="rail-row"><button data-rail-open="${id}"></button><i data-here></i></div>`;

  it.each<[string, string, Clicked | undefined]>([
    ['a project’s header', '<div data-project-card="app"><div data-project-header data-here></div></div>', { project: 'app' }],
    ['a worktree box in it', '<div data-project-card="web"><div data-project-worktree="/web"><b data-here></b></div></div>', { project: 'web' }],
    ['a session row in it', `<div data-project-card="web">${row('in-web')}</div>`, { session: 'in-web' }],
    ['a session in no project', row('loose'), { session: 'loose' }],
    ['a button on a row, such as its ✕', '<div class="rail-row"><button data-rail-open="loose"></button><button data-here></button></div>', undefined],
    ['a button on a project’s header, such as its + PM', '<div data-project-card="app"><div data-project-header><button data-here></button></div></div>', undefined],
    ['the name being typed there', '<div data-project-card="app"><div data-project-header><input data-here></div></div>', undefined],
    ['a button on a group', '<div data-group-kind="group"><button data-here></button></div>', undefined],
    ['a group', '<div data-group-kind="group"><div class="rail-head" data-here></div></div>', null],
    ['a heading over several projects', '<div data-project-group="g"><div data-here></div></div>', null],
    ['the empty part of the list', '<div data-here></div>', undefined],
  ])('%s', (_what, html, said) => {
    expect(at(html)).toEqual(said);
  });
});

describe('the last click and the session in front', () => {
  it('whichever came last: a switch of the session takes back an earlier click, and a later click counts again', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let last!: ReturnType<typeof useLastClicked>;
    const Probe = (props: { active: string | null }): null => {
      last = useLastClicked(props.active);
      return null;
    };
    const root = createRoot(document.createElement('div'));
    const show = (active: string | null): Promise<void> => act(async () => root.render(React.createElement(Probe, { active })));
    const folder = (activeCard: string | null): string | undefined =>
      newPmFolder({ projects: BOTH, sessions: SESSIONS, activeCard, clicked: last.read() });

    await show('in-app');
    last.note({ project: 'web' });
    await show('in-app');
    expect(folder('in-app')).toBe('/web');
    // its tab, Ctrl+Space, a notification, the board: all of them end here
    await show('in-web');
    last.note({ project: 'app' });
    expect(folder('in-web')).toBe('/app');
    await show('loose');
    expect(folder('loose')).toBe('/loose');
    // back at the session that was in front when the project was clicked
    await show('in-web');
    expect(folder('in-web')).toBe('/web');
    // nothing in front, as with a file open, is no session gone to
    last.note({ project: 'app' });
    await show(null);
    expect(folder(null)).toBe('/app');
    await act(async () => root.unmount());
  });
});
