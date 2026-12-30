// @vitest-environment jsdom
// A step that changed several files in one call, on its card (issue 2347). The
// blocks here are what `providers/acp/acp-events.ts` makes of Codex's patch.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import type { FeedBlockDto } from '../lib/feed';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root;
let host: HTMLElement;
const edit = (tool: Partial<NonNullable<FeedBlockDto['tool']>>): FeedBlockDto => ({
  seq: 1,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Editing files', category: 'edit', summary: 'C:/p/a.ts', out: '', ...tool },
});
async function mount(b: FeedBlockDto): Promise<void> {
  const renderer = [...feedBlockRenderers].sort((x, y) => x.order - y.order).find((r) => r.matches(b))!;
  await act(async () => root.render(renderer.render(b)));
}
const others = (): string[] => [...host.querySelectorAll('[data-feed-other-files]')].map((e) => e.textContent ?? '');

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('a step that names several files', () => {
  it('shows the diff of the first, and the names of the others', async () => {
    await mount(edit({ filePath: 'C:/p/a.ts', editPath: 'C:/p/a.ts', oldString: 'one', newString: 'two', files: ['C:/p/a.ts', 'C:/p/b.ts', 'C:/p/c.ts'] }));
    expect(host.querySelector('[data-feed-box="edit"]')?.textContent).toContain('C:/p/a.ts');
    expect(host.querySelectorAll('pre')).toHaveLength(2);
    expect(others()).toEqual(['Also in this step: C:/p/b.ts, C:/p/c.ts']);
  });

  it('with no diff at all it is a plain row that names them too', async () => {
    await mount(edit({ summary: 'C:/p/a.ts and 1 more file', files: ['C:/p/a.ts', 'C:/p/b.ts'] }));
    expect(host.querySelector('[data-feed-box="tool"]')?.textContent).toContain('C:/p/a.ts and 1 more file');
    expect(others()).toEqual(['Also in this step: C:/p/b.ts']);
  });

  it('a step with one file is drawn as it always was', async () => {
    await mount(edit({ filePath: 'C:/p/a.ts', editPath: 'C:/p/a.ts', newString: 'two' }));
    expect(others()).toEqual([]);
    await mount(edit({ files: ['C:/p/a.ts'] }));
    expect(others()).toEqual([]);
  });
});
