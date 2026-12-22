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
import { subscribeAnnouncements } from '../lib/live-region';
import { announceFileChange, subscribeFileChanges } from '../lib/file-changes';
import { endUnsavedAsk } from '../lib/unsaved-ask';

vi.mock('./DocumentSource', () => ({
  default: (props: { buffer?: EditBuffer; readOnly: boolean; text: string }) => {
    props.buffer?.modelFrom((text) => new FakeModel(text));
    return <div data-testid="fake-source" data-read-only={props.readOnly} data-text={props.text} />;
  },
}));
vi.mock('./ClashCompare', () => ({ default: () => <div data-testid="fake-compare" /> }));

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
    ['app-data', /switchboard\.ai's own/],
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
    expect(q('doc-clash')).not.toBeNull();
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
    expect(q('doc-clash')).toBeNull();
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
    expect(q('doc-clash')).toBeNull();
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

// E43 step 6a (issue 2106). The rules are edit-buffer.test's; this is the bar.
describe('the file changes on disk', () => {
  const changed = (): Promise<void> => act(async () => notify({ state: 'changed' } as FileWatchNotice));
  const text = (): string => bufferOf(PANEL)!.currentText();
  const by = (name: string, now: string): FileReadOk => {
    const read = onDisk(now);
    return { ...read, edit: { ...read.edit!, writer: { session: 'card-1', name } } };
  };

  it('the bar names who did it, or nobody, and is announced each time it says something new', async () => {
    const said: string[] = [];
    const off = subscribeAnnouncements((s) => said.push(s));
    await mount();
    await type('X');
    disk = onDisk('two');
    await changed();
    expect(q('doc-clash')?.textContent).toContain('This file changed on disk while you were editing.');
    disk = by('ledger-core', 'two');
    await changed();
    expect(q('doc-clash')?.textContent).toContain('ledger-core changed this file while you were editing.');
    await changed();
    disk = by('ledger-core', 'three');
    await changed();
    off();
    const named = 'a.txt: ledger-core changed this file while you were editing.';
    expect(said).toEqual(['a.txt: This file changed on disk while you were editing.', named, named]);
  });

  it('Keep mine leaves the text and writes on the next save', async () => {
    await mount();
    await type('X');
    disk = onDisk('theirs');
    await changed();
    await click('doc-keep-mine');
    expect(q('doc-clash')).toBeNull();
    expect(q('editor-tab-dirty')).not.toBeNull();
    expect(write).not.toHaveBeenCalled();
    await act(async () => void (await bufferOf(PANEL)!.save()));
    expect(write.mock.calls[0][0]).toMatchObject({ text: 'Xone\ntwo', base: 'h:theirs' });
  });

  it('Take theirs shows the disk’s text, and Undo brings the typing back', async () => {
    await mount();
    await type('X');
    disk = onDisk('theirs');
    await changed();
    await click('doc-take-theirs');
    expect(q('doc-clash')).toBeNull();
    expect(q('editor-tab-dirty')).toBeNull();
    expect(text()).toBe('theirs');
    await act(async () => model().undo());
    expect(text()).toBe('Xone\ntwo');
    expect(q('editor-tab-dirty')).not.toBeNull();
  });

  it('a save main refuses brings the bar, not a message with nothing to press', async () => {
    await mount();
    await type('X');
    disk = onDisk('theirs');
    write.mockResolvedValueOnce({ ok: false, reason: 'changed' });
    await act(async () => void (await bufferOf(PANEL)!.save()));
    expect(q('doc-save-problem')).toBeNull();
    expect(q('doc-keep-mine')).not.toBeNull();
  });

  it('comparing: the source makes way, a save that fails says why, and the way back is on the bar', async () => {
    await mount();
    await type('X');
    disk = onDisk('theirs');
    await changed();
    await click('doc-compare-open');
    await act(async () => vi.dynamicImportSettled());
    expect(q('fake-compare')).not.toBeNull();
    expect(q('fake-source')).toBeNull();
    // the whole-file answers would drop the merge
    expect(q('doc-keep-mine')).toBeNull();
    const buffer = bufferOf(PANEL)!;
    const about = buffer.getState().clash!.theirs!;
    buffer.settled = () => about;
    write.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    await act(async () => void (await buffer.save()));
    expect(q('fake-compare')).not.toBeNull();
    expect(q('doc-save-problem')?.textContent).toBeTruthy();
    // refused for an open difference: the compare itself says that
    buffer.settled = () => null;
    write.mockResolvedValueOnce({ ok: false, reason: 'changed' });
    await act(async () => void (await buffer.save()));
    expect(q('doc-save-problem')).toBeNull();
    await click('doc-compare-open');
    expect(q('fake-compare')).toBeNull();
    expect(text()).toBe('Xone\ntwo');
    expect(q('doc-keep-mine')).not.toBeNull();
  });

  it.each([
    ['binary', onDisk('', { edit: undefined, encoding: undefined, binary: true })],
    ['too large', onDisk('big', { edit: undefined, editRefusal: 'too-large', truncated: true })],
  ])('it is %s now: unsaved text stays, with nothing to press; clean, it is shown for what it is', async (_n, now) => {
    await mount();
    await type('X');
    disk = now;
    await changed();
    expect(q('doc-clash')?.textContent).toContain("can't be edited here");
    expect(q('doc-keep-mine')).toBeNull();
    expect(text()).toBe('Xone\ntwo');
    await act(async () => model().undo());
    expect(bufferOf(PANEL)).toBeUndefined();
    expect(q('doc-clash')).toBeNull();
  });

  it('deleted with unsaved text: it says so, and the text is still there when the file comes back', async () => {
    await mount();
    await type('X');
    await act(async () => notify({ state: 'gone' } as FileWatchNotice));
    expect(q('doc-gone')?.textContent).toContain('Your unsaved text is still here');
    expect(text()).toBe('Xone\ntwo');
    disk = onDisk('back again');
    await changed();
    expect(q('doc-gone')).toBeNull();
    expect(q('doc-clash')).not.toBeNull();
    expect(text()).toBe('Xone\ntwo');
  });

  it('renamed here: the same text, undo and view under the new name; it goes on being followed', async () => {
    await mount();
    await type('X');
    const source = q('fake-source');
    const reads = vi.fn(read);
    read = reads;
    await act(async () => announceFileChange({ type: 'moved', from: '/p/a.txt', to: '/p/b.md' }));
    expect(bufferOf(PANEL)?.loaded.path).toBe('/p/b.md');
    expect(text()).toBe('Xone\ntwo');
    // the very same editor: not taken down, not read again, not turned to Rendered
    expect(q('fake-source')).toBe(source);
    expect(reads).not.toHaveBeenCalled();
    // the panel is told the new name as well, a moment later
    await mount('/p/b.md');
    expect(q('fake-source')).toBe(source);
    expect(text()).toBe('Xone\ntwo');
    disk = onDisk('theirs');
    await changed();
    expect(q('doc-clash')).not.toBeNull();
    await act(async () => model().undo());
    expect(bufferOf(PANEL)?.loaded.text).toBe('theirs');
  });

  it('deleted here with unsaved text: “Save it back” makes the file again, and nothing else does', async () => {
    const create = vi.fn(async () => ({ ok: true, path: '/p/a.txt', version: { mtimeMs: 3, size: 0, hash: 'h:' } }));
    await mount();
    (window as unknown as { switchboard: { files: Record<string, unknown> } }).switchboard.files.create = create;
    await act(async () => announceFileChange({ type: 'gone', paths: ['/p'] }));
    // read already, and nothing of the user's to lose: the strip says so and offers nothing
    expect(q('doc-gone')).not.toBeNull();
    expect(q('doc-save-back')).toBeNull();
    await type('X');
    expect(create).not.toHaveBeenCalled();
    disk = onDisk('Xone\ntwo');
    const heard: unknown[] = [];
    const stop = subscribeFileChanges((c) => heard.push(c));
    await click('doc-save-back');
    stop();
    // the Explorer has it again
    expect(heard).toEqual([{ type: 'made', dir: '/p/', path: '/p/a.txt', kind: 'file' }]);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ path: '/p/a.txt', text: 'Xone\ntwo', base: 'h:' }));
    expect(q('doc-gone')).toBeNull();
    expect(bufferOf(PANEL)?.unsaved).toBe(false);
  });

  it('...and says why when it cannot', async () => {
    await mount();
    (window as unknown as { switchboard: { files: Record<string, unknown> } }).switchboard.files.create = async () => ({ ok: false, reason: 'not-found' });
    await type('X');
    await act(async () => announceFileChange({ type: 'gone', paths: ['/p/a.txt'] }));
    await click('doc-save-back');
    expect(q('doc-save-problem')?.textContent).toContain("the folder it was in isn't there");
    expect(q('doc-gone')).not.toBeNull();
    expect(text()).toBe('Xone\ntwo');
  });

  it('half a file is never shown over a whole one, nor told about; the finished one is', async () => {
    await mount();
    disk = onDisk('on', { unfinished: true });
    await changed();
    expect(text()).toBe('one\ntwo');
    disk = onDisk('one\ntwo\nthree', { unfinished: true }); // text added at the end is not half a file
    await changed();
    expect(text()).toBe('one\ntwo\nthree');
    await type('X');
    disk = onDisk('one\ntwo\nthree\nfour', { unfinished: true });
    await changed();
    expect(q('doc-clash')).toBeNull();
    disk = onDisk('one\ntwo\nthree\nfour');
    await changed();
    expect(q('doc-clash')).not.toBeNull();
    // undone, the panel reads the file itself: that may be half of it as well
    disk = onDisk('', { unfinished: true });
    await act(async () => model().undo());
    expect(text()).toBe('one\ntwo\nthree');
  });

  it('a save the question holds up is said again, and the message goes when the file is put back', async () => {
    const said: string[] = [];
    await mount();
    await type('X');
    disk = onDisk('theirs');
    await changed();
    const off = subscribeAnnouncements((s) => said.push(s));
    write.mockResolvedValue({ ok: false, reason: 'changed' });
    await act(async () => void (await bufferOf(PANEL)!.save()));
    await act(async () => void (await bufferOf(PANEL)!.save()));
    off();
    expect(said).toHaveLength(2);
    disk = onDisk('one\ntwo');
    await changed();
    expect(q('doc-clash')).toBeNull();
    expect(q('doc-save-problem')).toBeNull();
  });

  it('when the bar goes by itself, the keyboard goes to the text and not to the page', async () => {
    disk = onDisk('# one');
    await mount('/p/a.md'); // rendered, so there is a real element to take it
    await type('X');
    disk = onDisk('theirs');
    await changed();
    act(() => q('doc-take-theirs')!.focus());
    disk = onDisk('# one');
    await changed();
    expect(q('doc-clash')).toBeNull();
    expect(document.activeElement).toBe(q('doc-scroll'));
  });

  it('a panel put up again in another window does not take half of it either', async () => {
    await mount();
    await act(async () => root.render(<></>));
    disk = onDisk('', { unfinished: true });
    await mount();
    expect(text()).toBe('one\ntwo');
    expect(q('fake-source')?.dataset.text).toBe('one\ntwo');
    disk = onDisk('two');
    await changed();
    expect(text()).toBe('two');
  });

  it('a picture is asked for again when it is finished, and not while it is half written', async () => {
    const loaded: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        set src(url: string) {
          if (url) loaded.push(url);
        }
      }
    );
    const picture = (extra: Partial<FileReadOk> = {}): FileReadOk => onDisk('', { edit: undefined, binary: true, ...extra });
    disk = picture();
    await mount('/p/a.png');
    expect(loaded).toHaveLength(1);
    disk = picture({ unfinished: true });
    await changed();
    expect(loaded).toHaveLength(1);
    disk = picture();
    await changed();
    expect(loaded).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('a read-only panel follows it too, and never shows half of it', async () => {
    bridge(false);
    disk = { ...onDisk('one'), edit: undefined };
    await mount();
    const shown = (): string | undefined => q('fake-source')?.dataset.text;
    disk = { ...onDisk('', { unfinished: true }), edit: undefined };
    await changed();
    expect(shown()).toBe('one');
    disk = { ...onDisk('two'), edit: undefined };
    await changed();
    expect(shown()).toBe('two');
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
