// What a sent file is answered with, by handle (issue 2358). As next door
// (`picture-serve.test.ts`), what these REFUSE is the deliverable.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createLogger, LogSink } from '../log/logger';
import { tempDir } from '../../test-temp-dirs';
import { sentPictureUrl } from '../../shared/sent-file';
import { docImageUrl } from '../../shared/doc-image';
import { registerDocImageProtocol } from '../fs/doc-image';
import { ReadScope } from '../fs/read-scope';
import { SentFileStore } from './sent-files';
import { MAX_RAW_SENT_PICTURE_BYTES, MAX_SENT_SVG_BYTES, createSentFiles, locate, type SentFileService } from './sent-file-serve';

const log = createLogger(new LogSink({ dir: tempDir('sb-sent-log-') }), 'fs');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==',
  'base64'
);
const ID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const BS = String.fromCharCode(92);

/** a PNG that says it is this big, and is not */
function claims(width: number, height: number): Buffer {
  const b = Buffer.from(PNG);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

interface Serving {
  service: SentFileService;
  scope: ReadScope;
  draw: ReturnType<typeof vi.fn<() => { body: Buffer; mime: string } | null>>;
}
function serving(file: string | undefined): Serving {
  const store = new SentFileStore(() => ID);
  store.keep({}, [file]);
  const scope = new ReadScope({ sessionFolders: () => [], log });
  const draw = vi.fn<() => { body: Buffer; mime: string } | null>(() => ({ body: Buffer.from('small'), mime: 'image/png' }));
  return { service: createSentFiles({ store, draw, grant: (p) => scope.addSent(p), log }), scope, draw };
}
function written(name: string, body: Buffer | string): string {
  const file = path.join(fs.realpathSync.native(tempDir('sb-sent-')), name);
  fs.writeFileSync(file, body);
  return file;
}

afterEach(() => vi.restoreAllMocks());

describe('what a sent file is now', () => {
  it('a picture, with its size; anything else a card with its bytes counted', async () => {
    expect(await serving(written('a.png', PNG)).service.look(ID)).toEqual({ state: 'picture', width: 2, height: 1 });
    expect(await serving(written('notes.md', 'hello')).service.look(ID)).toEqual({ state: 'file', size: 5 });
  });

  it('the BYTES decide: a text called .png is a card, and so is a picture too big to decode', async () => {
    expect(await serving(written('a.png', 'not a picture')).service.look(ID)).toMatchObject({ state: 'file' });
    expect(await serving(written('a.png', claims(60_000, 60_000))).service.look(ID)).toMatchObject({ state: 'file' });
  });

  it('a file that has gone, or goes later, is gone', async () => {
    const file = written('a.png', PNG);
    const { service } = serving(file);
    expect((await service.look(ID)).state).toBe('picture');
    fs.unlinkSync(file);
    expect(await service.look(ID)).toEqual({ state: 'gone' });
    expect(await service.open(ID)).toEqual({ ok: false, look: { state: 'gone' } });
    expect(await service.picture(sentPictureUrl(ID))).toEqual({ ok: false, reason: 'not-found' });
  });

  it('a file whose place nobody knows says that: it is not called gone, and not guessed', async () => {
    const lstat = vi.spyOn(fs.promises, 'lstat');
    const { service, scope } = serving(undefined);
    expect(await service.look(ID)).toEqual({ state: 'unknown-place' });
    expect(await service.open(ID)).toEqual({ ok: false, look: { state: 'unknown-place' } });
    expect((await service.picture(sentPictureUrl(ID))).ok).toBe(false);
    expect(lstat).not.toHaveBeenCalled();
    expect(scope.roots()).toEqual([]);
  });

  // On Windows a colon in a name reaches a stream hidden inside a file (and
  // `::$DATA` is the file itself under a name no other check knows). Elsewhere
  // it is an ordinary letter, and refusing it would refuse an ordinary file.
  it.each(['a.txt:hidden', 'a.txt::$DATA'])('%s is a hidden stream on Windows, and is refused there', async (name) => {
    const plain = written('a.txt', 'in sight');
    const file = path.join(path.dirname(plain), name);
    fs.writeFileSync(file, 'out of sight');
    expect(fs.readFileSync(file, 'utf8')).toBe('out of sight');
    const { service, scope } = serving(file);
    const windows = path.sep !== '/';
    expect(await service.look(ID)).toEqual(windows ? { state: 'not-a-file' } : { state: 'file', size: 12 });
    expect((await service.open(ID)).ok).toBe(!windows);
    expect(scope.roots()).toEqual(windows ? [] : [file]);
  });

  it('a folder is not a file, and is not opened', async () => {
    const { service, scope } = serving(tempDir('sb-sent-dir-'));
    expect(await service.look(ID)).toEqual({ state: 'not-a-file' });
    expect(await service.open(ID)).toEqual({ ok: false, look: { state: 'not-a-file' } });
    expect(scope.roots()).toEqual([]);
  });

  it('only a handle main wrote down is looked at', async () => {
    const file = written('a.png', PNG);
    const { service } = serving(file);
    const stat = vi.spyOn(fs.promises, 'lstat');
    for (const claim of [OTHER, file, '', null, 7, { id: ID }]) {
      expect(await service.look(claim)).toEqual({ state: 'gone' });
      expect((await service.open(claim)).ok).toBe(false);
    }
    expect(stat).not.toHaveBeenCalled();
  });
});

describe('another computer is never asked', () => {
  it.each([`${BS}${BS}host${BS}share${BS}a.png`, '//host/share/a.png', `${BS}${BS}?${BS}UNC${BS}host${BS}share${BS}a.png`])(
    'refuses %s as a string',
    async (file) => {
      const lstat = vi.spyOn(fs.promises, 'lstat');
      const stat = vi.spyOn(fs.promises, 'stat');
      const open = vi.spyOn(fs.promises, 'open');
      const { service, scope } = serving(file);
      expect(await service.look(ID)).toEqual({ state: 'network' });
      expect(await service.open(ID)).toEqual({ ok: false, look: { state: 'network' } });
      expect((await service.picture(sentPictureUrl(ID))).ok).toBe(false);
      for (const asked of [lstat, stat, open]) expect(asked).not.toHaveBeenCalled();
      expect(scope.roots()).toEqual([]);
    }
  );

  it('nor through a link that leads there: its text is read and it is not followed', async () => {
    const link = written('a.png', PNG);
    vi.spyOn(fs.promises, 'lstat').mockImplementation(((p: string) =>
      Promise.resolve({ isSymbolicLink: () => p === link })) as unknown as typeof fs.promises.lstat);
    vi.spyOn(fs.promises, 'readlink').mockResolvedValue(`${BS}${BS}host${BS}share${BS}a.png`);
    const stat = vi.spyOn(fs.promises, 'stat');
    const open = vi.spyOn(fs.promises, 'open');
    const { service } = serving(link);
    expect(await service.look(ID)).toEqual({ state: 'network' });
    expect(stat).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});

describe('links', () => {
  it('a link to a folder is followed, and the answer has no link left in it', async () => {
    const file = written('a.png', PNG);
    const link = path.join(tempDir('sb-sent-link-'), 'there');
    // a junction on Windows, which needs no special right to make
    fs.symlinkSync(path.dirname(file), link, 'junction');
    expect(await locate(path.join(link, 'a.png'))).toEqual({ ok: true, real: file });
    expect(await locate(path.join(link, 'gone.png'))).toEqual({ ok: false, look: { state: 'gone' } });
  });

  it('links that lead in a circle end, and are refused', async () => {
    vi.spyOn(fs.promises, 'lstat').mockResolvedValue({ isSymbolicLink: () => true } as fs.Stats);
    vi.spyOn(fs.promises, 'readlink').mockResolvedValue('again');
    expect(await locate(path.resolve(path.sep, 'x'))).toEqual({ ok: false, look: { state: 'unreadable' } });
  });
});

describe('the picture', () => {
  it('is what was drawn, once for the same file, and again when the file changed', async () => {
    const file = written('a.png', PNG);
    const { service, draw } = serving(file);
    expect(await service.picture(sentPictureUrl(ID))).toEqual({ ok: true, body: Buffer.from('small'), mime: 'image/png' });
    await service.picture(sentPictureUrl(ID));
    expect(draw).toHaveBeenCalledTimes(1);
    fs.writeFileSync(file, Buffer.concat([PNG, Buffer.alloc(9)]));
    await service.picture(sentPictureUrl(ID));
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('is never drawn from a file that is not one', async () => {
    const { service, draw } = serving(written('a.png', 'text'));
    expect(await service.picture(sentPictureUrl(ID))).toEqual({ ok: false, reason: 'not-an-image' });
    const huge = serving(written('b.png', claims(60_000, 60_000)));
    expect((await huge.service.picture(sentPictureUrl(ID))).ok).toBe(false);
    expect(draw).not.toHaveBeenCalled();
    expect(huge.draw).not.toHaveBeenCalled();
  });

  it('a GIF main cannot make smaller goes as it is, and a very large one is a card', async () => {
    const gif = (size: number): Buffer => {
      const b = Buffer.alloc(size, 1);
      Buffer.from([...Buffer.from('GIF89a'), 16, 0, 16, 0]).copy(b);
      return b;
    };
    const small = serving(written('a.gif', gif(64)));
    small.draw.mockReturnValue(null);
    expect(await small.service.picture(sentPictureUrl(ID))).toMatchObject({ ok: true, mime: 'image/gif' });
    const large = serving(written('b.gif', gif(MAX_RAW_SENT_PICTURE_BYTES + 1)));
    expect(await large.service.look(ID)).toMatchObject({ state: 'file' });
  });

  it('an SVG is served as one, for an <img>, and a very large one is a card', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const { service, draw } = serving(written('a.svg', svg));
    expect(await service.look(ID)).toEqual({ state: 'picture' });
    expect(await service.picture(sentPictureUrl(ID))).toEqual({ ok: true, body: Buffer.from(svg), mime: 'image/svg+xml' });
    expect(draw).not.toHaveBeenCalled();
    const large = serving(written('b.svg', Buffer.alloc(MAX_SENT_SVG_BYTES + 1, 32)));
    expect(await large.service.look(ID)).toMatchObject({ state: 'file' });
  });

  it('has a host of its own: a path cannot be asked through it, nor a handle through the path’s', async () => {
    const file = written('a.png', PNG);
    const { service, scope } = serving(file);
    let handler: ((r: { url: string }) => Promise<Response>) | undefined;
    registerDocImageProtocol({ handle: (_s, h) => void (handler = h) }, { scope, log, sent: (u) => service.picture(u) });
    const status = async (url: string): Promise<number> => (await handler!({ url })).status;
    expect(await status(sentPictureUrl(ID))).toBe(200);
    expect(await status(sentPictureUrl(OTHER))).toBe(404);
    expect(await status(`sb-doc-image://sent/?path=${encodeURIComponent(file)}`)).toBe(400);
    // the same file BY PATH is still outside what this app may read
    expect(await status(docImageUrl(file))).toBe(403);
  });
});

describe('the press', () => {
  it('opens up that one file to the viewer: not before, not its folder, and not for writing', async () => {
    const file = written('notes.md', 'hello');
    const beside = path.join(path.dirname(file), 'secret.md');
    fs.writeFileSync(beside, 'x');
    const { service, scope } = serving(file);
    await service.look(ID);
    expect(scope.resolve(file).ok).toBe(false);
    expect(await service.open(ID)).toEqual({ ok: true, path: file });
    expect(scope.resolve(file).ok).toBe(true);
    expect(scope.resolve(beside).ok).toBe(false);
    expect(scope.sessionRoots()).toEqual([]);
  });
});
