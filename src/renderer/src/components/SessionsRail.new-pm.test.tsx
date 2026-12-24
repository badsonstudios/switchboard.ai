// @vitest-environment jsdom
// + PM on each project, and what a click in the list says about the project the
// user means (issue 2193). The rules themselves are `lib/pm-project.test.ts`;
// this is the mounted list: which press reaches which handler, and that the new
// button is a button and nothing else. Its room at each width is
// `e2e/pm-project.spec.ts`'s, which has a layout.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { Clicked } from '../lib/pm-project';
import { NO_ORDER } from '../lib/rail-order';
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
const newPm = vi.fn<(id: string) => void>();
const noop = (): void => {};

async function mount(withPm = true): Promise<void> {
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
          ...(withPm ? { newPm } : {}),
        }}
      />
    );
  });
}
const card = (id: string): HTMLElement => host.querySelector<HTMLElement>(`[data-project-card="${id}"]`)!;
const button = (id: string): HTMLButtonElement => card(id).querySelector<HTMLButtonElement>('[data-project-new-pm]')!;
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

describe('+ PM on a project', () => {
  it('is a button that says which project, and asks for that one', async () => {
    await mount();
    expect(button('ash').tagName).toBe('BUTTON');
    expect(button('ash').getAttribute('aria-label')).toBe('Start a PM session in Ashenfall');
    expect(button('sb').getAttribute('aria-label')).toBe('Start a PM session in Switchboard.ai');
    await press(button('ash'));
    expect(newPm.mock.calls).toEqual([['ash']]);
  });

  it('pressing it does not fold the project, and it cannot be dragged by', async () => {
    await mount();
    const fold = (): string | null => card('ash').querySelector('[data-project-toggle]')!.getAttribute('aria-expanded');
    await press(button('ash'));
    expect(fold()).toBe('true');
    const drag = new Event('dragstart', { bubbles: true, cancelable: true });
    const header = vi.fn();
    card('ash').querySelector('[data-project-header]')!.parentElement!.addEventListener('dragstart', header);
    await act(async () => void button('ash').dispatchEvent(drag));
    expect(drag.defaultPrevented).toBe(true);
    // the header beside it does fold, so the check above means something
    await press(card('ash').querySelector('[data-project-header]')!);
    expect(fold()).toBe('false');
    // folded, the button is still there
    expect(button('ash')).not.toBeNull();
  });

  it('is in the project’s ⋯ menu too', async () => {
    await mount();
    await press(card('sb').querySelector('[data-project-menu]')!);
    const items = [...document.querySelectorAll<HTMLElement>('[data-testid="project-menu"] [role="menuitem"]')];
    const item = items.find((i) => i.textContent?.includes('New PM session…'))!;
    expect(items.indexOf(item)).toBe(1);
    await press(item);
    expect(newPm.mock.calls).toEqual([['sb']]);
  });

  it.each([
    [286, 'beside the name'],
    [240, 'under it'],
    [200, 'under it'],
  ])('at %i px it is %s', async (width, where) => {
    uiSet('railWidth', width);
    await mount();
    const counts = card('ash').querySelector('[data-project-header]')!.lastElementChild!;
    expect(counts.contains(button('ash'))).toBe(where === 'under it');
    expect(card('ash').querySelectorAll('[data-project-new-pm]')).toHaveLength(1);
  });

  it('is not there without PM sessions', async () => {
    await mount(false);
    expect(host.querySelector('[data-project-new-pm]')).toBeNull();
    await press(card('sb').querySelector('[data-project-menu]')!);
    expect(document.querySelector('[data-testid="project-menu"]')!.textContent).not.toContain('New PM session');
  });
});

describe('the project clicked in the list', () => {
  it.each<[string, () => Element, Clicked]>([
    ['a project’s header', () => card('ash').querySelector('[data-project-header]')!, { project: 'ash' }],
    // what Enter on it does: its own handler stops the click
    ['the header’s own button', () => card('ash').querySelector('[data-project-toggle]')!, { project: 'ash' }],
    ['a worktree box', () => card('sb').querySelector('[data-worktree-head]')!, { project: 'sb' }],
    ['its own button', () => card('sb').querySelector('[data-worktree-toggle]')!, { project: 'sb' }],
    ['a session row in it', () => host.querySelector('[data-rail-open="two"]')!, { session: 'two' }],
    ['a session in a group of the user’s', () => host.querySelector('[data-rail-open="own"]')!, { session: 'own' }],
    ['that group', () => host.querySelector('[data-rail-group-toggle="g"]')!, null],
  ])('%s', async (_what, el, said) => {
    await mount();
    await press(el());
    expect(clicked.mock.calls).toEqual([[said]]);
  });

  it.each<[string, () => Element]>([
    ['a row’s ✕', () => host.querySelector('[data-rail-open="two"]')!.closest('.rail-row')!.querySelector('[aria-label="Close session"]')!],
    ['a project’s + PM', () => button('ash')],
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
