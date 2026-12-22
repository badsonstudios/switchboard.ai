// @vitest-environment jsdom
// Everything that remembers a file by its path follows a rename (E43 step 8).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceFileChange, anyOf, isAt, learnRealPath, pathAfter, subscribeFileChanges } from './file-changes';
import { bufferOf, openBuffer, resetBuffers, subscribeSaves, unsavedFiles, type LoadedFile } from './edit-buffer';
import { FakeModel } from './edit-buffer.fake';
import { documentPanels, planDocumentOpen, renameDocumentPanel, resetDocumentPanels } from './document-panels';
import { chooseDocumentEncoding, documentReadOptions, resetDocumentEncodings } from './document-encoding';
import { rememberedOpenDirs, rememberOpenDirs, resetExplorerMemory } from './explorer-memory';
import { getFileList, readFileList, resetFileLists } from './file-lists';
import { noteOpenedFile, recentUnder, resetRecentFiles } from './recent-files';
import { knownKind, rememberKind } from './link-path-cache';

const moved = (from: string, to: string): void => announceFileChange({ type: 'moved', from, to });
const gone = (...paths: string[]): void => announceFileChange({ type: 'gone', paths });
const platform = (name: string): void => {
  (window as unknown as { switchboard: Record<string, unknown> }).switchboard.platform = name;
};
let files: Record<string, unknown>;

beforeEach(() => {
  files = {};
  (window as unknown as { switchboard: unknown }).switchboard = { platform: 'linux', files };
});
afterEach(() => {
  resetBuffers();
  resetDocumentPanels();
  resetDocumentEncodings();
  resetExplorerMemory();
  resetFileLists();
  resetRecentFiles();
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('pathAfter', () => {
  it('moves the file itself, and what is in a folder; a longer name is another file', () => {
    expect(pathAfter('/p/a.txt', '/p/a.txt', '/p/b.txt')).toBe('/p/b.txt');
    expect(pathAfter('/p/src/deep/x.ts', '/p/src', '/p/lib')).toBe('/p/lib/deep/x.ts');
    expect(pathAfter('/p/src2/x.ts', '/p/src', '/p/lib')).toBe('/p/src2/x.ts');
    expect(pathAfter('/p', '/p/src', '/p/lib')).toBe('/p');
  });

  it('takes the other slash and another case for the same place where the disk does', () => {
    platform('win32');
    expect(pathAfter('C:/P/SRC/x.ts', 'C:\\p\\src', 'C:\\p\\lib')).toBe('C:\\p\\lib/x.ts');
    platform('linux');
    expect(pathAfter('/P/x.ts', '/p', '/q')).toBe('/P/x.ts');
  });

  it('knows a file opened through a link by its real path', () => {
    learnRealPath('/link/a.txt', '/real/a.txt');
    expect(isAt('/link/a.txt', '/real')).toBe(true);
    expect(pathAfter('/link/a.txt', '/real/a.txt', '/real/b.txt')).toBe('/real/b.txt');
    learnRealPath('/link/a.txt', '/link/a.txt');
    expect(isAt('/link/a.txt', '/real')).toBe(false);
  });

  it('one listener that throws does not keep it from the rest', () => {
    const heard = vi.fn();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const off = [subscribeFileChanges(() => { throw new Error('no'); }), subscribeFileChanges(heard)];
    moved('/a', '/b');
    expect(heard).toHaveBeenCalledOnce();
    off.forEach((f) => f());
    quiet.mockRestore();
  });
});

describe('anyOf', () => {
  it('says what isAt says, for many places at once', () => {
    const places = ['/p/a', 'C:\\Work\\b', '/real'];
    learnRealPath('/link/x.txt', '/real/x.txt');
    const isIn = anyOf(places);
    for (const path of ['/p/a', '/p/a/deep/x', '/p/ab', '/p', '/', 'C:/Work/b/c', 'C:\\Work', '/link/x.txt', '/link/y.txt', '']) {
      expect(isIn(path), path).toBe(places.some((p) => isAt(path, p)));
    }
    expect(isIn('/p/a/deep/x')).toBe(true);
    expect(isIn('/link/x.txt')).toBe(true);
  });
});

describe('an open editor', () => {
  const loaded = (path: string, text = 'one'): LoadedFile => ({
    path,
    root: '/p',
    version: { mtimeMs: 1, size: text.length, hash: `h:${text}` },
    text,
    encoding: 'utf-8',
    bom: false,
  });
  const open = (path: string): FakeModel => openBuffer('doc-1', loaded(path)).modelFrom((t) => new FakeModel(t));
  const version = (text: string): { mtimeMs: number; size: number; hash: string } => ({ mtimeMs: 2, size: text.length, hash: `h:${text}` });

  it('keeps its text, its undo and what is unsaved; main hears the new name', async () => {
    const setUnsaved = vi.fn();
    files.setUnsaved = setUnsaved;
    const model = open('/p/src/a.txt');
    model.edit(1, 1, 1, 1, 'X');
    moved('/p/src', '/p/lib');
    await Promise.resolve();
    const buffer = bufferOf('doc-1')!;
    expect(buffer.loaded.path).toBe('/p/lib/a.txt');
    expect(buffer.currentText()).toBe('Xone');
    expect(unsavedFiles()).toEqual(['/p/lib/a.txt']);
    expect(setUnsaved).toHaveBeenLastCalledWith(['/p/lib/a.txt']);
    model.undo();
    expect(buffer.currentText()).toBe('one');
    expect(buffer.dirty).toBe(false);
  });

  it('a save that was on its way when the file was renamed goes to the new name', async () => {
    const asked: string[] = [];
    files.write = vi.fn(async (req: { path: string; text: string }) => {
      asked.push(req.path);
      if (req.path === '/p/a.txt') {
        moved('/p/a.txt', '/p/b.txt');
        return { ok: false, reason: 'not-found' };
      }
      return { ok: true, version: version(req.text) };
    });
    open('/p/a.txt').edit(1, 1, 1, 1, 'X');
    expect(await bufferOf('doc-1')!.save()).toBe(true);
    expect(asked).toEqual(['/p/a.txt', '/p/b.txt']);
  });

  it('a save that landed just before the rename is told of under the new name', async () => {
    const said: string[] = [];
    const off = subscribeSaves((s) => said.push(s.path));
    files.write = async (req: { text: string }) => {
      moved('/p/a.txt', '/p/b.txt');
      return { ok: true, version: version(req.text) };
    };
    open('/p/a.txt').edit(1, 1, 1, 1, 'X');
    expect(await bufferOf('doc-1')!.save()).toBe(true);
    expect(bufferOf('doc-1')!.loaded).toMatchObject({ path: '/p/b.txt', text: 'Xone' });
    expect(said).toEqual(['/p/b.txt']);
    off();
  });

  describe('putting a deleted file back', () => {
    const EMPTY = version('');
    it('makes it, and saves over that empty file and no other', async () => {
      files.create = vi.fn(async () => ({ ok: true, path: '/p/src/a.txt', version: EMPTY }));
      files.write = vi.fn(async (req: { text: string }) => ({ ok: true, version: version(req.text) }));
      open('/p/src/a.txt').edit(1, 1, 1, 1, 'X');
      expect(await bufferOf('doc-1')!.saveBack()).toBe(true);
      expect(files.create).toHaveBeenCalledWith({ root: '/p', dir: '/p/src/', name: 'a.txt', kind: 'file' });
      expect(files.write).toHaveBeenCalledWith(expect.objectContaining({ path: '/p/src/a.txt', text: 'Xone', base: EMPTY.hash }));
      expect(unsavedFiles()).toEqual([]);
    });

    it.each([
      ['exists', 'name-taken'],
      ['not-found', 'folder-gone'],
      ['out-of-scope', 'out-of-scope'],
      ['busy', 'failed'],
    ])('refused as %s: the text stays unsaved, and nothing is written', async (reason, said) => {
      files.create = async () => ({ ok: false, reason });
      files.write = vi.fn();
      open('/p/a.txt').edit(1, 1, 1, 1, 'X');
      const buffer = bufferOf('doc-1')!;
      expect(await buffer.saveBack()).toBe(false);
      expect(buffer.getState().problem?.reason).toBe(said);
      expect(buffer.currentText()).toBe('Xone');
      expect(files.write).not.toHaveBeenCalled();
    });

    it('made, but the save failed: a later save goes over the empty file it made', async () => {
      files.create = async () => ({ ok: true, path: '/p/a.txt', version: EMPTY });
      const write = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'busy' });
      files.write = write;
      open('/p/a.txt').edit(1, 1, 1, 1, 'X');
      const buffer = bufferOf('doc-1')!;
      expect(await buffer.saveBack()).toBe(false);
      write.mockResolvedValueOnce({ ok: true, version: version('Xone') });
      expect(await buffer.save()).toBe(true);
      expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ base: EMPTY.hash }));
    });
  });
});

describe('what is remembered by path', () => {
  it('a renamed panel is the one the new name finds', () => {
    const { id } = planDocumentOpen('/p/a.txt', 'card');
    renameDocumentPanel(id, '/p/b.txt');
    expect(planDocumentOpen('/p/b.txt')).toMatchObject({ action: 'focus', id, attributionCardId: 'card' });
    expect(documentPanels()).toHaveLength(1);
  });

  it('the chosen encoding, the open folders and the recent files go along', () => {
    chooseDocumentEncoding('/p/src/a.txt', 'windows-1252');
    rememberOpenDirs('/p', ['/p/src', '/p/src/deep', '/p/docs']);
    noteOpenedFile('/p/src/a.txt');
    moved('/p/src', '/p/lib');
    expect(documentReadOptions('/p/lib/a.txt')).toEqual({ encoding: 'windows-1252' });
    expect(documentReadOptions('/p/src/a.txt')).toBeUndefined();
    expect(rememberedOpenDirs('/p')).toEqual(['/p/lib', '/p/lib/deep', '/p/docs']);
    expect(recentUnder('/p', [{ path: 'lib/a.txt' }])).toEqual(['lib/a.txt']);
    gone('/p/lib');
    expect(rememberedOpenDirs('/p')).toEqual(['/p/docs']);
  });

  it('a link in a reply is asked about again', () => {
    rememberKind('/p/a.txt', 'file');
    gone('/p/a.txt');
    expect(knownKind('/p/a.txt')).toBeUndefined();
  });
});

describe('quick-open’s list', () => {
  const names = (): string[] | undefined => getFileList('/p').list?.files.map((f) => f.path);
  const answer = (...list: string[]): unknown => ({ ok: true, root: '/p', files: list, cut: null, cap: 9 });

  it('drops what was deleted and has the new name of what was renamed', async () => {
    files.listFiles = async () => answer('a.txt', 'src/b.ts', 'src/deep/c.ts', 'src2/d.ts');
    await readFileList('/p');
    moved('/p/src', '/p/lib');
    expect(names()).toEqual(['a.txt', 'lib/b.ts', 'lib/deep/c.ts', 'src2/d.ts']);
    gone('/p/a.txt', '/p/lib/deep');
    expect(names()).toEqual(['lib/b.ts', 'src2/d.ts']);
    gone('/elsewhere/lib');
    expect(names()).toEqual(['lib/b.ts', 'src2/d.ts']);
  });

  it('a read that began before does not bring the old name back', async () => {
    let land: (v: unknown) => void = () => undefined;
    files.listFiles = () => new Promise((r) => (land = r));
    const reading = readFileList('/p');
    moved('/p/old.txt', '/p/new.txt');
    gone('/p/gone.txt');
    land(answer('gone.txt', 'old.txt'));
    await reading;
    expect(names()).toEqual(['new.txt']);
  });
});
