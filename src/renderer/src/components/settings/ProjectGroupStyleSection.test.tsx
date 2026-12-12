// @vitest-environment jsdom
// Settings ▸ Appearance ▸ Project group style (#1801): the setting, its store,
// and a reader following it live.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import en from '../../../../shared/i18n/locales/en.json';
import { ProjectGroupStyleSection } from './ProjectGroupStyleSection';
import {
  DEFAULT_PROJECT_GROUP_STYLE,
  PROJECT_GROUP_STYLE_KEY,
  PROJECT_GROUP_STYLES,
  initProjectGroupStyle,
  projectGroupStyleOf,
  resetProjectGroupStyleForTests,
  useProjectGroupStyle,
} from '../../lib/project-group-style';
import { uiDelete, uiGet, uiSet } from '../../lib/ui-state';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

/** stands in for the list: what it reads */
function Reader(): React.JSX.Element {
  return <nav data-look={useProjectGroupStyle()} />;
}

async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <>
        <ProjectGroupStyleSection />
        <Reader />
      </>
    );
  });
}

const radios = (): HTMLInputElement[] =>
  Array.from(host.querySelectorAll<HTMLInputElement>('[data-project-group-style-option]'));
const look = (): string | null => host.querySelector('nav')!.getAttribute('data-look');

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  uiDelete([PROJECT_GROUP_STYLE_KEY]);
  resetProjectGroupStyleForTests();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

describe('the project group style values (#1801)', () => {
  it('is the mockup’s three, B2 "Label on a bar" by default', () => {
    expect([...PROJECT_GROUP_STYLES]).toEqual(['rule', 'bar', 'bracket']);
    expect(DEFAULT_PROJECT_GROUP_STYLE).toBe('bar');
  });

  it('reads each style as itself, and anything else as the default', () => {
    for (const s of PROJECT_GROUP_STYLES) expect(projectGroupStyleOf(s)).toBe(s);
    expect(projectGroupStyleOf(undefined)).toBe('bar');
    expect(projectGroupStyleOf('folder')).toBe('bar');
  });

  it('has words for every style', () => {
    const words = en.projectGroupStyle as Record<string, string>;
    for (const s of PROJECT_GROUP_STYLES) {
      expect(words[s], s).toBeTruthy();
      expect(words[`${s}Note`], s).toBeTruthy();
    }
  });
});

describe('Settings ▸ Appearance ▸ Project group style (#1801)', () => {
  it('offers the three in order with B2 ticked, each with a preview drawn in that style', async () => {
    await mount();
    expect(radios().map((r) => r.dataset.projectGroupStyleOption)).toEqual([...PROJECT_GROUP_STYLES]);
    expect(radios().find((r) => r.checked)?.dataset.projectGroupStyleOption).toBe('bar');
    for (const s of PROJECT_GROUP_STYLES) {
      const preview = host.querySelector<HTMLElement>(`[data-project-group-style-preview="${s}"]`)!;
      expect(preview.querySelector<HTMLElement>('[data-project-group]')!.dataset.projectGroupLook).toBe(s);
      expect(preview.querySelector('[data-project-group-close]')).not.toBeNull();
      // a picture, not a control
      expect(preview.hasAttribute('inert')).toBe(true);
    }
  });

  it('switches the list at once and stores the choice', async () => {
    await mount();
    expect(look()).toBe('bar');
    await act(async () => radios().find((r) => r.dataset.projectGroupStyleOption === 'bracket')!.click());
    expect(look()).toBe('bracket');
    expect(uiGet<string>(PROJECT_GROUP_STYLE_KEY, '')).toBe('bracket');
  });

  it('a stored choice is read back at start', async () => {
    uiSet(PROJECT_GROUP_STYLE_KEY, 'rule');
    initProjectGroupStyle();
    await mount();
    expect(look()).toBe('rule');
    expect(radios().find((r) => r.checked)?.dataset.projectGroupStyleOption).toBe('rule');
  });
});
