// @vitest-environment jsdom
// The Review map pane as the reader meets it (issue 1116). The rules of the tree
// are `lib/review-map/model.test.ts`; this owns what only a mounted pane can
// answer: it draws the tree it is given, a click calls out with the file and the
// line, folding hides and unfolding shows, and every failure is SAID, never a
// blank pane. Mounted with no card, no tab and no git — the pane does not know
// where it lives.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { ReviewMapPane } from './ReviewMapPane';
import type { MapAnswer } from '../lib/review-map/client';
import { computeMap } from '../lib/review-map/compute';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const NL = String.fromCharCode(10);
let root: Root | null = null;
let host: HTMLDivElement;
const opened: Array<[string, number]> = [];

function mapAnswer(): MapAnswer {
  const { map, stats } = computeMap([
    {
      path: 'src/lib/a.ts',
      kind: 'modified',
      original: ['export function one() {', '  return 1;', '}', ''].join(NL),
      modified: ['export function one() {', '  return 2;', '}', ''].join(NL),
    },
    { path: 'README.md', kind: 'added', original: '', modified: '# hi' + NL },
  ]);
  return { kind: 'map', map, stats: { ...stats, readMs: 1, totalMs: 2 }, omitted: 0 };
}

async function mount(build: (folder: string, signal: AbortSignal) => Promise<MapAnswer>): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<ReviewMapPane folder="/proj" build={build} onOpen={(p, l) => opened.push([p, l])} />);
  });
}

const boxes = (): string[] =>
  [...host.querySelectorAll<HTMLElement>('[data-testid="rmap-box"]')].map((b) => b.dataset.node ?? '');

describe('ReviewMapPane (issue 1116)', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    await initI18nForTests();
    opened.length = 0;
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host?.remove();
  });

  it('draws change → folders → files → functions, each box saying its kind', async () => {
    await mount(async () => mapAnswer());
    expect(boxes()).toEqual(['change', 'group:', 'file:README.md', 'group:src/lib', 'file:src/lib/a.ts', 'fn:src/lib/a.ts#one']);
    const fn = host.querySelector<HTMLElement>('[data-node="fn:src/lib/a.ts#one"]')!;
    expect(fn.dataset.kind).toBe('modified');
    expect(fn.textContent).toContain('modified');
    expect(host.querySelector('[data-node="file:README.md"]')!.textContent).toContain('added');
    expect(host.querySelector('[data-testid="rmap-summary"]')!.textContent).toBe('2 files in 2 folders, 1 function');
    // it says it is an early version
    expect(host.textContent).toContain('Early version');
  });

  it('a click on a function opens its file at the change', async () => {
    await mount(async () => mapAnswer());
    const btn = host.querySelector<HTMLButtonElement>('[data-node="fn:src/lib/a.ts#one"] .rmap-open')!;
    await act(async () => btn.click());
    expect(opened).toEqual([['src/lib/a.ts', 2]]);
  });

  it('a group is not a link: it has nothing to open', async () => {
    await mount(async () => mapAnswer());
    expect(host.querySelector('[data-node="group:src/lib"] button.rmap-open')).toBeNull();
  });

  it('folding a folder hides what is under it and shows how much; unfolding brings it back', async () => {
    await mount(async () => mapAnswer());
    const toggle = host.querySelector<HTMLButtonElement>('[data-node="group:src/lib"] .rmap-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await act(async () => toggle.click());
    expect(boxes()).not.toContain('file:src/lib/a.ts');
    expect(host.querySelector('[data-node="group:src/lib"]')!.textContent).toContain('+1');
    await act(async () => toggle.click());
    expect(boxes()).toContain('fn:src/lib/a.ts#one');
  });

  it('fail-open: a map that cannot be built SAYS so, and points at the Changes tab', async () => {
    await mount(async () => ({ kind: 'unavailable', why: 'timeout' }));
    const said = host.querySelector('[data-testid="rmap-unavailable"]')!.textContent;
    // in words, not the internal code
    expect(said).toContain('it took too long');
    expect(said).toContain('Changes tab');
  });

  it('a build that throws is still an answer, not a blank pane', async () => {
    await mount(() => Promise.reject(new Error('boom')));
    expect(host.querySelector('[data-testid="rmap-unavailable"]')!.textContent).toContain('boom');
  });

  it('leaving the tab mid-build STOPS the build, not just its answer (found in review)', async () => {
    let seen: AbortSignal | null = null;
    await mount((_folder, signal) => {
      seen = signal;
      return new Promise<MapAnswer>(() => {});
    });
    expect(seen!.aborted).toBe(false);
    act(() => root?.unmount());
    root = null;
    expect(seen!.aborted).toBe(true);
  });

  it('a box button is named by its own words, so a screen reader hears the kind and the counts', async () => {
    await mount(async () => mapAnswer());
    const btn = host.querySelector<HTMLButtonElement>('[data-node="fn:src/lib/a.ts#one"] .rmap-open')!;
    expect(btn.hasAttribute('aria-label')).toBe(false);
    expect(btn.textContent).toContain('one');
    expect(btn.textContent).toContain('modified');
  });

  it('Draw again builds again', async () => {
    let n = 0;
    await mount(async () => {
      n++;
      return mapAnswer();
    });
    expect(n).toBe(1);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="rmap-refresh"]')!.click());
    expect(n).toBe(2);
  });
});
