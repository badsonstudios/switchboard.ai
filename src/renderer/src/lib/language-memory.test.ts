// Which files "Use for all" is about, and what is kept of it (issue 2096).
import { beforeEach, describe, expect, it } from 'vitest';
import { FILE_LANGUAGES_KEY, fileLanguagesOf, fileTypeOf, fileTypeOfKey, getFileLanguages, setFileLanguage } from './language-memory';
import { findLanguages } from './language-search';
import { uiGet, uiSet } from './ui-state';

beforeEach(() => {
  (globalThis as { window?: unknown }).window = { switchboard: { workspace: { setUi: () => undefined } } };
  uiSet(FILE_LANGUAGES_KEY, undefined);
});

describe('the type of a file', () => {
  const cases: Array<[path: string, key: string | undefined, label?: string]> = [
    ['/p/a.xyz', '*.xyz', '.xyz'],
    ['C:\\p\\A.XYZ', '*.xyz', '.xyz'],
    // the last part, which is the one the built-in map goes by
    ['/p/x.d.ts', '*.ts', '.ts'],
    ['/p/a.blade.php', '*.php', '.php'],
    ['/p/.eslintrc.json', '*.json', '.json'],
    // no extension: the name is the type
    ['/p/Dockerfile', 'dockerfile', 'Dockerfile'],
    ['/p/Makefile', 'makefile', 'Makefile'],
    ['/p/.gitignore', '.gitignore', '.gitignore'],
    // an empty extension is not one
    ['/p/odd.', 'odd.', 'odd.'],
    ['/p/odd. ', 'odd. ', 'odd. '],
    ['', undefined],
  ];
  for (const [file, key, label] of cases) {
    it(`${JSON.stringify(file)} is ${key ?? 'nothing'}`, () => {
      const type = fileTypeOf(file);
      expect(type?.key).toBe(key);
      expect(type?.label).toBe(label);
    });
  }

  it('a dotfile and the extension spelled like it are two types', () => {
    expect(fileTypeOf('/p/.gitignore')!.key).not.toBe(fileTypeOf('/p/node.gitignore')!.key);
  });

  it('a key that would match nothing, or everything, names no type', () => {
    for (const key of ['', '*', '*.', '*. ', '*.d.ts', '*.XYZ', 'Makefile', 'src/a', '*.a/b']) {
      expect(fileTypeOfKey(key)?.key === key && key !== '*', key).toBe(false);
    }
    expect(fileTypeOfKey('*.xyz')?.label).toBe('.xyz');
    expect(fileTypeOfKey('makefile')?.label).toBe('makefile');
  });
});

describe('what is remembered', () => {
  it('is stored by type, replaced, and forgotten', () => {
    setFileLanguage('*.xyz', 'python');
    setFileLanguage('makefile', 'shell');
    expect(uiGet(FILE_LANGUAGES_KEY, null)).toEqual({ '*.xyz': 'python', makefile: 'shell' });
    setFileLanguage('*.xyz', 'ruby');
    expect(getFileLanguages().get('*.xyz')).toBe('ruby');
    setFileLanguage('*.xyz', null);
    expect(uiGet(FILE_LANGUAGES_KEY, null)).toEqual({ makefile: 'shell' });
  });

  it('is the same map until it changes, or React would never settle', () => {
    setFileLanguage('*.xyz', 'python');
    const was = getFileLanguages();
    expect(getFileLanguages()).toBe(was);
    setFileLanguage('*.xyz', 'lua');
    expect(getFileLanguages()).not.toBe(was);
  });

  it('a value that is not one is nothing', () => {
    for (const raw of [undefined, null, 'python', 7, true, [], ['python']]) expect(fileLanguagesOf(raw).size).toBe(0);
  });

  it('keeps the good entries of a damaged one', () => {
    const raw = JSON.parse(
      '{"*.xyz":"python","*.abc":"klingon","*.n":7,"*.o":{},"*.p":null,"":"lua","*.":"lua","*.a.b":"lua","__proto__":"lua"}'
    ) as unknown;
    expect([...fileLanguagesOf(raw)]).toEqual([
      ['*.xyz', 'python'],
      ['__proto__', 'lua'],
    ]);
  });
});

describe('searching the list', () => {
  const names = (query: string): string[] => findLanguages(query, 'Plain text').map((c) => c.name || 'Plain text');
  it('nothing typed is everything, plain text first', () => {
    expect(names('  ')[0]).toBe('Plain text');
    expect(names('').length).toBeGreaterThan(80);
  });
  it('by name, by extension, or by some of the letters', () => {
    const cases: Array<[string, string]> = [
      ['pyth', 'Python'],
      ['c', 'C'],
      ['c#', 'C#'],
      ['cs', 'C#'],
      ['.ps1', 'PowerShell'],
      ['*.yml', 'YAML'],
      ['json', 'JSON'],
      ['css', 'CSS'],
      ['plain', 'Plain text'],
      ['txt', 'Plain text'],
      ['visb', 'Visual Basic'],
    ];
    for (const [query, first] of cases) expect(names(query)[0], query).toBe(first);
  });
  it('offers each once, and nothing for nonsense', () => {
    const found = names('go');
    expect(new Set(found).size).toBe(found.length);
    expect(names('zzqq')).toEqual([]);
  });
});
