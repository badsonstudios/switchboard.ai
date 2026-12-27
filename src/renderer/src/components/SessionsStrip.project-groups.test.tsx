// @vitest-environment jsdom
// Issue 1801: a project group takes ONE pill on the strip across the top, and
// its list shows the member projects, each with its own sessions. With no
// groups the strip is one pill per project, as it was.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { SessionsStrip } from './SessionsStrip';
import { RailProject, RailSession } from '../model/types';
import { railOrder } from '../lib/groups';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import { projectGroupFoldKey, type ProjectGroupRecord } from '../../../shared/project-groups';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root;
let host: HTMLElement;
const noop = (): void => {};

const project = (id: string): RailProject => ({
  id,
  name: id.toUpperCase(),
  color: GROUP_PALETTE[1],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [{ path: `/${id}`, primary: true, branch: 'main', head: 'a', detached: false }],
});
const withPm = (id: string): RailProject => ({ ...project(id), pm: `pm-${id}` });
const A = withPm('a');
const B = withPm('b');
const C = withPm('c');
const G: ProjectGroupRecord = { id: 'g1', name: 'Product', color: GROUP_PALETTE[0], projectIds: ['b', 'c'] };

const inProject = (id: string, p: RailProject): RailSession => ({
  id,
  title: id,
  status: 'idle',
  folder: p.primaryPath,
  autoKey: p.primaryPath,
  repoKey: pathKey(p.commonDir),
});
// a project's sessions are its PM and what is under it; the user's own are plain (issue 2256)
const SESSIONS = [inProject('pm-a', A), inProject('pm-b', B), inProject('pm-c', C), inProject('s4', C), inProject('mine', B)];

async function mount(projectGroups: ProjectGroupRecord[]): Promise<void> {
  const projects = [A, B, C];
  const pinned = new Set<string>();
  await act(async () => {
    root.render(
      <SessionsStrip
        shown
        folded={new Set()}
        urgency={new Map()}
        groups={[]}
        projects={projects}
        projectGroups={projectGroups}
        order={railOrder(SESSIONS, [], pinned, undefined, undefined, projects, new Map([['s4', 'pm-c']]))}
        needing={new Set()}
        pinned={pinned}
        onCreateGroup={noop}
        onNewSession={noop}
        onOpenInGroup={noop}
        onFocus={noop}
        onClose={noop}
        onDiff={noop}
        onRename={noop}
        onTogglePin={noop}
        onMoveToGroup={noop}
        onRenameGroup={noop}
        palette={[]}
        onRecolorGroup={noop}
        onDeleteGroup={noop}
        onOpenAll={noop}
        onPlace={noop}
        onReorder={noop}
        onMoveGroup={noop}
      />
    );
  });
}

const keys = (): string[] =>
  Array.from(host.querySelectorAll<HTMLElement>('[data-strip-group]')).map((el) => el.dataset.stripGroup ?? '');

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('project groups on the strip (#1801)', () => {
  it('with no groups: one pill per project, as before', async () => {
    await mount([]);
    expect(keys()).toEqual(['project:a', 'project:b', 'project:c']);
    expect(host.querySelector('[data-strip-list]')).toBeNull();
  });

  it('a group is one pill where its first project stood, counting all its sessions', async () => {
    await mount([G]);
    const key = projectGroupFoldKey('g1');
    expect(keys()).toEqual(['project:a', key]);
    const pill = Array.from(host.querySelectorAll<HTMLElement>('[data-strip-group]')).find(
      (el) => el.dataset.stripGroup === key
    )!;
    expect(pill.textContent).toContain('Product');
    expect(pill.textContent).toContain('3');
  });

  it('its list shows each member project under its own name, with that project’s sessions', async () => {
    await mount([G]);
    const key = projectGroupFoldKey('g1');
    const opener = Array.from(host.querySelectorAll<HTMLElement>('[data-strip-group-open]')).find(
      (el) => el.dataset.stripGroupOpen === key
    )!;
    await act(async () => opener.click());
    const sections = Array.from(host.querySelectorAll<HTMLElement>('[data-strip-list-project]'));
    expect(sections.map((el) => el.dataset.stripListProject)).toEqual(['b', 'c']);
    expect(sections[0].textContent).toContain('B');
    expect(sections[0].textContent).toContain('pm-b');
    expect(sections[0].textContent).not.toContain('mine');
    expect(sections[1].textContent).toContain('pm-c');
    expect(sections[1].textContent).toContain('s4');
    expect(sections[1].textContent).not.toContain('pm-b');
  });
});
