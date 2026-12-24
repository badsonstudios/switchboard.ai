// @vitest-environment jsdom
// "+ session" lives in the Sessions list, with the other "+" buttons (#1163).
//
// It used to sit in a bar of its own above the workspace. The owner asked for
// the bar to go and the button to move here, where the one on the strip across
// the top already is: one place to look, in either placement.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionsRail } from './SessionsRail';
import { uiDelete } from '../lib/ui-state';
import { NO_ORDER } from '../lib/rail-order';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};

/** the + PM presses (issue 2143); `null` = the list was not told how */
let pmPresses: number | null = null;
/** whether the list was told how to open a project */
let withProjects = false;

async function mountRail(onNewSession?: () => void, groupsMade: string[] = []): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <SessionsRail
        sessions={[]}
        groups={[]}
        needing={new Set<string>()}
        palette={['var(--status-working)']}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onCreateGroup={(name) => groupsMade.push(name)}
        {...(onNewSession ? { onNewSession } : {})}
        {...(pmPresses === null ? {} : { onNewPm: () => void (pmPresses = (pmPresses ?? 0) + 1) })}
        {...(withProjects
          ? {
              projectActions: {
                open: noop,
                newSessionIn: noop,
                rename: noop,
                recolor: noop,
                setHidden: noop,
                remove: noop,
                move: noop,
              },
            }
          : {})}
        onRenameGroup={noop}
        onRecolorGroup={noop}
        onDeleteGroup={noop}
        onOpenInGroup={noop}
        onMoveToGroup={noop}
        pinned={new Set()}
        onTogglePin={noop}
        manualOrder={NO_ORDER}
        onReorder={noop}
      />
    );
  });
  return host;
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  pmPresses = null;
  withProjects = false;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete(['railCollapsed', 'railWidth']);
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

// Dan's order (issue 2193). It is the order in the page, so that Tab and a
// screen reader go through them as the eye does.
describe('the "+" buttons at the top of the list', () => {
  const [project, pm, session, group] = ['projects.open', 'pmJob.add', 'rail.addSession', 'rail.addGroup'];

  it.each<[string, { projects: boolean; pm: boolean; session: boolean }, string[]]>([
    ['all four: project, PM, session, group', { projects: true, pm: true, session: true }, [project, pm, session, group]],
    ['without PM sessions', { projects: true, pm: false, session: true }, [project, session, group]],
    ['without projects', { projects: false, pm: true, session: true }, [pm, session, group]],
    ['without "+ session"', { projects: true, pm: true, session: false }, [project, pm, group]],
    ['"+ group" alone', { projects: false, pm: false, session: false }, [group]],
  ])('%s', async (_what, has, order) => {
    withProjects = has.projects;
    pmPresses = has.pm ? 0 : null;
    const host = await mountRail(has.session ? noop : undefined);
    const buttons = Array.from(host.querySelector('[data-rail-add-buttons]')!.children) as HTMLElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(order.map((k) => i18next.t(k)));
    // nothing puts them in another order on screen, or for the keyboard
    expect(buttons.map((b) => [b.tagName, b.style.order, b.getAttribute('tabindex')])).toEqual(order.map(() => ['BUTTON', '', null]));
  });
});

describe('"+ session" in the Sessions list (issue 1163)', () => {
  it('sits straight before "+ group", and opens a session', async () => {
    let opened = 0;
    const host = await mountRail(() => opened++);
    const add = host.querySelector<HTMLElement>('[data-rail-add-session]')!;
    expect(add.textContent).toBe(i18next.t('rail.addSession'));
    expect(add.nextElementSibling?.textContent).toBe(i18next.t('rail.addGroup'));
    await act(async () => add.click());
    expect(opened).toBe(1);
  });

  it('is there with no sessions at all — that is when you need it most', async () => {
    const host = await mountRail(noop);
    expect(host.textContent).toContain(i18next.t('rail.empty'));
    expect(host.querySelector('[data-rail-add-session]')).not.toBeNull();
  });

  it('does not make a group, and "+ group" does not open a session', async () => {
    let opened = 0;
    const groups: string[] = [];
    const host = await mountRail(() => opened++, groups);
    await act(async () => host.querySelector<HTMLElement>('[data-rail-add-session]')!.click());
    expect(groups).toEqual([]);
    // "+ group" by its words: the list's ⋯ above it wears the same class
    // (issue 1761 moved it first, onto the line with the list's name)
    const addGroup = Array.from(host.querySelectorAll<HTMLElement>('.rail-add-group')).find(
      (b) => b.textContent === i18next.t('rail.addGroup')
    )!;
    await act(async () => addGroup.click());
    expect(groups).toEqual([i18next.t('rail.newGroup')]);
    expect(opened).toBe(1);
  });

  it('is not drawn for a list that was not told how to open one', async () => {
    const host = await mountRail();
    expect(host.querySelector('[data-rail-add-session]')).toBeNull();
  });
});

describe('"+ PM" in the Sessions list (issue 2143)', () => {
  it('opens the job form', async () => {
    pmPresses = 0;
    const host = await mountRail(noop);
    await act(async () => host.querySelector<HTMLElement>('[data-rail-add-pm]')!.click());
    expect(pmPresses).toBe(1);
  });

  it('is not drawn for a list that was not told how to open one', async () => {
    const host = await mountRail(noop);
    expect(host.querySelector('[data-rail-add-pm]')).toBeNull();
  });
});
