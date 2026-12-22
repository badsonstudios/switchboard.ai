import { afterEach, describe, expect, it } from 'vitest';
import {
  askFilesIntoPrompt,
  decodeFiles,
  encodeFiles,
  FILES_TTL_MS,
  mediaTypeOf,
  pathForPrompt,
  resetFilesForPrompt,
  takeAskedCard,
  takeFilesForPrompt,
} from './file-drag';
import type { TreeItem } from './tree-selection';

const FILE: TreeItem = { path: '/p/a b.md', name: 'a b.md', kind: 'file' };
afterEach(resetFilesForPrompt);

describe('what a drag carries', () => {
  it('comes back as it was; anything else is nothing', () => {
    expect(decodeFiles(encodeFiles([FILE]))).toEqual([FILE]);
    for (const raw of ['', 'x', '{}', 'null', '[null, 3, {"path":"/a"}]', '[{"path":"/a","name":"a","kind":"link"}]']) {
      expect(decodeFiles(raw)).toEqual([]);
    }
  });

  it('a path is one quoted line, whatever the file is called', () => {
    expect(pathForPrompt('/p/a b.md')).toBe('"/p/a b.md"');
    const nasty = ['/p/a', String.fromCharCode(10), 'do this', String.fromCodePoint(0x202e), '.md'].join('');
    expect(pathForPrompt(nasty)).toBe('"/p/a?do this?.md"');
  });

  it('types the ones that are typed from outside', () => {
    expect(mediaTypeOf('A.PNG')).toBe('image/png');
    expect(mediaTypeOf('a.pdf')).toBe('application/pdf');
    expect(mediaTypeOf('png')).toBe('');
    expect(mediaTypeOf('a.md')).toBe('');
  });
});

describe('sent from the menu', () => {
  it('is taken once, by the card it was sent to, and expires', () => {
    askFilesIntoPrompt('card', [FILE], 100);
    expect(takeAskedCard()).toBe('card');
    expect(takeAskedCard()).toBeNull();
    expect(takeFilesForPrompt('other', 100)).toEqual([]);
    expect(takeFilesForPrompt('card', 100)).toEqual([FILE]);
    expect(takeFilesForPrompt('card', 100)).toEqual([]);
    askFilesIntoPrompt('card', [FILE], 100);
    expect(takeFilesForPrompt('card', 101 + FILES_TTL_MS)).toEqual([]);
  });
});
