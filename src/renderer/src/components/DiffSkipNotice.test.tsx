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
import { DiffSkipNotice, skipCanRetry, skipHasFileToOpen } from './DiffSkipNotice';
import type { DiffSkip } from '../../../shared/file-versions';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

async function mount(skip: DiffSkip, onOpen?: () => void, onRetry?: () => void): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<DiffSkipNotice skip={skip} file="out/dump.log" onOpen={onOpen} onRetry={onRetry} />);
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

  // #1744: a working file that exists but could not be read used to come back
  // as an absent disk side, which the diff drew as a DELETION.
  it('⚠️ an unreadable file says it could not be read — no size, and never "deleted"', async () => {
    await mount({ reason: 'unreadable', side: 'modified' });
    const text = one('.diff-skip-text')?.textContent ?? '';
    expect(text).toBe(
      'This file could not be read, so it is not shown here. Another program may have it locked, or you may not have permission to open it'
    );
    expect(text).not.toMatch(/delet/i);
    expect(one('[data-testid="diff-skip-notice"]')?.dataset.reason).toBe('unreadable');
  });

  it('a pipe or a device says it is not a regular file', async () => {
    await mount({ reason: 'not-a-file', side: 'modified' });
    expect(one('.diff-skip-text')?.textContent).toBe('Not a regular file (a pipe, socket or device), not shown here');
  });

  it('Open externally is offered only for a huge or binary file on disk', () => {
    expect(skipHasFileToOpen({ reason: 'too-large', side: 'modified', bytes: 1 })).toBe(true);
    expect(skipHasFileToOpen({ reason: 'binary', side: 'modified', bytes: 1 })).toBe(true);
    // the earlier version is not on disk
    expect(skipHasFileToOpen({ reason: 'too-large', side: 'original', bytes: 1 })).toBe(false);
    expect(skipHasFileToOpen({ reason: 'binary', side: 'original', bytes: 1 })).toBe(false);
    // #1744: refused to us is refused to the shell's app too; a pipe is never handed over
    expect(skipHasFileToOpen({ reason: 'unreadable', side: 'modified' })).toBe(false);
    expect(skipHasFileToOpen({ reason: 'not-a-file', side: 'modified' })).toBe(false);
  });

  // Issue 1780: the all-changes panel and a file's own diff panel have no row to
  // click again, so "could not be read" stayed until the panel was reopened.
  it('Try again is there when asked for, names the file, and calls back every time', async () => {
    const onRetry = vi.fn();
    await mount({ reason: 'unreadable', side: 'modified' }, undefined, onRetry);
    const button = one('[data-testid="diff-skip-retry"]');
    expect(button?.tagName).toBe('BUTTON');
    expect(button?.textContent).toBe('Try again');
    expect(button?.getAttribute('title')).toContain('out/dump.log');
    await act(async () => button?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => button?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onRetry).toHaveBeenCalledTimes(2);
    // and it is the only button: refused to us is refused to the shell's app too
    expect(one('[data-testid="diff-skip-open"]')).toBeNull();
  });

  it('no retry handler, no Try again button', async () => {
    await mount({ reason: 'unreadable', side: 'modified' });
    expect(one('[data-testid="diff-skip-retry"]')).toBeNull();
  });

  it('Try again is offered only for a file that could not be read', () => {
    expect(skipCanRetry({ reason: 'unreadable', side: 'modified' })).toBe(true);
    // the same answer would come back: a button that does nothing is not drawn
    expect(skipCanRetry({ reason: 'not-a-file', side: 'modified' })).toBe(false);
    expect(skipCanRetry({ reason: 'too-large', side: 'modified', bytes: 1 })).toBe(false);
    expect(skipCanRetry({ reason: 'binary', side: 'original', bytes: 1 })).toBe(false);
  });
});
