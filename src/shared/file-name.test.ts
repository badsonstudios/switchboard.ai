// Which names a file may have (E43 step 8): both tables, on every machine.
import { describe, expect, it } from 'vitest';
import { fileNameProblem } from './file-name';

const c = String.fromCharCode;
const said = (name: string): Array<string | null> => [fileNameProblem(name, 'win32'), fileNameProblem(name, 'linux')];

describe('fileNameProblem', () => {
  it.each(['a', 'read me.md', '.env', '.gitignore', 'a.b.c', 'console.log', 'com10', 'común', c(0xd83d, 0xde00), ' a'])(
    'takes %j',
    (name) => expect(said(name)).toEqual([null, null])
  );

  it.each([
    ['', 'name-empty'],
    ['   ', 'name-empty'],
    ['.', 'name-dots'],
    ['..', 'name-dots'],
    ['. .', 'name-dots'],
    ['a/b', 'name-slash'],
    [`a${c(0)}`, 'name-control'],
    [`a${c(10)}b`, 'name-control'],
    [`a${c(0x7f)}`, 'name-control'],
    [`a${c(0x202e)}fdp.exe`, 'name-control'],
    ['x'.repeat(256), 'name-too-long'],
  ])('refuses %j everywhere', (name, why) => expect(said(name)).toEqual([why, why]));

  it.each([
    [`a${c(92)}b`, 'name-slash'],
    ['a:b', 'name-character'],
    ['a?', 'name-character'],
    ['a"b', 'name-character'],
    ['a.', 'name-ending'],
    ['a ', 'name-ending'],
    ['CON', 'name-reserved'],
    ['nul', 'name-reserved'],
    ['NUL.txt', 'name-reserved'],
    ['aux.tar.gz', 'name-reserved'],
    ['com1', 'name-reserved'],
    [`lpt${c(0xb9)}.log`, 'name-reserved'],
    ['conout$', 'name-reserved'],
  ])('refuses %j on Windows only', (name, why) => expect(said(name)).toEqual([why, null]));

  it('counts as the disk does: characters on Windows, bytes elsewhere', () => {
    const name = c(0xe9).repeat(200);
    expect(said(name)).toEqual([null, 'name-too-long']);
  });
});
