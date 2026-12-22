import { MARKDOWN_EXTENSIONS } from './document-kind';
import { describe, it, expect } from 'vitest';
import { PICKED_ONLY_LANGUAGE_IDS, USED_LANGUAGE_IDS, PLAINTEXT } from './diff-language';
import {
  choiceOf,
  detectLanguage,
  isUnknownType,
  languageForShebang,
  LANGUAGE_CHOICES,
  LANGUAGE_NAMES,
} from './editor-language';

describe('the extension decides', () => {
  const cases: Array<[string, string, string]> = [
    ['/p/Payout.cs', 'csharp', 'C#'],
    ['/p/seed_db.py', 'python', 'Python'],
    ['C:\\p\\new-pr.ps1', 'powershell', 'PowerShell'],
    ['/p/001.sql', 'sql', 'SQL'],
    ['/p/ci.yml', 'yaml', 'YAML'],
    ['/p/Library.fs', 'fsharp', 'F#'],
    ['/p/Index.cshtml', 'razor', 'Razor'],
    ['/p/web.config', 'xml', 'XML'],
  ];
  for (const [file, id, name] of cases) {
    it(`${file} is ${name}`, () => {
      expect(detectLanguage(file, '')).toEqual({ id, name });
    });
  }

  it('every spelling that opens as Markdown is coloured as it', () => {
    for (const ext of MARKDOWN_EXTENSIONS) {
      expect(detectLanguage(`/p/notes.${ext}`, '').id, ext).toMatch(/^(markdown|mdx)$/);
    }
  });

  it('beats a shebang that disagrees', () => {
    expect(detectLanguage('/p/run.py', '#!/bin/sh\n').name).toBe('Python');
  });

  it('a borrowed tokenizer keeps the file its own name', () => {
    // no JSON or TOML grammar exists; calling package.json "JavaScript" would be wrong
    expect(detectLanguage('/p/package.json', '{}')).toEqual({ id: 'javascript', name: 'JSON' });
    expect(detectLanguage('/p/.prettierrc', '{}').name).toBe('JSON');
    expect(detectLanguage('/p/Cargo.toml', '')).toEqual({ id: 'ini', name: 'TOML' });
  });
});

describe('then the shebang', () => {
  const cases: Array<[string, string | undefined]> = [
    ['#!/usr/bin/env python3\nprint(1)', 'python'],
    ['#!/usr/bin/python3.12\r\n', 'python'],
    ['#!/bin/bash -e', 'shell'],
    ['#! /bin/sh', 'shell'],
    ['#!/usr/bin/env -S node --no-warnings', 'javascript'],
    ['#!/usr/bin/env DEBUG=1 ruby', 'ruby'],
    ['#!/usr/bin/env pwsh', 'powershell'],
    ['#!/usr/bin/env some-tool', undefined],
    ['#!/usr/bin/env', undefined],
    ['#!', undefined],
    ['# just a comment', undefined],
    ['', undefined],
  ];
  for (const [text, id] of cases) {
    it(`${JSON.stringify(text)} is ${id ?? 'nothing'}`, () => {
      expect(languageForShebang(text)).toBe(id);
    });
  }

  it('for a file whose name says nothing', () => {
    expect(detectLanguage('/p/bin/deploy', '#!/usr/bin/env bash\necho hi')).toEqual({ id: 'shell', name: 'Shell' });
  });
});

describe('then plain text', () => {
  it('says nothing it does not know', () => {
    expect(detectLanguage('/p/LICENSE', 'MIT')).toEqual({ id: PLAINTEXT, name: '' });
    expect(detectLanguage('/p/a.wat', '')).toEqual({ id: PLAINTEXT, name: '' });
  });
});

describe('the order: this file, its type, the built-in map, the shebang, plain text', () => {
  const SCRIPT = '#!/bin/sh\necho hi';
  it('each one is asked only when those before it say nothing', () => {
    const name = (file: string, text: string, chosen = {}): string => detectLanguage(file, text, chosen).name;
    expect(name('/p/a.py', SCRIPT, { file: 'ruby', type: 'lua' })).toBe('Ruby');
    expect(name('/p/a.py', SCRIPT, { type: 'lua' })).toBe('Lua');
    expect(name('/p/a.py', SCRIPT)).toBe('Python');
    expect(name('/p/a.xyz', SCRIPT)).toBe('Shell');
    expect(name('/p/a.xyz', 'hi')).toBe('');
  });

  it('plain text is a choice like any other, and is not overruled', () => {
    expect(detectLanguage('/p/a.py', SCRIPT, { type: PLAINTEXT })).toEqual({ id: PLAINTEXT, name: '' });
  });

  it('a language this build does not have falls through to what comes next', () => {
    for (const gone of ['klingon', '', 'constructor', '__proto__']) {
      expect(detectLanguage('/p/a.py', '', { type: gone }).name, gone).toBe('Python');
      expect(detectLanguage('/p/a.py', '', { file: gone, type: 'lua' }).name, gone).toBe('Lua');
    }
  });

  it('a language that borrows its colours keeps its own name when chosen', () => {
    expect(detectLanguage('/p/a.xyz', '', { type: 'json' })).toEqual({ id: 'javascript', name: 'JSON' });
    expect(detectLanguage('/p/a.xyz', '', { type: 'toml' })).toEqual({ id: 'ini', name: 'TOML' });
  });
});

describe('what the picker offers', () => {
  it('every language there is, once, plain text first and the rest by name', () => {
    const ids = new Set(LANGUAGE_CHOICES.map((c) => c.id));
    for (const id of [...USED_LANGUAGE_IDS, ...PICKED_ONLY_LANGUAGE_IDS]) expect(ids, id).toContain(id);
    expect(new Set(LANGUAGE_CHOICES.map((c) => c.key)).size).toBe(LANGUAGE_CHOICES.length);
    expect(new Set(LANGUAGE_CHOICES.map((c) => c.name)).size).toBe(LANGUAGE_CHOICES.length);
    const names = LANGUAGE_CHOICES.map((c) => c.name);
    expect(names.slice(0, 5)).toEqual(['', 'ABAP', 'Apex', 'ATS', 'Azure CLI']);
    for (const own of ['JSON', 'JSON with Comments', 'JSON5', 'JSON Lines', 'TOML', 'Vue']) expect(names).toContain(own);
  });

  it('knows which line a file is on', () => {
    expect(choiceOf(detectLanguage('/p/package.json', '')).key).toBe('json');
    expect(choiceOf(detectLanguage('/p/a.ndjson', '')).key).toBe('jsonl');
    expect(choiceOf(detectLanguage('/p/a.cs', '')).key).toBe('csharp');
    expect(choiceOf(detectLanguage('/p/a.wat', '')).key).toBe(PLAINTEXT);
  });
});

it('only an extension nobody knows is worth asking about', () => {
  for (const file of ['/p/a.xyz', '/p/a.XYZ', '/p/Counter.svelte', '/p/.config.xyz']) expect(isUnknownType(file), file).toBe(true);
  for (const file of ['/p/a.txt', '/p/a.log', '/p/a.csv', '/p/a.py', '/p/LICENSE', '/p/.gitignore', '/p/a.']) {
    expect(isUnknownType(file), file).toBe(false);
  }
});

it('every language the app colours has a name, and no name is left over', () => {
  expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual([...USED_LANGUAGE_IDS, ...PICKED_ONLY_LANGUAGE_IDS].sort());
});
