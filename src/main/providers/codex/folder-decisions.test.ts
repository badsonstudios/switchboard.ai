// The user's answers about folders' own Codex settings: which are kept, for how long,
// and that a file which is not ours holds none.
import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../../test-temp-dirs';
import { FOLDER_DECISIONS_FILE, FolderDecisions } from './folder-decisions';

const ask = (digest: string, key = 'c:/repo') => ({ key, folder: key.toUpperCase(), digest });
const log = { warn: vi.fn() };
let dir: string;
const opened = (): FolderDecisions => {
  const d = new FolderDecisions();
  d.open(dir, log);
  return d;
};

beforeEach(() => {
  dir = tempDir('sb-folder-decisions-');
  log.warn.mockReset();
});

describe('FolderDecisions', () => {
  it('an answer is for one repository and one text, and outlives the app', () => {
    expect(opened().decide(ask('one'), true)).toBe(true);
    const next = opened();
    expect(next.answer('c:/repo', 'one')).toBe('use');
    expect(next.answer('c:/repo', 'two')).toBeUndefined();
    expect(next.answer('c:/other', 'one')).toBeUndefined();
  });

  it('the last answer about a text counts, and an older text keeps its own', () => {
    const d = opened();
    d.decide(ask('one'), true);
    d.decide(ask('two'), false);
    expect([d.answer('c:/repo', 'one'), d.answer('c:/repo', 'two')]).toEqual(['use', 'leave']);
    d.decide(ask('one'), false);
    expect(d.answer('c:/repo', 'one')).toBe('leave');
  });

  it('lists each repository once, the newest answer first, and forgets all of one', () => {
    const d = opened();
    d.decide(ask('one', 'a'), true);
    d.decide(ask('one', 'b'), true);
    d.decide(ask('two', 'a'), false);
    expect(d.list()).toEqual([
      { key: 'a', ai: 'Codex', folder: 'A', use: false },
      { key: 'b', ai: 'Codex', folder: 'B', use: true },
    ]);
    d.forget('a');
    expect(opened().list().map((x) => x.key)).toEqual(['b']);
    expect(opened().answer('a', 'one')).toBeUndefined();
  });

  it('keeps no answer about settings nobody could read', () => {
    const d = opened();
    expect(d.decide({ ...ask(''), unreadable: 'unread' }, true)).toBe(false);
    expect(d.decide(ask(''), true)).toBe(false);
    expect(d.list()).toEqual([]);
  });

  it.each(['{', '[]', 'null', '{"folders":{}}', '{"folders":[{"key":"c:/repo","digest":"one","use":"yes","folder":"x"},7,null]}'])(
    'a file that is broken or not ours holds no answers: %s',
    (text) => {
      fs.writeFileSync(path.join(dir, FOLDER_DECISIONS_FILE), text);
      expect(opened().list()).toEqual([]);
      expect(opened().answer('c:/repo', 'one')).toBeUndefined();
    }
  );

  it('an answer that could not be saved lasts until the app closes', () => {
    const d = new FolderDecisions();
    d.open(path.join(dir, 'gone', 'deeper'), log);
    fs.writeFileSync(path.join(dir, 'gone'), 'a file, so nothing can be made below it');
    expect(d.decide(ask('one'), true)).toBe(true);
    expect(d.answer('c:/repo', 'one')).toBe('use');
    expect(log.warn).toHaveBeenCalled();
  });

  it('a yes that is taken back and could not be saved says that it returns, until it is saved', () => {
    const d = opened();
    d.decide(ask('one'), true);
    const disk = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('read-only');
    });
    d.forget('c:/repo');
    // asked about again now...
    expect(d.answer('c:/repo', 'one')).toBeUndefined();
    // ...and it is no secret what the next start of the app would find
    expect(d.list()).toEqual([{ key: 'c:/repo', ai: 'Codex', folder: 'C:/REPO', use: true, returns: true }]);
    expect(opened().answer('c:/repo', 'one')).toBe('use');
    disk.mockRestore();
    d.forget('c:/repo');
    expect(d.list()).toEqual([]);
    expect(opened().answer('c:/repo', 'one')).toBeUndefined();
  });

  it('a "leave them out" that could not be saved over a yes says so as well', () => {
    const d = opened();
    d.decide(ask('one'), true);
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('read-only');
    });
    d.decide(ask('one'), false);
    expect(d.list()).toMatchObject([{ use: true, returns: true }]);
  });
});
