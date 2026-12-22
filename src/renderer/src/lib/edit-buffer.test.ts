// The state behind an editor tab (E43 step 5): never replaces unsaved text,
// never calls something saved that is not. The model is a stand-in with Monaco's
// version rule; e2e/edit-files.spec.ts runs the same things on the real one.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileWriteRequest, FileWriteResult } from '../../../shared/ipc/fs';
import { FakeModel } from './edit-buffer.fake';
import { documentReadOptions, resetDocumentEncodings } from './document-encoding';
import {
  bufferOf,
  closeBuffer,
  EditBuffer,
  isUnsaved,
  LIVE_TEXT_MS,
  openBuffer,
  resetBuffers,
  saveEverything,
  unsavedAmong,
  type LoadedFile,
} from './edit-buffer';

const file = (text: string, over: Partial<LoadedFile> = {}): LoadedFile => ({
  path: '/p/a.txt',
  root: '/p',
  version: { mtimeMs: 1, size: text.length, hash: `h:${text}` },
  text,
  encoding: 'utf-8',
  bom: false,
  ...over,
});
const saved = (text: string): FileWriteResult => ({
  ok: true,
  version: { mtimeMs: 2, size: text.length, hash: `h:${text}` },
});
const writer = () => vi.fn(async (req: FileWriteRequest) => saved(req.text));

let setUnsaved: ReturnType<typeof vi.fn>;
let write: ReturnType<typeof writer>;
beforeEach(() => {
  setUnsaved = vi.fn();
  write = writer();
  (window as unknown as { switchboard: unknown }).switchboard = { files: { canEdit: true, write, setUnsaved } };
});
afterEach(() => {
  resetBuffers();
  resetDocumentEncodings();
  vi.useRealTimers();
});

function open(text: string, over: Partial<LoadedFile> = {}) {
  const buffer = new EditBuffer(file(text, over));
  const model = buffer.modelFrom((t) => new FakeModel(t));
  return { buffer, model };
}

describe('a save that is still running', () => {
  it('counts as unsaved, even when the edit it is saving was undone meanwhile', async () => {
    const buffer = openBuffer('doc-1', file('one'));
    const model = buffer.modelFrom((t) => new FakeModel(t));
    let land: (r: FileWriteResult) => void = () => undefined;
    write.mockImplementationOnce(() => new Promise<FileWriteResult>((r) => (land = r)));
    model.edit(1, 1, 1, 1, 'X');
    const save = buffer.save();
    model.undo();
    // what is on screen is what was loaded, and the disk is about to say otherwise
    expect(isUnsaved('doc-1')).toBe(true);
    expect(unsavedAmong(['doc-1'])).toEqual(['doc-1']);
    expect(setUnsaved).toHaveBeenLastCalledWith(['/p/a.txt']);
    land(saved('Xone'));
    await save;
    expect(buffer.dirty).toBe(true);
    // the app is closing: what is on screen is what ends up on disk
    expect(await saveEverything()).toEqual([]);
    expect(write.mock.lastCall?.[0].text).toBe('one');
    expect(setUnsaved).toHaveBeenLastCalledWith([]);
  });
});

describe('dirty', () => {
  it('is set by an edit and cleared by undoing it', () => {
    const { buffer, model } = open('one\ntwo');
    expect(buffer.dirty).toBe(false);
    model.edit(1, 1, 1, 1, 'X');
    expect(buffer.dirty).toBe(true);
    expect(buffer.getState().dirty).toBe(true);
    model.undo();
    expect(buffer.dirty).toBe(false);
    expect(buffer.getState().dirty).toBe(false);
  });

  it('undoing past a save is unsaved again', async () => {
    const { buffer, model } = open('one');
    model.edit(1, 1, 1, 1, 'X');
    expect(await buffer.save()).toBe(true);
    expect(buffer.dirty).toBe(false);
    model.undo();
    expect(buffer.dirty).toBe(true);
    expect(buffer.currentText()).toBe('one');
  });

  it('a change of encoding alone is something to save', () => {
    const { buffer } = open('one');
    buffer.setFormat('utf-8', true);
    expect(buffer.dirty).toBe(true);
    buffer.setFormat('utf-8', false);
    expect(buffer.dirty).toBe(false);
  });
});

describe('line endings', () => {
  const MIXED = 'a\r\nb\nc\r\nd';
  it('a mixed file saves back exactly, apart from the edit', async () => {
    const { buffer, model } = open(MIXED);
    model.edit(2, 1, 2, 2, 'B');
    await buffer.save();
    expect(write.mock.calls[0][0].text).toBe('a\r\nB\nc\r\nd');
  });

  it('undo brings back the ending a joined line had, not the usual one', () => {
    const { buffer, model } = open(MIXED);
    model.edit(1, 1, 1, 1, 'X');
    model.edit(2, 2, 3, 1, '');
    expect(buffer.currentText()).toBe('Xa\r\nbc\r\nd');
    model.undo();
    expect(buffer.currentText()).toBe(`X${MIXED}`);
    model.redo();
    expect(buffer.currentText()).toBe('Xa\r\nbc\r\nd');
  });

  it('choosing one makes every line that, and Undo takes it back', () => {
    const { buffer, model } = open(MIXED);
    buffer.setLineBreak('\n');
    expect(buffer.currentText()).toBe('a\nb\nc\nd');
    expect(buffer.dirty).toBe(true);
    model.undo();
    expect(buffer.currentText()).toBe(MIXED);
    expect(buffer.dirty).toBe(false);
  });

  it('works on a mixed file whose usual ending is the one chosen, and with no editor open', () => {
    const { buffer } = open(MIXED);
    buffer.setLineBreak('\r\n');
    expect(buffer.dirty).toBe(true);
    expect(buffer.currentText()).toBe('a\r\nb\r\nc\r\nd');
    const bare = new EditBuffer(file('a\nb'));
    bare.setLineBreak('\r\n');
    expect(bare.currentText()).toBe('a\r\nb');
    expect(bare.dirty).toBe(true);
  });
});

describe('saving', () => {
  it('sends the copy it was made from, and the next save sends the new one', async () => {
    const { buffer, model } = open('one');
    model.edit(1, 1, 1, 1, 'X');
    await buffer.save();
    expect(write.mock.calls[0][0]).toEqual({
      root: '/p', path: '/p/a.txt', text: 'Xone', encoding: 'utf-8', bom: false, base: 'h:one',
    });
    model.edit(1, 1, 1, 1, 'Y');
    await buffer.save();
    expect(write.mock.calls[1][0]).toMatchObject({ text: 'YXone', base: 'h:Xone' });
  });

  it('does nothing when nothing changed', async () => {
    const { buffer } = open('one');
    expect(await buffer.save()).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });

  it('what is typed while it saves is still unsaved after', async () => {
    const { buffer, model } = open('one');
    let finish: (r: FileWriteResult) => void = () => undefined;
    write.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    model.edit(1, 1, 1, 1, 'X');
    const first = buffer.save();
    expect(buffer.getState().saving).toBe(true);
    model.edit(1, 1, 1, 1, 'Y');
    const second = buffer.save();
    finish(saved('Xone'));
    await Promise.all([first, second]);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][0]).toMatchObject({ text: 'YXone', base: 'h:Xone' });
    expect(buffer.dirty).toBe(false);
  });

  it.each([
    ['refused', async (): Promise<FileWriteResult> => ({ ok: false, reason: 'busy' }), 'busy'],
    ['thrown', (): Promise<FileWriteResult> => Promise.reject(new Error('x')), 'failed'],
  ])('%s: the text stays, unsaved, with the reason', async (_n, impl, reason) => {
    const { buffer, model } = open('one');
    write.mockImplementationOnce(impl);
    model.edit(1, 1, 1, 1, 'X');
    expect(await buffer.save()).toBe(false);
    expect(buffer.dirty).toBe(true);
    expect(buffer.currentText()).toBe('Xone');
    expect(buffer.getState().problem?.reason).toBe(reason);
    expect(await buffer.save()).toBe(true);
    expect(buffer.getState().problem).toBeNull();
  });

  it('keeps an older encoding for the next read', async () => {
    const { buffer, model } = open('one', { encoding: 'windows-1252' });
    model.edit(1, 1, 1, 1, 'X');
    await buffer.save();
    expect(documentReadOptions('/p/a.txt')).toEqual({ encoding: 'windows-1252' });
  });
});

describe('the file on disk changes', () => {
  it('a clean buffer follows it, through the editor’s own way of keeping its place', () => {
    const { buffer, model } = open('one');
    const kept = vi.fn((reload: () => void) => reload());
    buffer.keepPlace = kept;
    buffer.sees(file('two\r\nthree'));
    expect(kept).toHaveBeenCalledOnce();
    expect(model.getLinesContent()).toEqual(['two', 'three']);
    expect(buffer.dirty).toBe(false);
    expect(buffer.currentText()).toBe('two\r\nthree');
  });

  it('unsaved text is never replaced', () => {
    const { buffer, model } = open('one');
    model.edit(1, 1, 1, 1, 'X');
    buffer.sees(file('the AI wrote this'));
    expect(buffer.currentText()).toBe('Xone');
    expect(buffer.getState()).toMatchObject({ dirty: true, stale: true });
    // still made from the old copy: main refuses it, whatever is shown here
    expect(buffer.loaded.version.hash).toBe('h:one');
    buffer.sees(file('one'));
    expect(buffer.getState().stale).toBe(false);
  });

  it('its own save coming back is not a change', async () => {
    const { buffer, model } = open('one');
    model.edit(1, 1, 1, 1, 'X');
    // the watch can beat the answer
    write.mockImplementationOnce(async (req) => {
      buffer.sees(file('Xone'));
      return saved(req.text);
    });
    await buffer.save();
    expect(buffer.getState()).toMatchObject({ dirty: false, stale: false });
    model.undo();
    expect(buffer.currentText()).toBe('one');
  });

  it('a new guess at the same bytes is not followed; the reader’s own pick is', () => {
    const { buffer } = open('one', { encoding: 'windows-1252' });
    const other = { ...file('one'), encoding: 'windows-1250' as const, text: 'other' };
    buffer.sees(other);
    expect(buffer.currentText()).toBe('one');
    buffer.sees(other, true);
    expect(buffer.currentText()).toBe('other');
  });
});

it('the text others draw from follows a moment later', () => {
  vi.useFakeTimers();
  const { buffer, model } = open('one');
  model.edit(1, 1, 1, 1, 'X');
  expect(buffer.getState().text).toBe('one');
  vi.advanceTimersByTime(LIVE_TEXT_MS);
  expect(buffer.getState().text).toBe('Xone');
});

describe('the open buffers', () => {
  it('main hears which files are unsaved, once per change', async () => {
    const a = openBuffer('doc-1', file('one'));
    const b = openBuffer('doc-2', file('two', { path: '/p/b.txt' }));
    const ma = a.modelFrom((t) => new FakeModel(t));
    const mb = b.modelFrom((t) => new FakeModel(t));
    expect(setUnsaved).not.toHaveBeenCalled();
    ma.edit(1, 1, 1, 1, 'X');
    ma.edit(1, 1, 1, 1, 'X');
    mb.edit(1, 1, 1, 1, 'X');
    expect(setUnsaved.mock.calls).toEqual([[['/p/a.txt']], [['/p/a.txt', '/p/b.txt']]]);
    expect(unsavedAmong(['doc-1', 'doc-2', 'doc-3'])).toEqual(['doc-1', 'doc-2']);
    write.mockImplementationOnce(async () => ({ ok: false, reason: 'busy' }));
    expect(await saveEverything()).toEqual(['/p/a.txt']);
    expect(isUnsaved('doc-2')).toBe(false);
    closeBuffer('doc-1');
    expect(bufferOf('doc-1')).toBeUndefined();
    expect(setUnsaved).toHaveBeenLastCalledWith([]);
  });
});
