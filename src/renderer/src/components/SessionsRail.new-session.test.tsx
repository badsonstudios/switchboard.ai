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

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};

/** whether the list was told how to open a project */
let withProjects = false;

async function mountRail(onNewSession?: () => void): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <SessionsRail
        sessions={[]}
        needing={new Set<string>()}
        palette={['var(--status-working)']}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        {...(onNewSession ? { onNewSession } : {})}
        {...(withProjects
          ? {
              projectActions: {
                open: noop,
                rename: noop,
                recolor: noop,
                remove: noop,
                move: noop,
              },
            }
          : {})}
        pinned={new Set()}
        onTogglePin={noop}
        plainOrder={[]}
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

// Dan's order (issue 2193), without the + PM that was between the first two:
// every project has its PM (issue 2254). It is the order in the page, so that Tab and a
// screen reader go through them as the eye does.
describe('the "+" buttons at the top of the list', () => {
  const [project, session] = ['projects.open', 'rail.addSession'];

  it.each<[string, { projects: boolean; session: boolean }, string[]]>([
    ['both: project, session', { projects: true, session: true }, [project, session]],
    ['without projects', { projects: false, session: true }, [session]],
    ['without "+ session"', { projects: true, session: false }, [project]],
  ])('%s', async (_what, has, order) => {
    withProjects = has.projects;
    const host = await mountRail(has.session ? noop : undefined);
    const buttons = Array.from(host.querySelector('[data-rail-add-buttons]')!.children) as HTMLElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(order.map((k) => i18next.t(k)));
    // nothing puts them in another order on screen, or for the keyboard
    expect(buttons.map((b) => [b.tagName, b.style.order, b.getAttribute('tabindex')])).toEqual(order.map(() => ['BUTTON', '', null]));
  });
});

describe('"+ session" in the Sessions list (issue 1163)', () => {
  it('opens a session', async () => {
    let opened = 0;
    const host = await mountRail(() => opened++);
    const add = host.querySelector<HTMLElement>('[data-rail-add-session]')!;
    expect(add.textContent).toBe(i18next.t('rail.addSession'));
    await act(async () => add.click());
    expect(opened).toBe(1);
  });

  it('is there with no sessions at all — that is when you need it most', async () => {
    const host = await mountRail(noop);
    expect(host.textContent).toContain(i18next.t('rail.empty'));
    expect(host.querySelector('[data-rail-add-session]')).not.toBeNull();
  });

  it('there is no "+ group" beside it (issue 2257)', async () => {
    withProjects = true;
    const host = await mountRail(noop);
    expect(host.querySelector('[data-rail-header]')!.textContent).not.toMatch(/group/i);
  });

  it('is not drawn for a list that was not told how to open one', async () => {
    const host = await mountRail();
    expect(host.querySelector('[data-rail-add-session]')).toBeNull();
  });
});
