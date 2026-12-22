// The state behind an editor tab (E43 step 5): never replaces unsaved text,
// never calls something saved that is not. The model is a stand-in with Monaco's
// version rule; e2e/edit-files.spec.ts runs the same things on the real one.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileReadOk, FileReadResult, FileWriteRequest, FileWriteResult } from '../../../shared/ipc/fs';
import { FakeModel } from './edit-buffer.fake';
import { documentReadOptions, resetDocumentEncodings } from './document-encoding';
import {
  bufferOf,
  closeBuffer,
  EditBuffer,
  isUnsaved,
  LIVE_TEXT_MS,
  LOOK_AGAIN_MS,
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

// E43 step 6a (issue 2106): neither the AI's write nor the user's edit is lost silently
describe('the clash guard', () => {
  const NAMED = { session: 'card-1', name: 'ledger-core' };
  /** the disk as main sees it: it compares, writes, and is read again */
  let disk: LoadedFile;
  /** what the next reads answer instead of the disk */
  let reads: FileReadResult[];
  const readOf = (f: LoadedFile): FileReadOk => ({
    ok: true, path: f.path, text: f.text, size: f.text.length, truncated: false, encoding: f.encoding,
    edit: { root: f.root, version: f.version, bom: f.bom, ...(f.writer ? { writer: f.writer } : {}) },
  });
  beforeEach(() => {
    reads = [];
    const refuseOrSave = async (req: FileWriteRequest): Promise<FileWriteResult> => {
      if (req.base !== disk.version.hash) return { ok: false, reason: 'changed' };
      disk = file(req.text);
      return saved(req.text);
    };
    write.mockImplementation(refuseOrSave);
    const read = async (): Promise<FileReadResult> => reads.shift() ?? readOf(disk);
    Object.assign((window as unknown as { switchboard: { files: object } }).switchboard.files, { read });
  });
  function typed(text = 'one') {
    disk = file(text);
    const it = open(text);
    it.model.edit(1, 1, 1, 1, 'X');
    return it;
  }
  const theirsOf = (b: EditBuffer): LoadedFile => {
    const theirs = b.getState().clash?.theirs;
    if (!theirs) throw new Error('nothing to choose');
    return theirs;
  };

  it('shows what the disk has and who wrote it, with all three texts at hand', () => {
    const { buffer } = typed();
    expect(buffer.getState().clash).toBeNull();
    buffer.sees(file('theirs', { writer: NAMED }));
    expect(theirsOf(buffer)).toMatchObject({ text: 'theirs', writer: NAMED });
    expect(buffer.loaded.text).toBe('one');
    expect(buffer.currentText()).toBe('Xone');
  });

  it('is not there without unsaved text, and goes when it is undone', () => {
    const { buffer, model } = typed();
    buffer.sees(file('theirs'));
    model.undo();
    expect(buffer.getState()).toMatchObject({ clash: null, stale: true });
  });

  it('a name that comes later is added; one that is there is not taken away', () => {
    const { buffer } = typed();
    buffer.sees(file('theirs'));
    expect(theirsOf(buffer).writer).toBeUndefined();
    buffer.sees(file('theirs', { writer: NAMED }));
    expect(theirsOf(buffer).writer).toEqual(NAMED);
    buffer.sees(file('theirs'));
    expect(theirsOf(buffer).writer).toEqual(NAMED);
    // another version is somebody else's until it is said whose
    buffer.sees(file('newer'));
    expect(theirsOf(buffer).writer).toBeUndefined();
  });

  it('a save after a change nobody saw writes nothing, and brings the bar', async () => {
    const { buffer } = typed();
    disk = file('theirs', { writer: NAMED });
    expect(await buffer.save()).toBe(false);
    expect(disk.text).toBe('theirs');
    expect(theirsOf(buffer)).toMatchObject({ text: 'theirs', writer: NAMED });
    expect(buffer.getState().problem?.reason).toBe('changed');
    expect(buffer.currentText()).toBe('Xone');
    // and again, for as long as nothing is chosen
    expect(await buffer.save()).toBe(false);
    expect(disk.text).toBe('theirs');
  });

  it('Keep mine: the next save writes over the version it was said about', async () => {
    const { buffer } = typed();
    disk = file('theirs');
    buffer.sees(disk);
    expect(buffer.keepMine(theirsOf(buffer))).toBe(true);
    expect(buffer.getState()).toMatchObject({ clash: null, dirty: true, problem: null });
    expect(disk.text).toBe('theirs'); // nothing is written until it is saved
    expect(await buffer.save()).toBe(true);
    expect(disk.text).toBe('Xone');
    expect(buffer.getState()).toMatchObject({ clash: null, dirty: false, stale: false });
  });

  it('...and over no other: seen or unseen, a newer version brings the bar back', async () => {
    const { buffer } = typed();
    buffer.sees(file('theirs'));
    buffer.keepMine(theirsOf(buffer));
    disk = file('newer');
    expect(await buffer.save()).toBe(false);
    expect(disk.text).toBe('newer');
    expect(theirsOf(buffer).text).toBe('newer');
    buffer.keepMine(theirsOf(buffer));
    buffer.sees(file('newest'));
    expect(theirsOf(buffer).text).toBe('newest');
  });

  it('an answer to a bar that has moved on is not taken', () => {
    const { buffer } = typed();
    buffer.sees(file('theirs'));
    const old = theirsOf(buffer);
    buffer.sees(file('newer'));
    expect(buffer.keepMine(old)).toBe(false);
    expect(buffer.takeTheirs(old)).toBe(false);
    expect(buffer.currentText()).toBe('Xone');
    expect(theirsOf(buffer).text).toBe('newer');
  });

  it('kept, then the disk goes back to what was loaded: the save is an ordinary one', async () => {
    const { buffer } = typed();
    buffer.sees(file('theirs'));
    buffer.keepMine(theirsOf(buffer));
    buffer.sees(file('one'));
    expect(buffer.getState().clash).toBeNull();
    disk = file('one');
    expect(await buffer.save()).toBe(true);
  });

  it('kept, then undone: the file on disk is what is shown, as nothing here differs from what was loaded', () => {
    const { buffer, model } = typed();
    buffer.sees(file('theirs'));
    buffer.keepMine(theirsOf(buffer));
    model.undo();
    expect(buffer.getState()).toMatchObject({ dirty: false, stale: true });
  });

  it('Take theirs: the text is the disk’s, saved, and Undo brings the typing back', async () => {
    const { buffer, model } = typed('one\r\ntwo\nthree');
    const mine = buffer.currentText();
    disk = file('theirs\nand more');
    buffer.sees(disk);
    const kept = vi.fn((reload: () => void) => reload());
    buffer.keepPlace = kept;
    expect(buffer.takeTheirs(theirsOf(buffer))).toBe(true);
    expect(kept).toHaveBeenCalledOnce();
    expect(buffer.currentText()).toBe('theirs\nand more');
    expect(buffer.getState()).toMatchObject({ clash: null, dirty: false, stale: false, text: 'theirs\nand more' });
    model.undo();
    // to the character, line endings included
    expect(buffer.currentText()).toBe(mine);
    expect(buffer.getState()).toMatchObject({ clash: null, dirty: true });
    // all the way back is not what the disk has either
    model.undo();
    expect(buffer.dirty).toBe(true);
    model.redo();
    model.redo();
    expect(buffer.dirty).toBe(false);
    model.undo();
    expect(await buffer.save()).toBe(true);
    expect(disk.text).toBe(mine);
  });

  it('Take theirs, and the session writes again: Undo still reaches the typing', () => {
    const { buffer, model } = typed('one\r\ntwo\nthree');
    const mine = buffer.currentText();
    buffer.sees(file('theirs'));
    buffer.takeTheirs(theirsOf(buffer));
    buffer.sees(file('theirs\nand more'));
    buffer.sees(file('theirs\nand more\r\nstill'));
    expect(buffer.currentText()).toBe('theirs\nand more\r\nstill');
    expect(buffer.getState()).toMatchObject({ clash: null, dirty: false, stale: false });
    for (let i = 0; i < 3; i += 1) model.undo();
    expect(buffer.currentText()).toBe(mine);
    expect(buffer.dirty).toBe(true);
    for (let i = 0; i < 3; i += 1) model.redo();
    expect(buffer.currentText()).toBe('theirs\nand more\r\nstill');
    expect(buffer.dirty).toBe(false);
  });

  it('with nothing left to undo, a reload is not something to undo either', () => {
    const { buffer, model } = typed();
    model.undo();
    buffer.sees(file('theirs'));
    model.undo(); // one Ctrl+Z too many
    expect(buffer.currentText()).toBe('theirs');
    expect(buffer.dirty).toBe(false);
  });

  it.each([
    ['one\ntwo\nthree', 'one\nTWO\nthree'],
    ['one\ntwo', 'one\ntwo\nthree\nfour'],
    ['one\ntwo\nthree', 'one\nthree'],
    ['one\ntwo', 'zero\none\ntwo'],
    ['a\na\na', 'a\na'],
    ['a', 'a\na\na'],
    ['one\ntwo', ''],
    ['', 'one\r\ntwo\r\n'],
    ['one', 'one'],
  ])('only the lines that differ are replaced: %j to %j', (from, to) => {
    const { buffer, model } = open(from);
    model.edit(1, 1, 1, 1, 'X');
    buffer.sees(file(`${to}?`)); // somebody writes, twice
    buffer.takeTheirs(theirsOf(buffer));
    buffer.sees(file(to));
    expect(buffer.currentText()).toBe(to);
    expect(buffer.dirty).toBe(false);
    model.undo();
    model.undo();
    expect(buffer.currentText()).toBe(`X${from}`);
  });

  it('Take theirs takes its encoding too, and works with no editor open', () => {
    const buffer = new EditBuffer(file('one'));
    buffer.setFormat('utf-8', true);
    buffer.sees(file('theirs', { encoding: 'windows-1252' }));
    expect(buffer.takeTheirs(theirsOf(buffer))).toBe(true);
    expect(buffer.getState()).toMatchObject({ dirty: false, encoding: 'windows-1252', bom: false, text: 'theirs' });
  });

  // step 6b (issue 2107)
  describe('undone past a version the panel followed by itself', () => {
    /** typed and saved, then the session wrote; one Undo from the text before that */
    async function followed() {
      const it = typed();
      expect(await it.buffer.save()).toBe(true);
      disk = file('Xone\ntheirs', { writer: NAMED });
      it.buffer.sees(disk);
      expect(it.buffer.getState()).toMatchObject({ dirty: false, clash: null });
      it.model.undo();
      vi.advanceTimersByTime(LIVE_TEXT_MS);
      return it;
    }
    beforeEach(() => void vi.useFakeTimers());

    it('the bar says so, and a save writes nothing until it is answered', async () => {
      const { buffer, model } = await followed();
      expect(buffer.currentText()).toBe('Xone');
      expect(buffer.getState().clash).toMatchObject({ undone: true, theirs: { text: 'Xone\ntheirs', writer: NAMED } });
      const writes = write.mock.calls.length;
      expect(await buffer.save()).toBe(false);
      expect(write).toHaveBeenCalledTimes(writes);
      expect(disk.text).toBe('Xone\ntheirs');
      expect(buffer.getState().problem?.reason).toBe('changed');
      // typed on from there, it is still from before
      model.edit(1, 1, 1, 1, 'Y');
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('Xone\ntheirs');
    });

    it('redone, there is nothing to ask', async () => {
      const { buffer, model } = await followed();
      model.redo();
      expect(buffer.getState()).toMatchObject({ dirty: false, clash: null });
      model.edit(1, 1, 1, 1, 'Y');
      expect(await buffer.save()).toBe(true);
      expect(disk.text).toBe('YXone\ntheirs');
    });

    it('Keep mine saves it, and that is the end of the question', async () => {
      const { buffer, model } = await followed();
      expect(buffer.keepMine(theirsOf(buffer))).toBe(true);
      expect(buffer.getState().clash).toBeNull();
      expect(await buffer.save()).toBe(true);
      expect(disk.text).toBe('Xone');
      model.edit(1, 1, 1, 1, 'Y');
      expect(await buffer.save()).toBe(true);
      expect(disk.text).toBe('YXone');
    });

    it('Take theirs brings the newer one back', async () => {
      const { buffer } = await followed();
      expect(buffer.takeTheirs(theirsOf(buffer))).toBe(true);
      expect(buffer.currentText()).toBe('Xone\ntheirs');
      expect(buffer.getState()).toMatchObject({ dirty: false, clash: null });
    });

    it('still asked after a save of the newer text: that one has their change in it', async () => {
      const { buffer, model } = await followed();
      model.redo();
      model.edit(1, 1, 1, 1, 'Y');
      await buffer.save();
      model.undo();
      vi.advanceTimersByTime(LIVE_TEXT_MS);
      expect(buffer.getState().clash).toBeNull(); // only its own typing is undone
      model.undo();
      vi.advanceTimersByTime(LIVE_TEXT_MS);
      expect(buffer.getState().clash?.undone).toBe(true);
      expect(await buffer.save()).toBe(false);
    });

    it('changed on disk as well, and changed back unseen: not saved over either', async () => {
      const { buffer } = await followed();
      buffer.sees(file('newer'));
      expect(theirsOf(buffer).text).toBe('newer');
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('Xone\ntheirs');
    });
  });

  describe('compare and merge', () => {
    function compared() {
      const it = typed();
      disk = file('theirs');
      it.buffer.sees(disk);
      it.buffer.compare(true);
      return it;
    }

    it('is up only while there are two versions to compare', () => {
      const { buffer } = typed();
      buffer.compare(true);
      expect(buffer.getState().comparing).toBe(false);
      buffer.sees(file('theirs'));
      expect(buffer.getState().comparing).toBe(false); // that was not about this
      buffer.compare(true);
      expect(buffer.getState().comparing).toBe(true);
      buffer.sees(null); // no longer text
      expect(buffer.getState().comparing).toBe(false);
      buffer.sees(file('newer'));
      expect(buffer.getState().comparing).toBe(true); // and back to the merge
      buffer.compare(false);
      expect(buffer.getState()).toMatchObject({ comparing: false, dirty: true });
      expect(theirsOf(buffer).text).toBe('newer');
      expect(buffer.currentText()).toBe('Xone');
    });

    it('a piece of theirs is an ordinary edit: unsaved, and Undo takes it back', () => {
      const { buffer, model } = compared();
      const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 5 };
      buffer.edit([{ range, text: 'theirs' }]);
      expect(buffer.currentText()).toBe('theirs');
      expect(buffer.getState()).toMatchObject({ dirty: true, comparing: true });
      model.undo();
      expect(buffer.currentText()).toBe('Xone');
    });

    it('is saved only when every difference has an answer', async () => {
      const { buffer } = compared();
      buffer.settled = () => null;
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('theirs');
      expect(buffer.getState()).toMatchObject({ comparing: true, dirty: true });
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      expect(await buffer.save()).toBe(true);
      expect(disk.text).toBe('Xone');
      expect(buffer.getState()).toMatchObject({ comparing: false, clash: null, dirty: false });
    });

    it('the disk moved on before the save landed: nothing is written, and the newer one is compared', async () => {
      const { buffer } = compared();
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      disk = file('newer');
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('newer');
      expect(buffer.getState()).toMatchObject({ comparing: true, dirty: true });
      expect(theirsOf(buffer).text).toBe('newer');
      // those answers were about the last one
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('newer');
      expect(buffer.currentText()).toBe('Xone');
    });

    it('a save that failed keeps the merge up, says why, and its answers were for that save only', async () => {
      const { buffer, model } = compared();
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      write.mockResolvedValueOnce({ ok: false, reason: 'failed' });
      expect(await buffer.save()).toBe(false);
      expect(buffer.getState()).toMatchObject({ comparing: true, dirty: true, problem: { reason: 'failed' } });
      model.edit(1, 1, 1, 1, 'Y');
      buffer.settled = () => null; // that has no answer yet
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('theirs');
    });

    it('answered for one version, refused for the next, and back to the first: asked again', async () => {
      const { buffer } = compared();
      const first = theirsOf(buffer);
      buffer.settled = () => first;
      disk = file('newer');
      expect(await buffer.save()).toBe(false);
      disk = file('theirs');
      buffer.sees(disk);
      buffer.settled = () => null;
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('theirs');
    });

    it('changed while a save is being tried again: not written under the answers from before', async () => {
      const { buffer, model } = compared();
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      write.mockImplementationOnce(async () => {
        await Promise.resolve(); // main is another process
        model.edit(1, 1, 1, 1, 'Y');
        return { ok: false, reason: 'changed' }; // only touched
      });
      write.mockClear();
      expect(await buffer.save()).toBe(false);
      expect(write).toHaveBeenCalledOnce();
      expect(disk.text).toBe('theirs');
      expect(buffer.getState()).toMatchObject({ comparing: true, dirty: true, problem: { reason: 'busy' } });
    });

    it('undone to what was loaded: the disk is not followed over it, and Redo still works', () => {
      const { buffer, model } = compared();
      model.undo();
      expect(buffer.unsaved).toBe(true); // closing asks: which of the two is not settled
      expect(buffer.getState()).toMatchObject({ comparing: true, dirty: true, clash: { theirs: { text: 'theirs' } } });
      buffer.sees(file('newer'));
      expect(buffer.currentText()).toBe('one');
      expect(theirsOf(buffer).text).toBe('newer');
      model.redo();
      expect(buffer.currentText()).toBe('Xone');
      // left like that, it is a file with nothing unsaved again
      model.undo();
      buffer.compare(false);
      expect(buffer.getState()).toMatchObject({ comparing: false, clash: null, dirty: false, stale: true });
    });

    it('undone to what was loaded, with an answer given: leaving keeps both, and saves nothing', async () => {
      const { buffer, model } = compared();
      model.undo();
      const about = theirsOf(buffer);
      const hunk = { theirs: { start: 1, end: 2 }, mine: { start: 1, end: 2 } };
      buffer.answers = { hash: about.version.hash, version: 1, kept: [{ ...hunk, lines: 'x' }] };
      buffer.compare(false);
      expect(buffer.getState()).toMatchObject({ comparing: false, dirty: true, clash: { theirs: { text: 'theirs' } } });
      buffer.sees(disk);
      expect(buffer.currentText()).toBe('one');
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('theirs');
      expect(buffer.answers?.kept).toHaveLength(1);
      // the whole-file answer on the bar holds for such text too
      expect(buffer.keepMine(theirsOf(buffer))).toBe(true);
      expect(buffer.getState()).toMatchObject({ clash: null, dirty: true });
      expect(await buffer.save()).toBe(true);
      expect(disk.text).toBe('one');
      expect(buffer.getState()).toMatchObject({ clash: null, dirty: false, stale: false });
      expect(buffer.answers).toBeNull();
    });

    it('undone to what was loaded, and a save with something still open: refused, and says so', async () => {
      const { buffer, model } = compared();
      model.undo();
      buffer.settled = () => null;
      expect(await buffer.save()).toBe(false);
      expect(disk.text).toBe('theirs');
      expect(buffer.getState().problem?.reason).toBe('changed');
    });

    it('a save that failed, then undone, then the disk put back: nothing is left to say', async () => {
      const { buffer, model } = compared();
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      write.mockResolvedValueOnce({ ok: false, reason: 'failed' });
      await buffer.save();
      model.undo();
      buffer.sees(file('one'));
      expect(buffer.getState()).toMatchObject({ comparing: false, clash: null, dirty: false, problem: null });
    });

    it('merged and saved, and the session writes again before that ends: the compare closes, the file is followed', async () => {
      const { buffer } = compared();
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      write.mockImplementationOnce(async (req) => {
        await Promise.resolve();
        buffer.sees(file('newer'));
        return saved(req.text);
      });
      expect(await buffer.save()).toBe(true);
      expect(buffer.getState()).toMatchObject({ comparing: false, clash: null, dirty: false, stale: true });
    });

    it('undone to what was loaded, and every difference kept: that is saved', async () => {
      const { buffer, model } = compared();
      model.undo();
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      expect(await buffer.save()).toBe(true);
      expect(disk.text).toBe('one');
      expect(buffer.getState()).toMatchObject({ comparing: false, clash: null, dirty: false });
    });

    it('keeps the encoding, BOM and mixed line endings of the text being edited', async () => {
      disk = file('one\r\ntwo\nthree', { encoding: 'utf-16le', bom: true });
      const { buffer, model } = open(disk.text, { encoding: 'utf-16le', bom: true });
      model.edit(1, 1, 1, 1, 'X');
      disk = file('one\nTWO\nthree');
      buffer.sees(disk);
      buffer.compare(true);
      buffer.edit([
        { range: { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 }, text: 'TWO' },
      ]);
      const about = theirsOf(buffer);
      buffer.settled = () => about;
      expect(await buffer.save()).toBe(true);
      expect(write.mock.lastCall?.[0]).toMatchObject({
        text: 'Xone\r\nTWO\nthree', encoding: 'utf-16le', bom: true, base: 'h:one\nTWO\nthree',
      });
    });
  });

  it('something that is no longer text: the typing stays and nothing is offered', () => {
    const { buffer } = typed();
    buffer.sees(null);
    expect(buffer.getState().clash).toEqual({ theirs: null });
    expect(buffer.currentText()).toBe('Xone');
  });

  describe('a save that finds a file it cannot look at yet', () => {
    const unreadable: FileReadResult = { ok: false, reason: 'unreadable' };
    async function saveAndWait(buffer: EditBuffer): Promise<boolean> {
      vi.useFakeTimers();
      const done = buffer.save();
      await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS * 10);
      return done;
    }

    it('half written, or held by another program: it looks again, and asks about the whole one', async () => {
      const { buffer } = typed();
      disk = file('theirs');
      reads = [{ ...readOf(file('th')), unfinished: true }, unreadable];
      expect(await saveAndWait(buffer)).toBe(false);
      expect(theirsOf(buffer).text).toBe('theirs');
    });

    it('held for longer: it says so, and does not call the file one that cannot be edited', async () => {
      const { buffer } = typed();
      disk = file('theirs');
      reads = Array.from({ length: 20 }, () => unreadable);
      expect(await saveAndWait(buffer)).toBe(false);
      expect(buffer.getState()).toMatchObject({ clash: null, dirty: true, problem: { reason: 'busy' } });
      // the next try finds it, and asks
      reads = [];
      expect(await saveAndWait(buffer)).toBe(false);
      expect(theirsOf(buffer).text).toBe('theirs');
    });

    it('deleted, or its session closed: the reason is that', async () => {
      const { buffer } = typed();
      disk = file('theirs');
      reads = [{ ok: false, reason: 'not-found' }];
      await buffer.save();
      expect(buffer.getState().problem?.reason).toBe('not-found');
      reads = [{ ...readOf(disk), edit: undefined, editRefusal: 'outside' }];
      await buffer.save();
      expect(buffer.getState().problem?.reason).toBe('out-of-scope');
    });

    it('closed while it is looking: nothing more is written', async () => {
      const { buffer } = typed();
      disk = file('theirs');
      buffer.sees(disk);
      buffer.keepMine(theirsOf(buffer));
      write.mockResolvedValueOnce({ ok: false, reason: 'changed' }); // the same bytes, being written again
      reads = [{ ...readOf(disk), unfinished: true }];
      vi.useFakeTimers();
      const done = buffer.save();
      await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS / 2);
      buffer.dispose();
      await vi.advanceTimersByTimeAsync(LOOK_AGAIN_MS * 10);
      await done;
      expect(write).toHaveBeenCalledOnce();
      expect(disk.text).toBe('theirs');
    });

    it('an answer older than what the panel has seen since is dropped', async () => {
      const { buffer } = typed();
      disk = file('newer');
      const files = (window as unknown as { switchboard: { files: { read: unknown } } }).switchboard.files;
      files.read = async () => {
        buffer.sees(file('newer')); // the watch got there first
        return readOf(file('older'));
      };
      expect(await buffer.save()).toBe(false);
      expect(theirsOf(buffer).text).toBe('newer');
    });
  });

  it('a refusal goes when the file is put back as it was', async () => {
    const { buffer } = typed();
    disk = file('theirs');
    await buffer.save();
    expect(buffer.getState().problem?.reason).toBe('changed');
    buffer.sees(file('one'));
    expect(buffer.getState()).toMatchObject({ clash: null, problem: null, dirty: true });
  });

  it('refused although the bytes are the same (only touched): saved after all', async () => {
    const { buffer } = typed();
    write.mockResolvedValueOnce({ ok: false, reason: 'changed' });
    expect(await buffer.save()).toBe(true);
    expect(disk.text).toBe('Xone');
    // but not for ever
    write.mockResolvedValue({ ok: false, reason: 'changed' });
    write.mockClear();
    const { buffer: stuck } = typed();
    expect(await stuck.save()).toBe(false);
    expect(write).toHaveBeenCalledTimes(4);
    expect(stuck.getState()).toMatchObject({ clash: null, problem: { reason: 'busy' } });
  });

  describe('while a save is running', () => {
    /** a save main has not answered yet */
    function saving() {
      const { buffer, model } = typed();
      let answer: (r: FileWriteResult) => void = () => undefined;
      write.mockImplementationOnce(() => new Promise((r) => (answer = r)));
      const done = buffer.save();
      return { buffer, model, done, answer: (r: FileWriteResult) => answer(r) };
    }

    it('the watch seeing that very save raises nothing, even with more typed meanwhile', async () => {
      const { buffer, model, done, answer } = saving();
      model.edit(1, 1, 1, 1, 'Y');
      buffer.sees(file('Xone'));
      expect(buffer.getState().clash).toBeNull();
      answer(saved('Xone'));
      await done;
      expect(buffer.getState()).toMatchObject({ clash: null, dirty: true, stale: false });
    });

    it('somebody writing after it is noticed when it ends', async () => {
      const { buffer, model, done, answer } = saving();
      buffer.sees(file('theirs'));
      answer(saved('Xone'));
      model.edit(1, 1, 1, 1, 'Y');
      await done;
      expect(theirsOf(buffer).text).toBe('theirs');
      expect(buffer.loaded.text).toBe('Xone');
    });

    it('a bar that was up stays up, and takes no answer until the save has its own', async () => {
      const { buffer } = typed();
      disk = file('theirs');
      buffer.sees(disk);
      const theirs = theirsOf(buffer);
      const done = buffer.save();
      expect(buffer.getState()).toMatchObject({ saving: true, clash: { theirs } });
      expect(buffer.keepMine(theirs)).toBe(false);
      expect(await done).toBe(false);
      expect(buffer.keepMine(theirsOf(buffer))).toBe(true);
    });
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

describe('while a session is writing the file (step 6c)', () => {
  const core = { session: 'card-1', name: 'ledger-core' };

  it('nothing is saved, it says who is writing, and the text stays', async () => {
    const { buffer, model } = open('one');
    model.edit(1, 1, 1, 1, 'my ');
    buffer.hold([core]);
    expect(buffer.getState()).toMatchObject({ held: true, dirty: true, problem: null });
    expect(await buffer.save()).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(buffer.getState().problem).toEqual({ reason: 'session-writing', by: [core] });
    expect(buffer.currentText()).toBe('my one');
    buffer.hold([]);
    expect(buffer.getState()).toMatchObject({ held: false, dirty: true, problem: null });
    expect(await buffer.save()).toBe(true);
  });

  it('a dropped key is explained once, in a file with nothing unsaved too', () => {
    const { buffer } = open('one');
    buffer.refuseTyping();
    expect(buffer.getState().problem).toBeNull();
    buffer.hold([core]);
    buffer.refuseTyping();
    const said = buffer.getState().problem;
    expect(said?.reason).toBe('session-typing');
    buffer.refuseTyping();
    expect(buffer.getState().problem).toBe(said);
    buffer.hold([]);
    expect(buffer.getState().problem).toBeNull();
  });

  it('what was said before the lock is said again after it', async () => {
    const { buffer, model } = open('one');
    buffer.setFormat('windows-1252', false);
    model.edit(1, 1, 1, 1, String.fromCodePoint(0x1f600));
    const refused = { reason: 'unencodable' as const, char: String.fromCodePoint(0x1f600), line: 1 };
    await buffer.save(async () => ({ ok: false, ...refused }) as never);
    const before = buffer.getState().problem;
    expect(before?.reason).toBe('unencodable');
    buffer.hold([core]);
    buffer.refuseTyping();
    await buffer.save();
    expect(buffer.getState().problem?.reason).toBe('session-writing');
    buffer.hold([]);
    expect(buffer.getState().problem).toEqual(before);
  });

  it('what the session wrote is still followed, or asked about, meanwhile', () => {
    const clean = open('one').buffer;
    clean.hold([core]);
    clean.sees(file('theirs'));
    expect(clean.currentText()).toBe('theirs');
    const { buffer, model } = open('one');
    model.edit(1, 1, 1, 1, 'my ');
    buffer.hold([core]);
    buffer.sees(file('theirs'));
    expect(buffer.getState().clash?.theirs?.text).toBe('theirs');
    expect(buffer.currentText()).toBe('my one');
  });

  it('a save that failed for another reason keeps its own message', async () => {
    const { buffer, model } = open('one');
    write.mockResolvedValueOnce({ ok: false, reason: 'busy' });
    model.edit(1, 1, 1, 1, 'my ');
    await buffer.save();
    buffer.hold([core]);
    buffer.hold([]);
    expect(buffer.getState().problem?.reason).toBe('busy');
  });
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
