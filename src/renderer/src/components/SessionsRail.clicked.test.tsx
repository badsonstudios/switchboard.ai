// @vitest-environment jsdom
// What a click in the list says about the project the user means, for
// Ctrl+Shift+N (issue 2237). The rules themselves are `lib/clicked-place.test.ts`;
// this is the mounted list: which press reaches the handler.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { Clicked } from '../lib/clicked-place';
import { NO_ORDER } from '../lib/rail-order';
import { worktreesKey } from '../lib/rail-collapse';
import { uiDelete, uiSet } from '../lib/ui-state';
import type { RailProject, RailSession } from '../model/types';
import { SessionsRail } from './SessionsRail';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const project = (id: string, name: string): RailProject => ({
  id,
  name,
  color: GROUP_PALETTE[0],
  commonDir: `/${id}/.git`,
  primaryPath: `/${id}`,
  hiddenWorktrees: [],
  worktrees: [{ path: `/${id}`, primary: true, branch: 'main', head: 'a', detached: false }],
});
const PROJECTS = [project('sb', 'Switchboard.ai'), project('ash', 'Ashenfall')];
const SESSIONS: RailSession[] = [
  { id: 'one', title: 'One', folder: '/sb', autoKey: '/sb', repoKey: '/sb/.git', status: 'idle' },
  { id: 'two', title: 'Two', folder: '/ash', autoKey: '/ash', repoKey: '/ash/.git', status: 'idle' },
  { id: 'own', title: 'Own', folder: '/x', groupId: 'g', status: 'idle' },
];

let host: HTMLDivElement;
let root: Root;
const clicked = vi.fn<(what: Clicked) => void>();
const noop = (): void => {};

async function mount(): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={SESSIONS}
        groups={[{ id: 'g', name: 'Mine', color: GROUP_PALETTE[1] }]}
        needing={new Set()}
        palette={[...GROUP_PALETTE]}
        pinned={new Set()}
        manualOrder={NO_ORDER}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onCreateGroup={noop}
        onRenameGroup={noop}
        onRecolorGroup={noop}
        onDeleteGroup={noop}
        onOpenInGroup={noop}
        onMoveToGroup={noop}
        onTogglePin={noop}
        onPlaceClicked={clicked}
        projects={PROJECTS}
        projectActions={{
          open: noop,
          newSessionIn: noop,
          rename: noop,
          recolor: noop,
          setHidden: noop,
          remove: noop,
          move: noop,
          newWorktree: noop,
        }}
      />
    );
  });
}
const card = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-project-card="${id}"]`)!;
const press = (el: Element): Promise<void> => act(async () => (el as HTMLElement).click());

beforeAll(async () => initI18nForTests());
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  uiDelete(['railCollapsed', 'railWidth']);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('a job is given in the chat (issue 2254)', () => {
  it('there is no + PM at the top, on a project or in its ⋯ menu', async () => {
    await mount();
    expect(host.querySelectorAll('[data-rail-add-pm], [data-project-new-pm]')).toHaveLength(0);
    await press(card('sb').querySelector('[data-project-menu]')!);
    expect(document.querySelector('[data-testid="project-menu"]')!.textContent).not.toMatch(/PM/);
  });
});

describe('the project clicked in the list', () => {
  it.each<[string, () => Element, Clicked]>([
    ['a project’s header', () => card('ash').querySelector('[data-project-header]')!, { project: 'ash' }],
    // what Enter on it does: its own handler stops the click
    ['the header’s own button', () => card('ash').querySelector('[data-project-toggle]')!, { project: 'ash' }],
    ['a worktree of it', () => card('sb').querySelector('[data-worktree-head]')!, { project: 'sb' }],
    ['a plain session', () => host.querySelector('[data-rail-open="two"]')!, { session: 'two' }],
    ['a session in a group of the user’s', () => host.querySelector('[data-rail-open="own"]')!, { session: 'own' }],
    ['that group', () => host.querySelector('[data-rail-group-toggle="g"]')!, null],
  ])('%s', async (_what, el, said) => {
    // its worktrees are folded away until asked for (issue 2256)
    uiSet('railCollapsed', [worktreesKey('sb')]);
    await mount();
    await press(el());
    expect(clicked.mock.calls).toEqual([[said]]);
  });

  it.each<[string, () => Element]>([
    ['a row’s ✕', () => host.querySelector('[data-rail-open="two"]')!.closest('.rail-row')!.querySelector('[aria-label="Close session"]')!],
    ['a project’s ⋯', () => card('ash').querySelector('[data-project-menu]')!],
  ])('is not what a press on %s says', async (_what, el) => {
    await mount();
    await press(el());
    expect(clicked).not.toHaveBeenCalled();
  });

  it('says nothing for the heading over all the projects', async () => {
    await mount();
    await press(host.querySelector('[data-projects-toggle]')!);
    expect(clicked).not.toHaveBeenCalled();
  });
});
