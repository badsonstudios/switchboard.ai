// What a file's NAME says about it. Which view that gets it is
// `extensibility/editor-views.test.tsx`'s table (E43 step 2).
import { describe, it, expect } from 'vitest';
import { baseName, directoryName, extensionOf, isExternalFile, isMarkdownFile } from './document-kind';

describe('path pieces', () => {
  it('splits both platforms’ spellings', () => {
    expect(baseName('C:\\Projects\\sb\\PROGRESS.md')).toBe('PROGRESS.md');
    expect(baseName('/home/dan/sb/PROGRESS.md')).toBe('PROGRESS.md');
    expect(directoryName('C:\\Projects\\sb\\PROGRESS.md')).toBe('C:\\Projects\\sb');
    expect(directoryName('/home/dan/sb/PROGRESS.md')).toBe('/home/dan/sb');
  });

  it('a bare name has no directory, and a root file’s directory is the root', () => {
    expect(directoryName('PROGRESS.md')).toBe('');
    expect(directoryName('/PROGRESS.md')).toBe('/');
  });

  it('a dotfile has no extension — it has a name that starts with a dot', () => {
    expect(extensionOf('/x/.gitignore')).toBe('');
    expect(extensionOf('/x/README')).toBe('');
    expect(extensionOf('/x/a.tar.GZ')).toBe('gz');
  });
});

it('knows Markdown, and the files whose name says they are not text', () => {
  expect(isMarkdownFile('/p/notes.MD')).toBe(true);
  expect(isMarkdownFile('/p/notes.txt')).toBe(false);
  expect(isExternalFile('C:\\p\\Report Final.PDF')).toBe(true);
  // a PEM key as often as a Keynote deck: main's look at the bytes decides
  expect(isExternalFile('/p/server.key')).toBe(false);
});
