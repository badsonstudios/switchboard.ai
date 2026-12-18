// The capped read (P2-E16-01, §5.30).
//
// The done-when this file owns: "an over-cap file returns truncated-with-a-flag
// rather than hanging the bridge". Every file here is made under a tracked temp
// directory; nothing is read from or written to anywhere else.
import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { tempDir } from '../../test-temp-dirs';
import { MAX_FILE_READ_BYTES } from '../../shared/ipc/fs';
import { readCappedText, sniffEncoding, decodeText, SNIFF_BYTES } from './read-file';

const DIR = tempDir('sb-fsread-');
const write = (name: string, body: string | Buffer): string => {
  const p = path.join(DIR, name);
  fs.writeFileSync(p, body);
  return p;
};

describe('readCappedText', () => {
  it('reads a small file whole', async () => {
    const r = await readCappedText(write('small.md', '# hello\n\nworld\n'));
    expect(r).toEqual({
      ok: true,
      path: path.join(DIR, 'small.md'),
      text: '# hello\n\nworld\n',
      size: 15,
      truncated: false,
      encoding: 'utf-8',
      bytes: 15,
    });
  });

  it('reads an empty file as empty, not as a failure', async () => {
    const r = await readCappedText(write('empty.md', ''));
    expect(r).toEqual({
      ok: true,
      path: path.join(DIR, 'empty.md'),
      text: '',
      size: 0,
      truncated: false,
      encoding: 'utf-8',
      bytes: 0,
    });
  });

  it('keeps UTF-8 intact', async () => {
    const body = '# ✅ done — “quoted” … 日本語\n';
    const r = await readCappedText(write('utf8.md', body));
    expect(r.ok && r.text).toBe(body);
  });

  it('truncates an over-cap file and SAYS so, with the real size attached', async () => {
    // The flag alone would leave the viewer unable to say how much it is not
    // showing; `size` is the file on disk, `text.length` is what came back.
    const p = write('big.log', 'x'.repeat(1000));
    const r = await readCappedText(p, 100);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.truncated).toBe(true);
    expect(r.size).toBe(1000);
    expect(r.text).toHaveLength(100);
  });

  it('a file exactly AT the cap is not truncated', async () => {
    const r = await readCappedText(write('exact.log', 'y'.repeat(100)), 100);
    expect(r.ok && r.truncated).toBe(false);
    expect(r.ok && r.text).toHaveLength(100);
  });

  it('one byte over the cap IS truncated', async () => {
    const r = await readCappedText(write('over.log', 'y'.repeat(101)), 100);
    expect(r.ok && r.truncated).toBe(true);
  });

  it('never reads more than the cap, however big the file is', async () => {
    // 8 MiB with a 1 KiB cap: if the implementation read the file and sliced
    // afterwards, this would still pass — but the same code on a multi-GB log
    // is an out-of-memory crash of the whole app, which is why the read is
    // sized to the cap rather than to the file.
    const p = write('huge.log', Buffer.alloc(8 * 1024 * 1024, 0x61));
    const r = await readCappedText(p, 1024);
    expect(r.ok && r.text.length).toBe(1024);
    expect(r.ok && r.size).toBe(8 * 1024 * 1024);
    expect(r.ok && r.truncated).toBe(true);
  });

  it('a cap landing mid-character degrades that ONE glyph, not the read', async () => {
    // '✅' is three bytes; cutting at 2 leaves a partial sequence. The answer is
    // a replacement character and 2 MB of good text, not a throw.
    const r = await readCappedText(write('multi.md', '✅✅'), 2);
    expect(r.ok).toBe(true);
    expect(r.ok && r.text).toBe('�');
  });

  it('says not-found for a file that is not there', async () => {
    expect(await readCappedText(path.join(DIR, 'nope.md'))).toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('says not-a-file for a directory', async () => {
    // POSIX refuses at `open` with EISDIR; Windows opens it happily and the
    // stat is what catches it. Both paths answer the same thing.
    const sub = path.join(DIR, 'subdir');
    fs.mkdirSync(sub, { recursive: true });
    expect(await readCappedText(sub)).toEqual({ ok: false, reason: 'not-a-file' });
  });

  it('says unreadable for a file another program has locked (EBUSY)', async () => {
    const p = write('locked.md', '# held');
    const real = fs.promises.open.bind(fs.promises);
    const spy = vi.spyOn(fs.promises, 'open').mockImplementation(((file: fs.PathLike, ...rest: never[]) => {
      if (String(file) === p) {
        return Promise.reject(Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }));
      }
      return real(file, ...rest);
    }) as typeof fs.promises.open);
    try {
      expect(await readCappedText(p)).toEqual({ ok: false, reason: 'unreadable' });
    } finally {
      spy.mockRestore();
    }
  });

  // #1757: this used to open with a plain 'r', and a plain open of a FIFO on
  // Linux or macOS waits for a writer — here, until the test timed out. It is
  // refused from the path's stat now, with no open at all.
  it.runIf(process.platform !== 'win32')(
    'says not-a-file for a named pipe, at once and without opening it (POSIX)',
    async () => {
      const fifo = path.join(DIR, 'feed.md');
      execFileSync('mkfifo', [fifo]);
      const opened = vi.spyOn(fs.promises, 'open');
      try {
        expect(await readCappedText(fifo)).toEqual({ ok: false, reason: 'not-a-file' });
        expect(opened).not.toHaveBeenCalled();
      } finally {
        opened.mockRestore();
      }
    },
    10_000
  );

  it('the shipped cap is the shared constant, so the renderer can name it', async () => {
    const r = await readCappedText(write('tiny.md', 'x'));
    expect(r.ok && r.truncated).toBe(false);
    expect(MAX_FILE_READ_BYTES).toBe(2 * 1024 * 1024);
  });

  it('a zero cap answers empty-and-truncated rather than doing something strange', async () => {
    const r = await readCappedText(write('zerocap.md', 'content'), 0);
    expect(r).toMatchObject({ ok: true, text: '', size: 7, truncated: true });
  });
});

// ─── P2-E16-02: what encoding is this, and is it text at all? ──────────────

/** Write raw bytes, which is the only way to test a decoder. */
function writeBytes(name: string, bytes: number[] | Buffer): string {
  const p = path.join(DIR, name);
  fs.writeFileSync(p, Buffer.from(bytes as number[]));
  return p;
}

describe('sniffEncoding', () => {
  it('reads a BOM as the statement it is', () => {
    expect(sniffEncoding(Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]))).toEqual({
      encoding: 'utf-8',
      bomBytes: 3,
      binary: false,
    });
    expect(sniffEncoding(Uint8Array.from([0xff, 0xfe, 0x41, 0x00]))).toEqual({
      encoding: 'utf-16le',
      bomBytes: 2,
      binary: false,
    });
    expect(sniffEncoding(Uint8Array.from([0xfe, 0xff, 0x00, 0x41]))).toEqual({
      encoding: 'utf-16be',
      bomBytes: 2,
      binary: false,
    });
  });

  it('calls a NUL byte binary — and that is what BOM-less UTF-16 gets', () => {
    // The deliberate half of the carry-forward: without a BOM there is no way
    // to tell UTF-16LE from an arbitrary blob, and a wrong guess renders
    // mojibake as if it were the document.
    expect(sniffEncoding(Uint8Array.from([0x41, 0x00, 0x42, 0x00])).binary).toBe(true);
    expect(sniffEncoding(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x00])).binary).toBe(true);
  });

  it('an empty file and plain ASCII are text', () => {
    expect(sniffEncoding(new Uint8Array(0))).toMatchObject({ encoding: 'utf-8', binary: false });
    expect(sniffEncoding(Uint8Array.from([0x23, 0x20, 0x68, 0x69]))).toMatchObject({
      encoding: 'utf-8',
      binary: false,
    });
  });

  it('only looks at the first page, so a NUL past it does not condemn the file', () => {
    const buf = new Uint8Array(SNIFF_BYTES + 8);
    buf.fill(0x41);
    buf[SNIFF_BYTES + 4] = 0;
    expect(sniffEncoding(buf).binary).toBe(false);
  });
});

describe('decodeText', () => {
  it('decodes both UTF-16 byte orders to the same string', () => {
    const le = Buffer.from('héllo — ✅', 'utf16le');
    const be = Buffer.from(le);
    for (let i = 0; i < be.length; i += 2) {
      const a = be[i];
      be[i] = be[i + 1];
      be[i + 1] = a;
    }
    expect(decodeText(le, 'utf-16le')).toBe('héllo — ✅');
    expect(decodeText(be, 'utf-16be')).toBe('héllo — ✅');
  });

  it('drops half a code unit rather than throwing', () => {
    const le = Buffer.from('abc', 'utf16le');
    expect(decodeText(le.subarray(0, 5), 'utf-16le')).toBe('ab');
  });
});

describe('readCappedText — encodings and binaries (P2-E16-02)', () => {
  it('reports the BYTES it decoded, which the viewer needs to say "the first X of Y"', async () => {
    // NOT `text.length`: a UTF-16 file decodes to roughly half as many
    // characters as it had bytes, so measuring the decoded string renderer-side
    // would understate what was read by a factor of two.
    const r = await readCappedText(write('bytes.log', 'y'.repeat(1000)), 100);
    expect(r).toMatchObject({ ok: true, bytes: 100, size: 1000, truncated: true });
  });

  it('a UTF-16LE file with a BOM reads as text, not as mojibake', async () => {
    const body = '# hello\n\nworld — ✅\n';
    const file = writeBytes('utf16le.md', Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(body, 'utf16le'),
    ]));
    const r = await readCappedText(file);
    expect(r).toMatchObject({ ok: true, text: body, encoding: 'utf-16le' });
  });

  it('a UTF-16BE file with a BOM reads as text too', async () => {
    const body = 'hi ✅';
    const le = Buffer.from(body, 'utf16le');
    const be = Buffer.from(le);
    for (let i = 0; i < be.length; i += 2) {
      const a = be[i];
      be[i] = be[i + 1];
      be[i + 1] = a;
    }
    const file = writeBytes('utf16be.md', Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
    expect(await readCappedText(file)).toMatchObject({
      ok: true,
      text: body,
      encoding: 'utf-16be',
    });
  });

  it('strips a UTF-8 BOM instead of putting U+FEFF in front of the heading', async () => {
    const file = writeBytes('bom.md', Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('# hello\n', 'utf8'),
    ]));
    expect(await readCappedText(file)).toMatchObject({ ok: true, text: '# hello\n' });
  });

  it('a binary file answers binary with its size, and NO bytes cross', async () => {
    // A PNG header, then a NUL. The viewer shows a card built from the name and
    // the size; the garbage never leaves main.
    const file = writeBytes('logo.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x99]);
    expect(await readCappedText(file)).toEqual({
      ok: true,
      path: file,
      text: '',
      size: 10,
      truncated: false,
      binary: true,
    });
  });

  it('the bytes decide, not the extension — a .txt full of NULs is binary', async () => {
    const file = writeBytes('lying.txt', [0x68, 0x69, 0x00, 0x00]);
    expect(await readCappedText(file)).toMatchObject({ binary: true, text: '' });
  });
});

describe('readCappedText — files that are not UTF-8 (issue 2022)', () => {
  // Windows-1252 bytes for: He said “hi” — it’s café.
  const CP1252 = [
    0x48, 0x65, 0x20, 0x73, 0x61, 0x69, 0x64, 0x20, 0x93, 0x68, 0x69, 0x94, 0x20, 0x97, 0x20, 0x69, 0x74, 0x92,
    0x73, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x2e, 0x0a,
  ];
  const DECODED = String.fromCodePoint(
    0x48, 0x65, 0x20, 0x73, 0x61, 0x69, 0x64, 0x20, 0x201c, 0x68, 0x69, 0x201d, 0x20, 0x2014, 0x20, 0x69, 0x74,
    0x2019, 0x73, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x2e, 0x0a
  );

  it('valid UTF-8 reads exactly as before, with no encodingSource', async () => {
    const body = Buffer.from(String.fromCodePoint(0x63, 0x61, 0x66, 0xe9, 0x20, 0x65e5, 0x0a), 'utf8');
    const r = await readCappedText(writeBytes('utf8.txt', body));
    expect(r).toEqual({
      ok: true,
      path: path.join(DIR, 'utf8.txt'),
      text: body.toString('utf8'),
      size: body.length,
      truncated: false,
      encoding: 'utf-8',
      bytes: body.length,
    });
  });

  it('Windows-1252 curly quotes read as curly quotes, and the read says it guessed', async () => {
    const r = await readCappedText(writeBytes('legacy.txt', CP1252));
    expect(r).toMatchObject({ ok: true, text: DECODED, encoding: 'windows-1252', encodingSource: 'detected' });
    expect(JSON.stringify(r)).not.toContain(String.fromCodePoint(0xfffd));
  });

  it('a reader choice decodes with it, and says so', async () => {
    // 0xCF 0xF0 is "Пр" in Windows-1251
    const file = writeBytes('ru.txt', [0xcf, 0xf0, 0x0a]);
    const r = await readCappedText(file, MAX_FILE_READ_BYTES, 'windows-1251');
    expect(r).toMatchObject({
      ok: true,
      text: String.fromCodePoint(0x41f, 0x440, 0x0a),
      encoding: 'windows-1251',
      encodingSource: 'chosen',
    });
  });

  it('choosing UTF-8 gives today\'s lossy decode, still marked as a choice', async () => {
    const r = await readCappedText(writeBytes('choose-utf8.txt', CP1252), MAX_FILE_READ_BYTES, 'utf-8');
    expect(r).toMatchObject({ ok: true, encoding: 'utf-8', encodingSource: 'chosen' });
    expect((r as { text: string }).text).toContain(String.fromCodePoint(0xfffd));
  });

  it('a choice is ignored once the file is valid UTF-8: it reads as what it now is', async () => {
    const r = await readCappedText(write('now-utf8.txt', 'plain\n'), MAX_FILE_READ_BYTES, 'windows-1251');
    expect(r).toMatchObject({ ok: true, text: 'plain\n', encoding: 'utf-8' });
    expect(r).not.toHaveProperty('encodingSource');
  });

  it('a BOM still wins over a choice', async () => {
    const file = writeBytes('bom-choice.md', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# hi\n')]));
    const r = await readCappedText(file, MAX_FILE_READ_BYTES, 'windows-1251');
    expect(r).toMatchObject({ ok: true, text: '# hi\n', encoding: 'utf-8' });
    expect(r).not.toHaveProperty('encodingSource');
  });

  it('a UTF-8 file cut by the cap mid-character is still UTF-8, not a guess', async () => {
    // "ab" then a three-byte character, capped one byte into it
    const file = writeBytes('cut.txt', Buffer.from(String.fromCodePoint(0x61, 0x62, 0x65e5), 'utf8'));
    const r = await readCappedText(file, 3);
    expect(r).toMatchObject({ ok: true, encoding: 'utf-8', truncated: true });
    expect(r).not.toHaveProperty('encodingSource');
  });
});

describe('readCappedText — a legacy file whose only non-ASCII byte is its last (issue 2022 review)', () => {
  it('"caf" + 0xE9 with no newline is Windows-1252, not UTF-8 with a replacement glyph', async () => {
    const r = await readCappedText(writeBytes('cafe.txt', [0x63, 0x61, 0x66, 0xe9]));
    expect(r).toMatchObject({
      ok: true,
      text: String.fromCodePoint(0x63, 0x61, 0x66, 0xe9),
      encoding: 'windows-1252',
      encodingSource: 'detected',
    });
  });

  it('a legacy decoder that throws falls back to UTF-8, not to "unreadable"', async () => {
    const Real = TextDecoder;
    class Broken extends Real {
      constructor(label?: string, opts?: TextDecoderOptions) {
        if (label === 'windows-1251') throw new RangeError('no such decoder');
        super(label, opts);
      }
    }
    vi.stubGlobal('TextDecoder', Broken);
    try {
      const r = await readCappedText(writeBytes('no-decoder.txt', [0xcf, 0xf0]), MAX_FILE_READ_BYTES, 'windows-1251');
      expect(r).toMatchObject({ ok: true, encoding: 'utf-8' });
      expect(r).not.toHaveProperty('encodingSource');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
