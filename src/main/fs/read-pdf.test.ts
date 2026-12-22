import fs from 'fs';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { tempDir } from '../../test-temp-dirs';
import { Logger } from '../log/logger';
import { readPdf } from './read-pdf';
import { ReadScope } from './read-scope';

const quiet = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;
let root: string;
let outside: string;
let scope: ReadScope;
const at = (name: string): string => path.join(root, name);

beforeAll(() => {
  root = tempDir('sb-pdf-');
  outside = tempDir('sb-pdf-outside-');
  fs.writeFileSync(at('spec.pdf'), '%PDF-1.4 the rest');
  fs.writeFileSync(at('LOUD.PDF'), '%PDF-1.4');
  fs.writeFileSync(at('junk-first.pdf'), 'x'.repeat(500) + '%PDF-1.4');
  fs.writeFileSync(at('liar.pdf'), 'MZ this is a program');
  fs.writeFileSync(at('late.pdf'), 'x'.repeat(2000) + '%PDF-1.4');
  fs.writeFileSync(at('notes.txt'), '%PDF-1.4');
  fs.mkdirSync(at('folder.pdf'));
  fs.writeFileSync(path.join(outside, 'private.pdf'), '%PDF-1.4');
  scope = new ReadScope({ sessionFolders: () => [root], log: quiet });
});

describe('readPdf (issue 2088)', () => {
  it('answers the whole file', async () => {
    const r = await readPdf(at('spec.pdf'), { scope });
    expect(r.ok && Buffer.from(r.bytes).toString()).toBe('%PDF-1.4 the rest');
  });

  it('sends memory that is this file and nothing else', async () => {
    const r = await readPdf(at('spec.pdf'), { scope });
    // a slice of Node's shared pool would be backed by 8 KB of other data
    expect(r.ok && r.bytes.buffer.byteLength).toBe(17);
  });

  it('takes a capital extension, and a header with junk before it', async () => {
    expect((await readPdf(at('LOUD.PDF'), { scope })).ok).toBe(true);
    expect((await readPdf(at('junk-first.pdf'), { scope })).ok).toBe(true);
  });

  it.each([
    ['a file that only has the name', 'liar.pdf', 'not-a-pdf'],
    ['a header too far in for any reader', 'late.pdf', 'not-a-pdf'],
    ['a PDF under another name', 'notes.txt', 'not-a-pdf'],
    ['a folder', 'folder.pdf', 'not-a-file'],
    ['nothing there', 'gone.pdf', 'not-found'],
  ])('refuses %s', async (_what, name, reason) => {
    expect(await readPdf(at(name), { scope })).toEqual({ ok: false, reason });
  });

  it('refuses one outside the read scope, by its own path and by a climb', async () => {
    const target = path.join(outside, 'private.pdf');
    expect(await readPdf(target, { scope })).toEqual({ ok: false, reason: 'out-of-scope' });
    const climb = path.join(root, '..', path.basename(outside), 'private.pdf');
    expect(await readPdf(climb, { scope })).toEqual({ ok: false, reason: 'out-of-scope' });
  });

  it('refuses a name that leads to a file of another kind', async () => {
    const link = { resolve: () => ({ ok: true as const, path: at('notes.txt') }) } as unknown as ReadScope;
    expect(await readPdf(at('spec.pdf'), { scope: link })).toEqual({ ok: false, reason: 'not-a-pdf' });
  });

  it('refuses one over the cap, and something that is not a path', async () => {
    expect(await readPdf(at('spec.pdf'), { scope, cap: 10 })).toEqual({ ok: false, reason: 'too-large' });
    expect(await readPdf(42, { scope })).toEqual({ ok: false, reason: 'invalid-path' });
  });
});
