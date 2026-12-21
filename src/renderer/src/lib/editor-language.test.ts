import { MARKDOWN_EXTENSIONS } from './document-kind';
import { describe, it, expect } from 'vitest';
import { USED_LANGUAGE_IDS, PLAINTEXT } from './diff-language';
import { detectLanguage, languageForShebang, LANGUAGE_NAMES } from './editor-language';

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

it('every language the app colours has a name, and no name is left over', () => {
  expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual([...USED_LANGUAGE_IDS]);
});
