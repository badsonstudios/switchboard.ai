import { describe, it, expect, afterEach } from 'vitest';
import { breadcrumbFolders } from './editor-breadcrumb';
import { lineEndingsOf } from './line-endings';

const host = globalThis as { switchboard?: { platform?: string } };
afterEach(() => {
  delete host.switchboard;
});

describe('the breadcrumb’s folders', () => {
  it('are relative to the session’s folder', () => {
    expect(breadcrumbFolders('/home/dan/pay/src/Payments/Payout.cs', ['/home/dan/pay'])).toEqual(['src', 'Payments']);
    expect(breadcrumbFolders('/home/dan/pay/README.md', ['/home/dan/pay/'])).toEqual([]);
  });

  it('are the whole path for a file outside it, or with no session', () => {
    expect(breadcrumbFolders('/etc/app/x.conf', ['/home/dan'])).toEqual(['etc', 'app']);
    expect(breadcrumbFolders('/etc/app/x.conf')).toEqual(['etc', 'app']);
    // a sibling that merely starts with the same letters is outside
    expect(breadcrumbFolders('/p/pay-old/x.cs', ['/p/pay'])).toEqual(['p', 'pay-old']);
  });

  it('take the deeper of two roots: a worktree inside its project', () => {
    expect(breadcrumbFolders('/p/pay/wt/a/src/x.cs', ['/p/pay', undefined, '/p/pay/wt/a'])).toEqual(['src']);
  });

  it('do not care how Windows spelled either path, and keep the file’s own spelling', () => {
    host.switchboard = { platform: 'win32' };
    expect(breadcrumbFolders('C:/Projects/Pay/Src/x.cs', ['c:\\projects\\pay'])).toEqual(['Src']);
  });
});

describe('line endings', () => {
  it('are named, and a mix is said to be one', () => {
    expect(lineEndingsOf('a\nb\n')).toBe('LF');
    expect(lineEndingsOf('a\r\nb\r\n')).toBe('CRLF');
    expect(lineEndingsOf('a\r\nb\n')).toBe('mixed');
    expect(lineEndingsOf('\na\r\n')).toBe('mixed');
    expect(lineEndingsOf('one line')).toBeNull();
    expect(lineEndingsOf('')).toBeNull();
  });
});
