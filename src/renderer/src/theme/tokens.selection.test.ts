// What a drag can select (issue 1708): the base rule in tokens.css.
//
// The e2e half (`e2e/control-selection.spec.ts`) drags a real mouse across the
// view tabs and the feed. This half pins the rule's two selector lists, which a
// drag across one strip cannot: that every kind of control the issue names is
// on the none list, that content surfaces are NOT, and that the text half wins
// over the none half on an element both name.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const css = fs
  .readFileSync(path.join(__dirname, 'tokens.css'), 'utf8')
  .replace(/\r\n/g, '\n')
  // comments out, so a selector named in prose cannot satisfy the test
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** the selectors of the `:where(...)` rule whose body is `user-select: <value>` */
function whereList(value: 'none' | 'text'): { at: number; selectors: string[] } {
  const re = new RegExp(String.raw`:where\(([^{]*?)\)\s*\{\s*user-select:\s*${value};\s*\}`, 'g');
  const hits = [...css.matchAll(re)];
  expect(hits, `exactly one :where(...) { user-select: ${value} } rule`).toHaveLength(1);
  return {
    at: hits[0].index ?? -1,
    selectors: hits[0][1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

describe('controls are not selectable, content is (issue 1708)', () => {
  const none = whereList('none');
  const text = whereList('text');

  it('names every kind of control the issue lists', () => {
    for (const s of [
      'button',
      'label',
      "[role='tab']",
      "[role='tablist']",
      "[role='menuitem']",
      "[role='menuitemradio']",
      "[role='menuitemcheckbox']",
      '.rail-row',
      '.rail-head',
      '[data-project-header]',
      '[data-project-group-head]',
      '.dv-tabs-and-actions-container',
      "[data-testid='composer-options']",
      "[data-select='none']",
    ]) {
      expect(none.selectors, s).toContain(s);
    }
  });

  it('keeps text fields, dialogs, error text and the explicit opt-in selectable', () => {
    for (const s of [
      'input',
      'textarea',
      "[contenteditable]:not([contenteditable='false'])",
      "[role='dialog']",
      "[role='alertdialog']",
      "[role='alert']",
      "[data-select='text']",
    ]) {
      expect(text.selectors, s).toContain(s);
    }
  });

  it('comes second, so an element named by both halves stays selectable', () => {
    expect(text.at).toBeGreaterThan(none.at);
  });

  it('names no content surface: the feed, the terminal and the editors keep their own selection', () => {
    const joined = none.selectors.join(' ');
    for (const content of ['feed', 'xterm', 'monaco', 'composer-box', 'doc-', 'markdown', 'body', 'html', '#root']) {
      expect(joined, content).not.toContain(content);
    }
  });

  it('is the only place the rail and project headers turn selection off', () => {
    // the old per-place rules were folded into the base rule; a second copy
    // would be a second scheme to keep in step
    expect(css).not.toMatch(/\.rail-head\s*\{[^}]*user-select/);
    for (const file of ['ProjectCard.tsx', 'ProjectGroupHeader.tsx']) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'components', file), 'utf8');
      expect(src, file).not.toMatch(/userSelect:\s*'none'/);
    }
  });
});
