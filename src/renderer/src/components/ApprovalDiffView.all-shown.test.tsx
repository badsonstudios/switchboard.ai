// @vitest-environment jsdom
// "All of the change is on screen" (issue 2216): the mark that lets a diff be
// allowed in a pane too low for a few lines of it. Monaco does not run in jsdom,
// so its two editors are stated here, and the order of its events is the one its
// source has: a new pair of texts also fires `onDidUpdateDiff`, with no result.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import { approvalDiff } from '../lib/approval-diff';
import { setDiffLayout } from '../lib/diff-layout';

const m = vi.hoisted(() => {
  const heard = new Set<() => void>();
  const on = (f: () => void): void => void heard.add(f);
  const side = () => ({
    lines: 1,
    width: 300,
    onDidChangeModel: on,
    onDidContentSizeChange: on,
    onDidLayoutChange: on,
    onDidScrollChange: on,
    getScrollTop: () => 0,
    getScrollHeight(): number {
      return this.lines * 18;
    },
    getScrollWidth(): number {
      return this.width;
    },
    getLayoutInfo: () => ({ height: room.height, contentWidth: 300 }),
    getOption: () => 18,
  });
  const room = { height: 40 };
  const state: { changes: unknown[] | null } = { changes: null };
  return { heard, room, state, left: side(), right: side() };
});
vi.mock('../lib/monaco-worker', () => ({}));
vi.mock('../lib/monaco-languages', () => ({}));
vi.mock('../lib/monaco-theme', () => ({ defineDiffThemes: () => {}, DIFF_THEME: {} }));
vi.mock('monaco-editor/esm/vs/editor/edcore.main', () => ({
  editor: {
    EditorOption: { lineHeight: 1 },
    setTheme: () => {},
    createModel: () => ({ dispose: () => {} }),
    createDiffEditor: () => ({
      getOriginalEditor: () => m.left,
      getModifiedEditor: () => m.right,
      getLineChanges: () => m.state.changes,
      onDidUpdateDiff: (f: () => void) => void m.heard.add(f),
      getModel: () => null,
      setModel: () => {},
      updateOptions: () => {},
      dispose: () => {},
    }),
  },
}));

const { default: ApprovalDiffView } = await import('./ApprovalDiffView');

let root: Root;
const marked = (): boolean => document.querySelector('[data-approval-diff-host]')!.hasAttribute('data-all-shown');
const now = (changes: unknown[] | null): void => {
  m.state.changes = changes;
  m.heard.forEach((f) => f());
};

beforeAll(initI18nForTests);
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setDiffLayout('side-by-side');
  m.heard.clear();
  m.state.changes = null;
  m.room.height = 40;
  Object.assign(m.left, { lines: 1, width: 300 });
  Object.assign(m.right, { lines: 1, width: 300 });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const diff = approvalDiff({ file_path: '/a.ts', old_string: 'was', new_string: 'is' })!;
  await act(async () => root.render(<ApprovalDiffView diff={diff} colorScheme="light" />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

it('is there once the two sides were compared, and not a moment before', () => {
  now(null);
  expect(marked()).toBe(false);
  now([{}]);
  expect(marked()).toBe(true);
});

it('goes when the next request takes the place of this one, until that one was compared', () => {
  now([{}]);
  expect(marked()).toBe(true);
  now(null);
  expect(marked()).toBe(false);
  // now the lines that go are in it
  m.right.lines = 40;
  now([{}]);
  expect(marked()).toBe(false);
});

it('is not there for a line whose end is off to the right, on either side', async () => {
  m.right.width = 900;
  now([{}]);
  expect(marked()).toBe(false);
  m.right.width = 300;
  m.left.width = 900;
  now([{}]);
  expect(marked()).toBe(false);
  // drawn inline, the left editor is not what is on screen
  await act(async () => setDiffLayout('inline'));
  now([{}]);
  expect(marked()).toBe(true);
});

it('is not there with no room for a line, nor for a change of spaces that is not drawn', () => {
  now([]);
  expect(marked()).toBe(false);
  m.room.height = 5;
  now([{}]);
  expect(marked()).toBe(false);
});
