// The classifier and the allow list behind "links to other apps" (#1658).
//
// A table, because the rule is a table: what is offered, what is never
// offered, what is not a link at all — and the stored list, which main
// re-cleans on every open so a hard-denied entry in the file is never honoured.
import { describe, it, expect } from 'vitest';
import {
  HARD_DENIED_SCHEMES,
  MAX_APP_LINK_CHARS,
  MAX_APP_LINK_KINDS,
  classifyLink,
  cleanAllowList,
  isAllowableScheme,
  isHardDeniedScheme,
  appLinkHrefPattern,
} from './app-links';

describe('classifyLink', () => {
  const app: ReadonlyArray<readonly [string, string]> = [
    ['vscode://file/C:/repo/src/a.ts:12:3', 'vscode'],
    ['obsidian://open?vault=work&file=Plans%2Fq3', 'obsidian'],
    ['jetbrains://idea/navigate/reference?project=x&path=a.kt', 'jetbrains'],
    ['slack://channel?team=T1&id=C2', 'slack'],
    ['zotero://select/items/ABC', 'zotero'],
    ['x-callback.v2+test://do', 'x-callback.v2+test'],
    // MIXED CASE: offered, and the kind is lower case so one "Always" covers both
    ['VSCode://file/a', 'vscode'],
    ['Obsidian://open?vault=x', 'obsidian'],
  ];
  for (const [url, scheme] of app) {
    it(`offers ${url}`, () => {
      expect(classifyLink(url)).toEqual({ kind: 'app', scheme });
    });
  }

  it('leaves http, https and mailto to the web path', () => {
    for (const url of ['https://example.test/', 'HTTP://example.test', 'mailto:a@example.test']) {
      expect(classifyLink(url), url).toEqual({ kind: 'web' });
    }
  });

  const denied = [
    'file:///C:/Windows/System32/calc.exe',
    'file://attacker.test/share/x.exe',
    'javascript://%0aalert(1)',
    'JavaScript://x',
    'data://text/html,x',
    'vbscript://x',
    'ms-msdt://id/PCWDiagnostic',
    'MS-MSDT://x',
    'search-ms://query=x&crumb=location:%5C%5Cattacker',
    'search://x',
    'ms-officecmd://x',
    'ms-settings://windowsupdate',
    'ms-appinstaller://?source=https://x',
    'shell://startup',
    'blob://x',
    'about://blank',
    'chrome://settings',
    'devtools://devtools/x',
    'sb-doc-image://x',
    'smb://host/share',
    'ms-word://ofe|u|https://x/doc.docx',
    'jnlp://x',
    'help://x',
    'ie.http://x',
    'vnd.ms.radio://x',
    'onenote://x',
    'ldap://x',
  ];
  for (const url of denied) {
    it(`never offers ${url}`, () => {
      expect(classifyLink(url)).toEqual({ kind: 'denied', reason: 'hard-denied' });
    });
  }

  const malformed: ReadonlyArray<readonly [string, unknown]> = [
    ['not a string', 42],
    ['empty', ''],
    ['no scheme at all', 'notes/plan.md'],
    ['a Windows path (parses as the scheme c:)', 'C:/repo/x.md'],
    ['scheme: without //', 'vscode:file/a'],
    ['scheme:/ with one slash', 'vscode:/file/a'],
    ['nothing after //', 'vscode://'],
    ['a leading space', ' vscode://file/a'],
    ['a trailing newline', 'vscode://file/a\n'],
    ['a tab inside the scheme', 'vs\tcode://file/a'],
    ['a space in the middle', 'vscode://file/a b'],
    ['a zero-width space', `vscode://file/a${String.fromCodePoint(0x200b)}b`],
    ['a right-to-left override', `vscode://file/${String.fromCodePoint(0x202e)}txt.exe`],
    ['a scheme starting with a digit', '1app://x'],
    ['a scheme with an underscore', 'my_app://x'],
    // a ONE-LETTER scheme is a drive letter: Windows runs `C://…/calc.exe` as a path
    ['a drive letter written as scheme://', 'C://Windows/System32/calc.exe'],
    ['a one-letter scheme', 'c://x'],
    ['too long', `vscode://file/${'a'.repeat(MAX_APP_LINK_CHARS)}`],
    ['just a colon', ':'],
  ];
  for (const [what, url] of malformed) {
    it(`refuses ${what}`, () => {
      expect(classifyLink(url)).toEqual({ kind: 'denied', reason: 'malformed' });
    });
  }
});

describe('the hard-deny list', () => {
  it('is lower case, colon-free, and scheme-shaped', () => {
    for (const s of HARD_DENIED_SCHEMES) expect(s, s).toMatch(/^[a-z][a-z0-9.+-]*$/);
  });

  it('the sanitizer pattern built from it keeps app links and refuses every entry, dots included', () => {
    const re = new RegExp(appLinkHrefPattern(), 'i');
    expect(re.test('vscode://file/a')).toBe(true);
    for (const s of HARD_DENIED_SCHEMES) expect(re.test(`${s}://x`), s).toBe(false);
    // a dot in a deny entry is a dot, not any character
    expect(re.test('iexhttp://x')).toBe(true);
    expect(re.test('c://x')).toBe(false);
  });

  it('carries the schemes the issue names, at least', () => {
    for (const s of ['file', 'javascript', 'data', 'vbscript', 'ms-msdt', 'search-ms', 'ms-officecmd', 'ms-settings', 'shell', 'blob', 'about', 'chrome', 'devtools', 'sb-doc-image']) {
      expect(HARD_DENIED_SCHEMES, s).toContain(s);
    }
  });

  it('matches case-insensitively, with or without the colon', () => {
    expect(isHardDeniedScheme('MS-MSDT')).toBe(true);
    expect(isHardDeniedScheme('javascript:')).toBe(true);
    expect(isHardDeniedScheme('vscode')).toBe(false);
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(HARD_DENIED_SCHEMES)).toBe(true);
  });
});

describe('cleanAllowList — what main trusts out of the stored file', () => {
  it('keeps well-formed allowable kinds, lower-cased, de-duplicated and sorted', () => {
    expect(cleanAllowList(['vscode', 'Obsidian', 'vscode', 'slack'])).toEqual(['obsidian', 'slack', 'vscode']);
  });

  it('IGNORES a hard-denied entry even though it is in the file', () => {
    expect(cleanAllowList(['vscode', 'ms-msdt', 'FILE', 'javascript', 'search-ms', 'shell'])).toEqual(['vscode']);
  });

  it('drops what is not a scheme at all', () => {
    expect(cleanAllowList(['vscode:', 'vs code', '', 42, null, { s: 'x' }, '1app', 'obsidian'])).toEqual(['obsidian']);
  });

  it('a file that is not a list is nothing allowed (ask, the safe direction)', () => {
    for (const v of [undefined, null, 'vscode', { allowed: ['vscode'] }, 3]) expect(cleanAllowList(v)).toEqual([]);
  });

  it('is capped', () => {
    const many = Array.from({ length: MAX_APP_LINK_KINDS + 10 }, (_, i) => `app${i}`);
    expect(cleanAllowList(many)).toHaveLength(MAX_APP_LINK_KINDS);
  });

  it('isAllowableScheme is the same rule, one entry at a time', () => {
    expect(isAllowableScheme('vscode')).toBe(true);
    expect(isAllowableScheme('ms-msdt')).toBe(false);
    expect(isAllowableScheme('VSCode')).toBe(false); // callers lower-case first
    expect(isAllowableScheme(7)).toBe(false);
  });
});
