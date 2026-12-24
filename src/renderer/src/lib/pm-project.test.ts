// @vitest-environment jsdom
// Which project + PM starts at (issue 2193): the rules in their order.
import { describe, expect, it } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { RailProject } from '../model/types';
import { newPmFolder, projectClicked, type SessionPlace, type WhereNow } from './pm-project';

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

describe('the folder the top + PM starts at', () => {
  const where = (over: Partial<WhereNow>): string | undefined =>
    newPmFolder({ projects: BOTH, sessions: SESSIONS, activeCard: null, ...over });

  it.each<[string, Partial<WhereNow>, string | undefined]>([
    ['the project clicked, before the session in front', { clicked: 'web', activeCard: 'in-app' }, '/web'],
    ['the session in front, when nothing was clicked', { activeCard: 'in-web' }, '/web'],
    ['its project’s own folder, not the worktree it is in', { activeCard: 'in-app' }, '/app'],
    ['the session in front, when the project clicked is closed', { clicked: 'gone', activeCard: 'in-app' }, '/app'],
    ['none of several, when nothing points at one', {}, undefined],
    ['none of several, for a session in no project', { activeCard: 'loose' }, undefined],
    ['none of several, when the project clicked is closed', { clicked: 'gone' }, undefined],
    ['the only one there is', { projects: [project('app')] }, '/app'],
    ['the only one there is, also for a session outside it', { projects: [project('app')], activeCard: 'loose' }, '/app'],
    ['with no projects, the folder of the session in front', { projects: [], activeCard: 'loose' }, '/loose'],
    ['with nothing at all, nothing', { projects: [], sessions: [] }, undefined],
  ])('%s', (_what, over, folder) => {
    expect(where(over)).toBe(folder);
  });
});

describe('what a click in the list says', () => {
  const at = (html: string): string | null | undefined => {
    document.body.innerHTML = html;
    return projectClicked(document.querySelector('[data-here]')!, BOTH, SESSIONS);
  };
  const row = (id: string): string => `<div class="rail-row"><button data-rail-open="${id}"></button><i data-here></i></div>`;

  it.each<[string, string, string | null | undefined]>([
    ['a project’s header', '<div data-project-card="app"><div data-project-header data-here></div></div>', 'app'],
    ['a worktree box in it', '<div data-project-card="web"><div data-project-worktree="/web"><b data-here></b></div></div>', 'web'],
    ['a session row in it', `<div data-project-card="web">${row('in-web')}</div>`, 'web'],
    ['a row that works in another project than the one it is drawn in', `<div data-project-card="app">${row('in-web')}</div>`, 'web'],
    ['a session in no project', row('loose'), null],
    ['a group', '<div data-group-kind="group"><div class="rail-head" data-here></div></div>', null],
    ['a heading over several projects', '<div data-project-group="g"><div data-here></div></div>', null],
    ['the empty part of the list', '<div data-here></div>', undefined],
  ])('%s', (_what, html, said) => {
    expect(at(html)).toBe(said);
  });
});
