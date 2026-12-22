// The extension → symbol map, pinned (E43 step 3, DESIGN §5.37). The colours are
// measured per theme in `theme/tokens.drift.test.ts`.
import { describe, it, expect } from 'vitest';
import { fileSymbolFor, YOUR_MIX, type FileSymbolSet } from './file-symbols';
import { isThemeToken } from '../theme/tokens';

describe('the file symbols', () => {
  it('pins every extension to its symbol', () => {
    expect(Object.fromEntries([...YOUR_MIX.byExtension].map(([e, s]) => [e, s.symbol]))).toEqual({
      cs: 'C#', csx: 'C#',
      py: 'py', pyi: 'py', pyw: 'py',
      ps1: '>_', psm1: '>_', psd1: '>_',
      html: '<>', htm: '<>',
      css: '#', scss: '#', less: '#',
      json: '{}', jsonc: '{}', jsonl: '{}', ndjson: '{}', webmanifest: '{}',
      md: 'M', markdown: 'M', mdown: 'M', mkd: 'M', mdx: 'M',
      pdf: 'PDF',
      csv: 'csv', tsv: 'csv', tab: 'csv',
      png: 'img', jpg: 'img', jpeg: 'img', gif: 'img', webp: 'img', bmp: 'img', ico: 'img',
      icns: 'img', tif: 'img', tiff: 'img', avif: 'img', svg: 'img',
    });
    expect(Object.fromEntries([...YOUR_MIX.byName].map(([n, s]) => [n, s.symbol]))).toEqual({
      '.gitignore': 'git', '.gitattributes': 'git', '.gitmodules': 'git', '.gitkeep': 'git',
    });
  });

  it.each([
    ['Program.cs', 'csharp'],
    ['LOGO.PNG', 'image'],
    ['appsettings.Development.json', 'json'],
    ['.gitignore', 'git'],
    ['C:\\proj\\web\\.gitignore', 'git'],
    ['/proj/site.css', 'css'],
    // unknown: no extension, an extension nobody listed, a dotfile, nothing at all
    ['LICENSE', 'other'],
    ['notes.xyz', 'other'],
    ['.env', 'other'],
    // a file NAMED like an extension is not one of that type
    ['json', 'other'],
    ['.json', 'other'],
    ['', 'other'],
    // a name that is a property of every object is still only a name
    ['x.constructor', 'other'],
  ])('%s is %s', (name, type) => {
    expect(fileSymbolFor(name).type).toBe(type);
  });

  it('draws an unknown file as a dot', () => {
    expect(fileSymbolFor('LICENSE').symbol).toBe('•');
  });

  it('colours every symbol with a token a theme may set', () => {
    for (const s of [...YOUR_MIX.byExtension.values(), ...YOUR_MIX.byName.values(), YOUR_MIX.other]) {
      expect(isThemeToken(s.ink), s.ink).toBe(true);
    }
  });

  it('is a set, so another one can be handed in', () => {
    const mark = { type: 'any', symbol: '?', ink: '--muted' };
    const other: FileSymbolSet = { byExtension: new Map(), byName: new Map(), other: mark };
    expect(fileSymbolFor('Program.cs', other)).toBe(mark);
  });
});
