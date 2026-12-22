// @vitest-environment jsdom
// Editing, across the panel, its tab and the closing question (E43 step 5).
//
// Monaco is stood in for by `edit-buffer.fake`; `e2e/edit-files.spec.ts` runs
// the real one. What is pinned here is what each surface shows and refuses.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import type { IDockviewPanelProps } from 'dockview-react';
import type { FileReadOk, FileReadResult, FileWatchNotice, FileWriteRequest, FileWriteResult } from '../../../shared/ipc/fs';
import { initI18nForTests } from '../i18n/test-i18n';
import { FakeModel } from '../lib/edit-buffer.fake';
import { bufferOf, resetBuffers, type EditBuffer } from '../lib/edit-buffer';
import { endUnsavedAsk } from '../lib/unsaved-ask';

vi.mock('./DocumentSource', () => ({
  default: (props: { buffer?: EditBuffer; readOnly: boolean; text: string }) => {
    props.buffer?.modelFrom((text) => new FakeModel(text));
    return <div data-testid="fake-source" data-read-only={props.readOnly} />;
  },
}));

import { DocumentViewer } from './DocumentViewer';
import { IdentityTab, type CardParams } from './SessionGrid';
import { UnsavedChangesHost } from './UnsavedChangesDialog';
import { rendererRegistry } from '../extensibility/registry-instance';
import { editorViews } from '../extensibility/editor-views';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
for (const v of editorViews) rendererRegistry.register('editor-view', v);

const PANEL = 'doc-1';
let root: Root;
let notify: (n: FileWatchNotice) => void;
let disk: FileReadResult;
let read: () => Promise<FileReadResult>;
let write: ReturnType<typeof vi.fn<(r: FileWriteRequest) => Promise<FileWriteResult>>>;
let close: ReturnType<typeof vi.fn>;

const onDisk = (text: string, extra: Partial<FileReadOk> = {}): FileReadOk => ({
  ok: true,
  path: 'x',
  text,
  size: text.length,
  truncated: false,
  encoding: 'utf-8',
  edit: { root: '/p', bom: false, version: { mtimeMs: 1, size: text.length, hash: `h:${text}` } },
  ...extra,
});
const q = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`);
const click = (id: string): Promise<void> => act(async () => q(id)!.click());
const model = (): FakeModel => bufferOf(PANEL)!.modelFrom(() => new FakeModel(''));
const type = (text: string): Promise<void> => act(async () => model().edit(1, 1, 1, 1, text));

function bridge(canEdit: boolean): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    files: {
      canEdit,
      read: () => read(),
      write,
      setUnsaved: vi.fn(),
      watch: (_p: string, on: (n: FileWatchNotice) => void) => {
        notify = on;
        return () => undefined;
      },
    },
  };
}

async function mount(path = '/p/a.txt', viewer = true): Promise<void> {
  const tabProps = {
    api: { id: PANEL, title: 'a.txt', close, group: { panels: [{ id: PANEL }] }, location: { type: 'grid' } },
    containerApi: {},
    params: {},
  } as unknown as IDockviewPanelProps<CardParams>;
  await act(async () => {
    root.render(
      <>
        <IdentityTab {...tabProps} />
        {viewer ? <DocumentViewer path={path} panelId={PANEL} colorScheme="dark" /> : null}
        <UnsavedChangesHost />
      </>
    );
  });
  // the lazy source body
  await act(async () => vi.dynamicImportSettled());
}
const closeTab = (): Promise<void> =>
  act(async () => document.querySelector<HTMLButtonElement>('.identity-tab button:last-of-type')!.click());

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="host"></div>';
  root = createRoot(document.getElementById('host')!);
  close = vi.fn();
  write = vi.fn(async (r: FileWriteRequest) => ({
    ok: true as const,
    version: { mtimeMs: 2, size: r.text.length, hash: `h:${r.text}` },
  }));
  disk = onDisk('one\ntwo');
  read = () => Promise.resolve(disk);
  bridge(true);
  await initI18nForTests();
});
afterEach(async () => {
  await act(async () => root.unmount());
  endUnsavedAsk();
  resetBuffers();
});

describe('which files can be edited', () => {
  it('one main can write is; the bar’s two menus appear with it', async () => {
    await mount();
    expect(q('fake-source')?.dataset.readOnly).toBe('false');
    expect(q('doc-read-only')).toBeNull();
    expect(q('doc-line-endings')?.tagName).toBe('BUTTON');
    expect(q('doc-encoding')?.tagName).toBe('BUTTON');
  });

  it.each([
    ['outside', /open session/],
    ['too-large', /too large/],
    ['lossy', /damage/],
    ['read-only', /marked read-only/],
  ] as const)('%s is read-only, and the bar says why', async (editRefusal, why) => {
    disk = onDisk('one', { edit: undefined, editRefusal });
    await mount();
    expect(q('fake-source')?.dataset.readOnly).toBe('true');
    expect(q('doc-read-only')?.title).toMatch(why);
  });

  it('with editing off nothing is, whatever a read says', async () => {
    bridge(false);
    await mount();
    expect(q('fake-source')?.dataset.readOnly).toBe('true');
    expect(q('doc-read-only')?.title).toContain("doesn't change it");
    expect(q('doc-line-endings')?.tagName).toBe('SPAN');
    expect(bufferOf(PANEL)).toBeUndefined();
  });
});

describe('unsaved text', () => {
  it('puts the dot on the tab, and stays on screen through a change on disk and a failed read', async () => {
    await mount();
    expect(q('editor-tab-dirty')).toBeNull();
    await type('X');
    expect(q('editor-tab-dirty')).not.toBeNull();
    disk = onDisk('the AI wrote this');
    await act(async () => notify({ state: 'changed' } as FileWatchNotice));
    expect(q('doc-stale')).not.toBeNull();
    disk = { ok: false, reason: 'unreadable' };
    await act(async () => notify({ state: 'changed' } as FileWatchNotice));
    expect(q('fake-source')).not.toBeNull();
    expect(bufferOf(PANEL)!.currentText()).toBe('Xone\ntwo');
  });

  it('outlives the panel being taken down and put back, even if the file is gone by then', async () => {
    await mount();
    await type('X');
    await mount('/p/a.txt', false);
    disk = { ok: false, reason: 'not-found' };
    await mount();
    expect(q('fake-source')?.dataset.readOnly).toBe('false');
    expect(q('doc-gone')).not.toBeNull();
    expect(bufferOf(PANEL)!.currentText()).toBe('Xone\ntwo');
  });

  it('undone after the disk moved on, the panel follows the disk', async () => {
    await mount();
    await type('X');
    disk = onDisk('the AI wrote this');
    await act(async () => notify({ state: 'changed' } as FileWatchNotice));
    await act(async () => model().undo());
    expect(bufferOf(PANEL)!.currentText()).toBe('the AI wrote this');
    expect(q('doc-stale')).toBeNull();
  });

  it('a read that was on its way during a save does not put the old text back', async () => {
    await mount();
    await type('X');
    const old = disk;
    let answer: (r: FileReadResult) => void = () => undefined;
    read = vi.fn(() => new Promise<FileReadResult>((r) => (answer = r)));
    await act(async () => notify({ state: 'changed' } as FileWatchNotice));
    await act(async () => void (await bufferOf(PANEL)!.save()));
    await act(async () => answer(old));
    // thrown away, and asked for again
    expect(read).toHaveBeenCalledTimes(2);
    expect(bufferOf(PANEL)!.currentText()).toBe('Xone\ntwo');
    await act(async () => answer(onDisk('Xone\ntwo')));
    expect(bufferOf(PANEL)!.currentText()).toBe('Xone\ntwo');
    expect(q('doc-stale')).toBeNull();
    expect(q('editor-tab-dirty')).toBeNull();
  });

  it('undoing a change that could not be saved takes the reason away', async () => {
    await mount();
    await type('X');
    write.mockResolvedValueOnce({ ok: false, reason: 'busy' });
    await act(async () => void (await bufferOf(PANEL)!.save()));
    expect(q('doc-save-problem')).not.toBeNull();
    await act(async () => model().undo());
    expect(q('doc-save-problem')).toBeNull();
  });

  it('a character the encoding lacks is named, with a way out', async () => {
    disk = onDisk('one', { encoding: 'windows-1252', encodingSource: 'detected' });
    await mount();
    await type('X');
    write.mockResolvedValueOnce({ ok: false, reason: 'unencodable', char: 'X', line: 1 });
    await act(async () => void (await bufferOf(PANEL)!.save()));
    expect(q('doc-save-problem')?.textContent).toContain('X');
    expect(q('doc-save-problem')?.textContent).toContain('line 1');
    await click('doc-save-utf8');
    expect(write.mock.calls[1][0]).toMatchObject({ encoding: 'utf-8', text: 'Xone' });
    expect(q('doc-save-problem')).toBeNull();
    expect(q('editor-tab-dirty')).toBeNull();
  });
});

describe('closing the tab', () => {
  it('asks nothing when everything is saved', async () => {
    await mount();
    await closeTab();
    expect(q('unsaved-dialog')).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });

  it('Cancel keeps it, Don’t save closes it unsaved', async () => {
    await mount();
    await type('X');
    await closeTab();
    expect(q('unsaved-dialog')?.textContent).toContain('a.txt');
    await click('unsaved-cancel');
    expect(q('unsaved-dialog')).toBeNull();
    expect(close).not.toHaveBeenCalled();
    await closeTab();
    await click('unsaved-discard');
    expect(close).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
  });

  it('Save closes it only once it is saved, and says what stopped it', async () => {
    await mount();
    await type('X');
    await closeTab();
    write.mockResolvedValueOnce({ ok: false, reason: 'busy' });
    await click('unsaved-save');
    expect(q('unsaved-problem')?.textContent).toContain('another program');
    expect(close).not.toHaveBeenCalled();
    await click('unsaved-save');
    expect(close).toHaveBeenCalledOnce();
    expect(q('unsaved-dialog')).toBeNull();
  });
});
