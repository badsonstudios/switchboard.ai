// @vitest-environment jsdom
// The line a diff shows instead of a file it did not load (#1655).
//
// What this pins is the WORDING by case, because the three cases are three
// different facts about the user's project: "this file is huge", "the version
// it used to be was huge", and "this is not text". And that the escape hatch is
// a real button exactly when there is a file on disk for it to open.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { DiffSkipNotice } from './DiffSkipNotice';
import type { DiffSkip } from '../../../shared/file-versions';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

async function mount(skip: DiffSkip, onOpen?: () => void): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<DiffSkipNotice skip={skip} file="out/dump.log" onOpen={onOpen} />);
  });
}

const one = (sel: string): HTMLElement | null => document.body.querySelector<HTMLElement>(sel);

describe('the skipped-file notice', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    document.body.innerHTML = '';
  });

  it('a huge file says how big it is, in the issue’s own words', async () => {
    await mount({ reason: 'too-large', side: 'modified', bytes: 412 * 1024 * 1024 });
    expect(one('.diff-skip-text')?.textContent).toBe('412 MB, too large to show here');
    // a status line, so a screen reader announces it when it replaces the diff
    expect(one('[data-testid="diff-skip-notice"]')?.getAttribute('role')).toBe('status');
  });

  it('⚠️ a huge EARLIER version says so, rather than calling today’s file huge', async () => {
    await mount({ reason: 'too-large', side: 'original', bytes: 9 * 1024 * 1024 });
    expect(one('.diff-skip-text')?.textContent).toBe('The earlier version is 9.0 MB, too large to show here');
  });

  it('a binary file says binary, with its size, never a screen of bytes', async () => {
    await mount({ reason: 'binary', side: 'modified', bytes: 148_000 });
    expect(one('.diff-skip-text')?.textContent).toBe('Binary file (145 KB), not shown here');
    expect(one('[data-testid="diff-skip-notice"]')?.dataset.reason).toBe('binary');
  });

  it('the open button is there when asked for, names the file, and calls back', async () => {
    const onOpen = vi.fn();
    await mount({ reason: 'binary', side: 'modified', bytes: 10 }, onOpen);
    const button = one('[data-testid="diff-skip-open"]');
    expect(button?.tagName).toBe('BUTTON');
    expect(button?.textContent).toBe('Open externally');
    expect(button?.getAttribute('title')).toContain('out/dump.log');
    await act(async () => button?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('⚠️ no handler, no button — a control that would do nothing is not drawn', async () => {
    await mount({ reason: 'too-large', side: 'original', bytes: 9 * 1024 * 1024 });
    expect(one('[data-testid="diff-skip-open"]')).toBeNull();
  });
});
