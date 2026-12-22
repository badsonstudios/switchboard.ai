// Compare and merge around a stand-in for Monaco (issue 2107): what is made is
// freed, the file's own text is not, and a press is about the text as it is now.
// `e2e/clash-compare.spec.ts` runs it on the real editor.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FileWriteRequest, FileWriteResult } from '../../../shared/ipc/fs';
import { initI18nForTests } from '../i18n/test-i18n';
import { FakeModel } from '../lib/edit-buffer.fake';
import { EditBuffer, resetBuffers, type LoadedFile } from '../lib/edit-buffer';
import { subscribeAnnouncements } from '../lib/live-region';

type Fn = () => void;

/** `FakeModel`, and the rest of what the compare asks of a Monaco model. */
class Model extends FakeModel {
  language = 'plaintext';
  private edits = 0;
  private readonly willDispose = new Set<Fn>();
  constructor(text: string) {
    super(text);
    this.onDidChangeContent(() => void (this.edits += 1));
  }
  getLanguageId = (): string => this.language;
  getVersionId = (): number => this.edits;
  getLineCount = (): number => this.getLinesContent().length;
  getOptions = () => ({ insertSpaces: true, tabSize: 2 });
  onWillDispose(cb: Fn) {
    this.willDispose.add(cb);
    return { dispose: () => void this.willDispose.delete(cb) };
  }
  override dispose(): void {
    for (const cb of [...this.willDispose]) cb();
    super.dispose();
  }
}

class Side {
  model: Model | null = null;
  position = { lineNumber: 1, column: 1 };
  zones = new Map<string, { afterLineNumber: number }>();
  widgets = new Set<{ getDomNode(): HTMLElement }>();
  private made = 0;
  constructor(private readonly host: HTMLElement) {}
  getModel = () => this.model;
  getPosition = () => this.position;
  setPosition = (p: { lineNumber: number; column: number }) => void (this.position = p);
  onDidChangeCursorPosition = () => ({ dispose: () => undefined });
  onDidAttemptReadOnlyEdit = () => ({ dispose: () => undefined });
  onKeyDown = () => ({ dispose: () => undefined });
  revealed: number[] = [];
  revealLineInCenterIfOutsideViewport = (line: number) => void this.revealed.push(line);
  saveViewState = () => 'a place';
  focus = () => undefined;
  getLayoutInfo = () => ({ verticalScrollbarWidth: 10 });
  changeViewZones(cb: (acc: unknown) => void): void {
    cb({
      addZone: (z: { afterLineNumber: number }) => {
        const id = String((this.made += 1));
        this.zones.set(id, z);
        return id;
      },
      removeZone: (id: string) => void this.zones.delete(id),
    });
  }
  addOverlayWidget(w: { getDomNode(): HTMLElement }): void {
    this.widgets.add(w);
    this.host.append(w.getDomNode());
  }
  removeOverlayWidget(w: { getDomNode(): HTMLElement }): void {
    this.widgets.delete(w);
    w.getDomNode().remove();
  }
}

class DiffEditor {
  readonly original: Side;
  readonly modified: Side;
  disposed = false;
  private readonly diffed = new Set<Fn>();
  constructor(
    host: HTMLElement,
    readonly options: Record<string, unknown>
  ) {
    this.original = new Side(host);
    this.modified = new Side(host);
  }
  getOriginalEditor = () => this.original;
  getModifiedEditor = () => this.modified;
  updateOptions = (o: Record<string, unknown>) => void Object.assign(this.options, o);
  setModel(m: { original: Model; modified: Model } | null): void {
    this.original.model = m?.original ?? null;
    this.modified.model = m?.modified ?? null;
  }
  onDidUpdateDiff(cb: Fn) {
    this.diffed.add(cb);
    return { dispose: () => void this.diffed.delete(cb) };
  }
  /** Monaco's worker answered */
  update(): void {
    for (const cb of [...this.diffed]) cb();
  }
  dispose(): void {
    // Monaco reports a bug when a model it shows goes first
    if (this.original.model?.disposed || this.modified.model?.disposed) throw new Error('model gone first');
    this.disposed = true;
  }
}

const made = vi.hoisted(() => ({ editors: [] as unknown[], models: [] as unknown[] }));
vi.mock('monaco-editor/esm/vs/editor/edcore.main', () => ({
  editor: {
    ScrollType: { Immediate: 1 },
    setTheme: () => undefined,
    setModelLanguage: (m: Model, id: string) => void (m.language = id),
    createModel: (text: string) => {
      const m = new Model(text);
      made.models.push(m);
      return m;
    },
    createDiffEditor: (host: HTMLElement, options: Record<string, unknown>) => {
      const e = new DiffEditor(host, options);
      made.editors.push(e);
      return e;
    },
  },
}));
vi.mock('../lib/monaco-languages', () => ({}));
vi.mock('../lib/monaco-worker', () => ({}));
vi.mock('../lib/monaco-popout', () => ({ letPoppedOutEditorsType: () => undefined }));
vi.mock('../lib/monaco-theme', () => ({ defineDiffThemes: () => undefined, DIFF_THEME: { light: 'l', dark: 'd' } }));

import ClashCompare from './ClashCompare';

const file = (text: string, over: Partial<LoadedFile> = {}): LoadedFile => ({
  path: '/p/a.txt',
  root: '/p',
  version: { mtimeMs: 1, size: text.length, hash: `h:${text}` },
  text,
  encoding: 'utf-8',
  bom: false,
  ...over,
});

let host: HTMLElement;
let root: Root;
let buffer: EditBuffer;
let model: Model;
let disk: LoadedFile;
let said: string[];
let stopListening: Fn;
const leaving = vi.fn();

const BASE = 'one\nx\ny\ntwo';
const THEIRS = file('ONE\nx\ny\nTWO', { writer: { session: 's', name: 'ledger-core' } });

function Host(props: { language?: string }): React.JSX.Element | null {
  const edit = React.useSyncExternalStore(buffer.subscribe, buffer.getState);
  const theirs = edit.clash?.theirs;
  if (!edit.comparing || !theirs) return null;
  return (
    <ClashCompare
      buffer={buffer}
      edit={edit}
      theirs={theirs}
      language={props.language ?? 'plaintext'}
      colorScheme="dark"
      onEditor={() => undefined}
      onCursor={() => undefined}
      onLeaving={leaving}
    />
  );
}

const editor = (): DiffEditor => made.editors[made.editors.length - 1] as DiffEditor;
const at = (id: string): HTMLButtonElement[] =>
  [...host.querySelectorAll<HTMLButtonElement>(`[data-testid="${id}"]`)];
const press = (id: string, i = 0): Promise<void> => act(async () => at(id)[i].click());
const counter = (): string => at('compare-counter')[0].textContent ?? '';

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  made.editors.length = 0;
  made.models.length = 0;
  leaving.mockClear();
  said = [];
  stopListening = subscribeAnnouncements((text) => void said.push(text));
  disk = THEIRS;
  const write = async (req: FileWriteRequest): Promise<FileWriteResult> => {
    if (req.base !== disk.version.hash) return { ok: false, reason: 'changed' };
    disk = file(req.text);
    return { ok: true, version: disk.version };
  };
  const read = async () => ({
    ok: true, path: disk.path, text: disk.text, size: 1, truncated: false, encoding: disk.encoding,
    edit: { root: disk.root, version: disk.version, bom: disk.bom },
  });
  (window as unknown as { switchboard: unknown }).switchboard = { files: { canEdit: true, write, read } };
  buffer = new EditBuffer(file(BASE));
  model = buffer.modelFrom((t) => new Model(t));
  model.edit(1, 1, 1, 1, 'my ');
  buffer.sees(THEIRS);
  buffer.compare(true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Host />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  stopListening();
  buffer.dispose();
  resetBuffers();
  host.remove();
});

describe('Compare and merge', () => {
  it('compares the disk with the file’s own text, whitespace included, and only that side can be typed in', () => {
    expect(editor().modified.model).toBe(model);
    expect(editor().original.model?.getLinesContent()).toEqual(['ONE', 'x', 'y', 'TWO']);
    expect(editor().options).toMatchObject({ readOnly: false, originalEditable: false, ignoreTrimWhitespace: false });
    expect(at('compare-row')).toHaveLength(2);
    // level with each other: the same room on both sides
    expect(editor().original.zones.size).toBe(2);
    expect(at('compare-row').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Changed on both sides'),
      expect.stringContaining('Only ledger-core changed this'),
    ]);
  });

  it('another language recolours both sides where they are, and the answers stay (issue 2096)', async () => {
    await press('compare-row-mine');
    const before = counter();
    await act(async () => root.render(<Host language="python" />));
    expect(made.editors).toHaveLength(1);
    expect(editor().modified.model).toBe(model);
    expect([model.language, editor().original.model?.language]).toEqual(['python', 'python']);
    expect(buffer.currentText()).toBe(['my one', 'x', 'y', 'two'].join(String.fromCharCode(10)));
    expect(counter()).toBe(before);
  });

  it('closing frees the disk’s text and the editor, and leaves the file’s own alone', async () => {
    const theirs = editor().original.model!;
    await press('compare-close');
    expect(editor().disposed).toBe(true);
    expect(theirs.disposed).toBe(true);
    expect(model.disposed).toBe(false);
    expect(buffer.settled).toBeNull();
    expect(buffer.currentText()).toBe('my one\nx\ny\ntwo');
    expect(buffer.getState()).toMatchObject({ dirty: true, comparing: false });
    expect(buffer.viewState).toBe('a place');
    // every model but the file's own that was ever made is gone
    expect(made.models.every((m) => (m as Model).disposed)).toBe(true);
  });

  it('the panel closing under it, which takes the file’s text away first, is not an error', async () => {
    act(() => buffer.dispose());
    await act(async () => root.render(null));
    expect(editor().disposed).toBe(true);
    root = createRoot(host);
  });

  it('answers each difference, and Save merged waits for the last one', async () => {
    expect(counter()).toBe('1 of 2, 2 to choose');
    await press('compare-save');
    expect(at('compare-asked')).toHaveLength(1);
    expect(disk).toBe(THEIRS);
    await press('compare-row-mine', 0);
    expect(counter()).toBe('2 of 2, 1 to choose');
    expect(said[said.length - 1]).toBe('Difference 2 of 2. Not chosen yet.');
    await press('compare-theirs');
    expect(counter()).toBe('1 of 1, 0 to choose');
    expect(at('compare-asked')).toHaveLength(0);
    await press('compare-save');
    expect(disk.text).toBe('my one\nx\ny\nTWO');
    expect(host.childElementCount).toBe(0);
  });

  it('while a session writes the file nothing is typed, answered or saved, and it says so (issue 2108)', async () => {
    await act(async () => buffer.hold([{ session: 's', name: 'ledger-core' }]));
    expect(editor().options).toMatchObject({ readOnly: true });
    await press('compare-theirs');
    await press('compare-row-mine', 0);
    expect(counter()).toBe('1 of 2, 2 to choose');
    expect(buffer.currentText()).toBe('my one\nx\ny\ntwo');
    expect(buffer.getState().problem?.reason).toBe('session-typing');
    await press('compare-save');
    expect(buffer.getState().problem?.reason).toBe('session-writing');
    expect(disk).toBe(THEIRS);
    await act(async () => buffer.hold([]));
    expect(editor().options).toMatchObject({ readOnly: false });
    await press('compare-row-mine', 0);
    expect(counter()).toBe('2 of 2, 1 to choose');
  });

  it('"Keep mine" can be taken back, and all the rest answered at once', async () => {
    await press('compare-row-mine', 0);
    await press('compare-row-mine', 0);
    expect(counter()).toBe('1 of 2, 2 to choose');
    await press('compare-rest-mine');
    expect(counter()).toMatch(/0 to choose$/);
    expect(buffer.currentText()).toBe('my one\nx\ny\ntwo');
    await press('compare-row-mine', 1);
    await press('compare-rest-theirs');
    expect(buffer.currentText()).toBe('my one\nx\ny\nTWO');
  });

  it('a press on a difference the text has moved away from does nothing', async () => {
    // typed, and Monaco has not answered yet: the row is still about the old lines
    act(() => model.edit(1, 1, 4, 4, 'quite\ndifferent'));
    await press('compare-row-theirs', 1);
    expect(buffer.currentText()).toBe('quite\ndifferent');
    await act(async () => editor().update());
    await press('compare-rest-theirs');
    expect(buffer.currentText()).toBe(THEIRS.text);
  });

  // Monaco's answer can take a second on a slow machine, and people do not wait (issue 2134)
  it.each([
    ['nobody touches the text: the difference is put in view again once there is room for it', null, [1, 1]],
    ['the wheel has been turned: the text stays where the reader took it', 'wheel', [1]],
    ['the scrollbar has been taken: the same', 'pointerdown', [1]],
  ])('Monaco is done comparing, and %s', async (_, event, expected) => {
    if (event) act(() => void at('compare-row')[0].parentElement!.dispatchEvent(new Event(event, { bubbles: true })));
    await act(async () => editor().update());
    expect(editor().modified.revealed).toEqual(expected);
  });

  it('something typed after the last answer has to be answered too, at once', async () => {
    await press('compare-rest-mine');
    act(() => model.edit(2, 1, 2, 1, 'new '));
    expect(await buffer.save()).toBe(false);
    expect(disk).toBe(THEIRS);
  });

  it('a newer version: said, compared with, and the text and the answers that still hold are kept', async () => {
    await press('compare-row-mine', 0);
    await press('compare-theirs');
    disk = file('ONE\nx\ny!\nTWO');
    await act(async () => void (await buffer.save()));
    expect(disk.text).toBe('ONE\nx\ny!\nTWO');
    expect(at('compare-again')).toHaveLength(1);
    expect(said.filter((s) => s.startsWith('The file changed again'))).toHaveLength(1);
    expect(at('compare-asked')).toHaveLength(0);
    expect(editor().original.model?.getLinesContent()[2]).toBe('y!');
    expect(made.editors).toHaveLength(1);
    expect(buffer.currentText()).toBe('my one\nx\ny\nTWO');
    expect(counter()).toMatch(/of 2, 1 to choose$/);
  });

  describe('a newer version, with what is new somewhere else', () => {
    /** the first is answered and is the current one; then the last one is new */
    async function newer(): Promise<void> {
      await press('compare-rest-mine');
      await press('compare-prev');
      while (!counter().startsWith('1 of')) await press('compare-prev');
      said.length = 0;
      await act(async () => buffer.sees(file('ONE\nx\ny\nTWO!')));
    }

    it('goes to the one that is open, and says which it is', async () => {
      await newer();
      expect(counter()).toBe('2 of 2, 1 to choose');
      expect(editor().modified.position.lineNumber).toBe(4);
      expect(said).toEqual(['The file changed again. This is the newest version. Difference 2 of 2. Not chosen yet.']);
    });

    it('but never moves the text under somebody typing in it', async () => {
      const text = document.createElement('textarea');
      host.querySelector('.compare-editor')!.append(text);
      text.focus();
      await press('compare-rest-mine');
      while (!counter().startsWith('1 of')) await press('compare-prev');
      text.focus();
      const { position } = editor().modified;
      disk = file('ONE\nx\ny\nTWO!');
      await act(async () => buffer.sees(disk));
      expect(editor().modified.position).toBe(position);
      expect(counter()).toBe('1 of 2, 1 to choose');
      expect(at('compare-again')).toHaveLength(1);
      // and the way there is one press
      await act(async () => void (await buffer.save()));
      expect(at('compare-asked')).toHaveLength(1);
      expect(counter()).toBe('2 of 2, 1 to choose');
    });
  });

  it('the same place, changed by them once more: asked about again', async () => {
    await press('compare-rest-mine');
    expect(counter()).toMatch(/of 2, 0 to choose$/);
    await act(async () => buffer.sees(file('ONE!\nx\ny\nTWO')));
    expect(counter()).toMatch(/of 2, 1 to choose$/);
  });

  it('both texts changed while it was closed: nothing says which answer was which, so all are asked', async () => {
    await press('compare-rest-mine');
    await press('compare-close');
    act(() => model.edit(1, 1, 1, 1, 'top\n'));
    act(() => buffer.sees(file('ONE\nx\ny\nTWO\nend')));
    await act(async () => buffer.compare(true));
    expect(counter()).toMatch(/of 2, 2 to choose$/);
  });

  it('undone all the way in here: still up, the disk not followed, and Redo has everything', async () => {
    await press('compare-rest-theirs');
    await act(async () => {
      while (buffer.currentText() !== BASE) model.undo();
    });
    await act(async () => buffer.sees(file('newer')));
    expect(at('doc-compare')).toHaveLength(1);
    expect(buffer.currentText()).toBe(BASE);
    act(() => model.redo());
    expect(buffer.currentText()).toBe('my one\nx\ny\ntwo');
  });

  it('takes the keyboard as it opens, but not from somewhere else', async () => {
    expect(document.activeElement).toBe(at('doc-compare')[0]);
    await press('compare-close');
    expect(leaving).toHaveBeenCalledOnce();
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    await act(async () => buffer.compare(true));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});
