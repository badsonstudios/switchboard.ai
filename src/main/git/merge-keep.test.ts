import { beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { holdsBlob, isBlob, keepCopies, KEPT_DIR, putBack, SAME_TEXT_MAX_BYTES, type Kept } from './merge-keep';
import { tempDir } from '../../test-temp-dirs';

const id = (bytes: Buffer, how = 'sha1'): string =>
  createHash(how).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

describe('isBlob and holdsBlob', () => {
  it('knows the text by its id, in both lengths git has', () => {
    const b = Buffer.from('ä\nb\n');
    // `git hash-object` of "hello\n"
    expect(isBlob(Buffer.from('hello\n'), 'ce013625030ba8dba906f756967f9e9ca394464a')).toBe(true);
    expect(isBlob(b, id(b, 'sha256'))).toBe(true);
    expect(isBlob(Buffer.from('ä\nc\n'), id(b))).toBe(false);
  });

  it('line ends do not count, but in a binary file every byte does', () => {
    expect(isBlob(Buffer.from('ä\r\nb\r\n'), id(Buffer.from('ä\nb\n')))).toBe(true);
    expect(isBlob(Buffer.from('a\rb\r'), id(Buffer.from('ab')))).toBe(false);
    expect(isBlob(Buffer.from('a\0\r\n'), id(Buffer.from('a\0\n')))).toBe(false);
  });

  it('a file that is not there, no file, or over the limit does not hold it', async () => {
    const dir = tempDir('sb-keep-');
    fs.mkdirSync(path.join(dir, 'folder'));
    fs.writeFileSync(path.join(dir, 'a'), 'a');
    const big = Buffer.alloc(SAME_TEXT_MAX_BYTES + 1);
    fs.writeFileSync(path.join(dir, 'big'), big);
    expect(await holdsBlob(dir, 'a', id(Buffer.from('a')))).toBe(true);
    expect(await holdsBlob(dir, 'none', id(Buffer.from('a')))).toBe(false);
    expect(await holdsBlob(dir, 'folder', id(Buffer.from('a')))).toBe(false);
    expect(await holdsBlob(dir, 'big', id(big))).toBe(false);
  });
});

describe('keepCopies and putBack', () => {
  let dir: string;
  let gitDir: string;
  const at = (rel: string): string => path.join(dir, rel);
  const NAMES = ['deep/gone', 'other', 'same', 'newer'];
  const keep = async (rels = NAMES): Promise<Kept> => {
    const k = await keepCopies(gitDir, dir, rels);
    if ('failed' in k) throw new Error(k.failed.join());
    return k;
  };
  const says = (m: Record<string, boolean>) => () => Promise.resolve(new Map(Object.entries(m)));

  beforeEach(() => {
    dir = tempDir('sb-keep-');
    gitDir = tempDir('sb-keep-git-');
    fs.mkdirSync(at('deep'));
    for (const n of NAMES) fs.writeFileSync(at(n), n);
  });

  it('writes what is gone, or holds the committed text again; the rest stays, and the copies go', async () => {
    const kept = await keep();
    expect(NAMES.map((n) => fs.readFileSync(path.join(kept.dir, n), 'utf8'))).toEqual(NAMES);
    fs.rmSync(at('deep'), { recursive: true });
    fs.writeFileSync(at('other'), 'committed');
    fs.writeFileSync(at('newer'), 'saved since');
    fs.utimesSync(at('same'), 1, 1);
    expect(await putBack(dir, kept, says({ other: true, newer: false }))).toEqual([]);
    expect(NAMES.map((n) => fs.readFileSync(at(n), 'utf8'))).toEqual(['deep/gone', 'other', 'same', 'saved since']);
    expect(fs.statSync(at('same')).mtimeMs).toBe(1000);
    expect(fs.existsSync(path.join(gitDir, KEPT_DIR))).toBe(false);
  });

  it('names those it could not write or be told about, touches none of them, and leaves the copies', async () => {
    const kept = await keep();
    fs.rmSync(at('other'));
    fs.mkdirSync(at('other'));
    fs.writeFileSync(at('newer'), 'who knows');
    expect(await putBack(dir, kept, () => Promise.resolve(null))).toEqual(['other', 'newer']);
    expect(fs.readFileSync(at('newer'), 'utf8')).toBe('who knows');
    expect(fs.readFileSync(path.join(kept.dir, 'other'), 'utf8')).toBe('other');
  });

  it('keeps all of them or none, and says which could not be', async () => {
    fs.mkdirSync(at('x'));
    expect(await keepCopies(gitDir, dir, ['same', 'x', 'none'])).toEqual({ failed: ['x', 'none'] });
    expect(fs.existsSync(path.join(gitDir, KEPT_DIR))).toBe(false);
    fs.writeFileSync(path.join(gitDir, KEPT_DIR), 'in the way');
    expect(await keepCopies(gitDir, dir, ['same'])).toEqual({ failed: ['same'] });
    // nothing to keep needs no place
    expect(await keepCopies(gitDir, dir, [])).toEqual({ dir: '', files: [] });
  });
});
