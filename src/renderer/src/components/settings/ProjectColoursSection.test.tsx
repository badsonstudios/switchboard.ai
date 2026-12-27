// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Project colours (#1599): the setting, its store, the
// colour a card is drawn in, and the rail following it live. The contrast of
// the neutral colour in every theme and style is `tokens.drift.test.ts`'s.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { ProjectColoursSection } from './ProjectColoursSection';
import {
  PROJECT_COLOURS_KEY,
  NEUTRAL_PROJECT_COLOUR,
  drawnProjectColour,
  projectColoursOf,
  initProjectColours,
  resetProjectColoursForTests,
  useProjectColours,
} from '../../lib/project-colours';
import { uiDelete, uiGet, uiSet } from '../../lib/ui-state';
import { GROUP_PALETTE } from '../../../../shared/group-palette';

const PICKED = GROUP_PALETTE[0];

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

/** stands in for the rail: what it reads, and the colour it draws a project in */
function Reader(): React.JSX.Element {
  const on = useProjectColours();
  return <nav data-project-colours={on ? 'on' : 'off'} data-drawn={drawnProjectColour(PICKED, on)} />;
}

async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <ProjectColoursSection />
        <Reader />
      </>
    );
  });
}

const box = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-settings-field="projectColours"] input, input[data-settings-field="projectColours"]')!;
const nav = (): HTMLElement => host.querySelector('nav')!;

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete([PROJECT_COLOURS_KEY]);
  resetProjectColoursForTests();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

describe('project colours (#1599)', () => {
  it('is ON unless it was turned off: a missing or strange stored value keeps colour', () => {
    expect(projectColoursOf(undefined)).toBe(true);
    expect(projectColoursOf('off')).toBe(true);
    expect(projectColoursOf(true)).toBe(true);
    expect(projectColoursOf(false)).toBe(false);
  });

  it('off draws a project in the neutral grey', () => {
    expect(drawnProjectColour(PICKED, true)).toBe(PICKED);
    expect(drawnProjectColour(PICKED, false)).toBe(NEUTRAL_PROJECT_COLOUR);
  });

  it('is read from where the group setting was stored, so that a choice made there holds (issue 2257)', () => {
    expect(PROJECT_COLOURS_KEY).toBe('groupColours');
  });

  it('the neutral is the theme grey the contrast test measures', () => {
    expect(NEUTRAL_PROJECT_COLOUR).toBe('var(--group-frame)');
  });

  it('the checkbox turns it off and on live, stores only the switch, and the colour comes back exactly', async () => {
    await mount();
    expect(box().checked).toBe(true);
    expect(nav().getAttribute('data-drawn')).toBe(PICKED);
    await act(async () => box().click());
    expect(nav().getAttribute('data-project-colours')).toBe('off');
    expect(nav().getAttribute('data-drawn')).toBe(NEUTRAL_PROJECT_COLOUR);
    expect(uiGet(PROJECT_COLOURS_KEY, undefined)).toBe(false);
    expect(host.querySelector('[data-project-colours-hint]')!.textContent).toMatch(/kept/);
    await act(async () => box().click());
    expect(nav().getAttribute('data-drawn')).toBe(PICKED);
    expect(uiGet(PROJECT_COLOURS_KEY, undefined)).toBe(true);
  });

  it('reads what was stored when the window starts', () => {
    uiSet(PROJECT_COLOURS_KEY, false);
    initProjectColours();
    let seen: boolean | undefined;
    function Probe(): null {
      seen = useProjectColours();
      return null;
    }
    host = document.createElement('div');
    root = createRoot(host);
    act(() => root!.render(<Probe />));
    expect(seen).toBe(false);
  });
});
