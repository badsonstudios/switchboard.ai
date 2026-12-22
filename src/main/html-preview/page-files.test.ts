import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../test-temp-dirs';
import { ReadScope } from '../fs/read-scope';
import { createLogger, LogSink } from '../log/logger';
import { lookAt, pageHome, pagePolicy, pageUrl, readPageFile, spelledPath } from './page-files';

const log = createLogger(new LogSink({ dir: tempDir('sb-html-log-') }), 'fs');
const PERCENT = String.fromCharCode(37);

/** A session folder with a page in it, and things beside it the page has no business with. */
function project(pageAt = 'mock/index.html') {
  const top = fs.realpathSync.native(tempDir('sb-html-'));
  const root = path.join(top, 'project');
  const files: Record<string, string> = {
    [pageAt]: '<!doctype html><title>x</title>',
    'mock/style.css': 'p{}',
    'mock/app.js': '1',
    'shared/theme.css': 'p{}',
    'logo.svg': '<svg/>',
    'mock/other.html': '<p>other',
    '.env': 'SECRET=1',
    'mock/.env.js': 'SECRET=1',
    'mock/data.json': '{}',
    'server.pem': 'KEY',
    'src/main.ts': 'x',
    '.git/hooks/x.js': 'x',
    '.config/x.css': 'x',
    '../outside.css': 'x',
  };
  for (const [name, body] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  const scope = new ReadScope({ sessionFolders: () => [root], log });
  const page = path.join(root, pageAt);
  const home = pageHome(page, scope.sessionRoots());
  const get = async (address: string) => {
    const spelled = spelledPath(new URL(address, pageUrl(home, 'tok')).href, home);
    return spelled ? await readPageFile(spelled, home, scope) : ({ ok: false, reason: 'not-ours' } as const);
  };
  return { top, root, scope, home, get };
}

describe('what a previewed page may load', () => {
  it.each([
    ['style.css', 'text/css'],
    ['./app.js?v=2#x', 'text/javascript'],
    ['../shared/theme.css', 'text/css'],
    ['/logo.svg', 'image/svg+xml'],
    ['index.html', 'text/html; charset=utf-8'],
  ])('%s, from its session folder', async (address, type) => {
    expect(await project().get(address)).toMatchObject({ ok: true, type });
  });

  it.each([
    ['.env', '/.env'],
    ['a hidden script', '.env.js'],
    ['data', 'data.json'],
    ['a key', '/server.pem'],
    ['source code', '/src/main.ts'],
    ['another page', 'other.html'],
    ["git's own files", '/.git/hooks/x.js'],
    ['a hidden folder', '/.config/x.css'],
    ['what is not there', 'nope.css'],
    // a browser stops `..` at the top, so this asks for project/outside.css
    ['a step above the folder', '/../outside.css'],
    ['an encoded step above it', `/${PERCENT}2e${PERCENT}2e/outside.css`],
    ['one with encoded slashes', `/..${PERCENT}2foutside.css`],
    ['one with encoded backslashes', `/..${PERCENT}5coutside.css`],
    ['one encoded twice', `/${PERCENT}252e${PERCENT}252e/outside.css`],
    ['a second stream of a file', `style.css${PERCENT}3Ax.css`],
    ['a NUL', `style.css${PERCENT}00.css`],
    ['bad encoding', `/${PERCENT}zz.css`],
  ])('not %s', async (_what, address) => {
    expect((await project().get(address)).ok).toBe(false);
  });

  it('not a drive or a share, spelled as one name', () => {
    const { home, top } = project();
    const outside = path.join(top, 'outside.css');
    for (const name of [outside, `//server/share/x.css`, `\\\\server\\share\\x.css`]) {
      expect(spelledPath(`sb-html://tok/${encodeURIComponent(name)}`, home)).toBeNull();
    }
  });

  it('not what a link in the folder leads out to', async () => {
    const { root, top, get } = project();
    const away = path.join(top, 'away');
    fs.mkdirSync(away);
    fs.writeFileSync(path.join(away, 'x.css'), 'p{}');
    // a junction needs no rights on Windows, and is a plain link elsewhere
    fs.symlinkSync(away, path.join(root, 'mock', 'linked'), 'junction');
    expect(await get('linked/x.css')).toEqual({ ok: false, reason: 'out-of-scope' });
  });

  it('not a hidden file by way of a link with an innocent name', async () => {
    const { root, get } = project();
    fs.symlinkSync(path.join(root, '.config'), path.join(root, 'mock', 'nice'), 'junction');
    expect(await get('nice/x.css')).toEqual({ ok: false, reason: 'out-of-scope' });
  });

  it('what is beside a page that is itself in a hidden folder, and still no other hidden folder', async () => {
    const { root, get } = project('.claude/work_files/idea.html');
    fs.writeFileSync(path.join(root, '.claude/work_files/idea.css'), 'p{}');
    fs.writeFileSync(path.join(root, '.claude/settings.js'), 'x');
    expect((await get('idea.css')).ok).toBe(true);
    expect((await get('../settings.js')).ok).toBe(false);
    expect((await get('/.config/x.css')).ok).toBe(false);
  });

  it('only what the read scope says yes to: a page picked by hand brings nothing with it', async () => {
    const { root } = project();
    const scope = new ReadScope({ sessionFolders: () => [], log });
    const page = path.join(root, 'mock', 'index.html');
    scope.addPicked(page);
    const home = pageHome(page, scope.sessionRoots());
    expect(home.root).toBe(path.dirname(page));
    expect((await readPageFile(page, home, scope)).ok).toBe(true);
    expect(await readPageFile(path.join(root, 'mock', 'style.css'), home, scope)).toEqual({ ok: false, reason: 'out-of-scope' });
  });

  it('nothing over the size limit', async () => {
    const { home, scope } = project();
    expect(await readPageFile(home.page, home, scope, 3)).toEqual({ ok: false, reason: 'too-large' });
  });
});

describe('how the page is written', () => {
  it('says UTF-8 only when it is, and reads .xhtml as XHTML', async () => {
    const { root, scope } = project();
    const type = async (name: string, body: Buffer): Promise<unknown> => {
      const page = path.join(root, name);
      fs.writeFileSync(page, body);
      const answer = await readPageFile(page, pageHome(page, scope.sessionRoots()), scope);
      return answer.ok && answer.type;
    };
    expect(await type('utf8.html', Buffer.from('<p>é'))).toBe('text/html; charset=utf-8');
    expect(await type('latin.htm', Buffer.from('<p>é', 'latin1'))).toBe('text/html');
    expect(await type('x.xhtml', Buffer.from('<html/>'))).toBe('application/xhtml+xml; charset=utf-8');
  });

  it('is found from the innermost session folder, odd names and all', () => {
    const top = path.resolve('/work');
    const page = path.join(top, 'app', 'a b', 'é#1.html');
    const home = pageHome(page, [top, path.join(top, 'app'), path.resolve('/elsewhere')]);
    expect(home.root).toBe(path.join(top, 'app'));
    expect(spelledPath(pageUrl(home, 'tok'), home)).toBe(page);
  });
});

describe("the page's policy", () => {
  it('names no address but its own, and never lets it read its files back', () => {
    const policy = pagePolicy('tok', false);
    expect(policy).not.toMatch(/https?:|\*/);
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("default-src 'none'");
  });
  it.each([true, false])('is a sandbox with no origin, no dialogs and no downloads (remote: %s)', (remote) => {
    const sandbox = pagePolicy('tok', remote).split('; ')[0];
    expect(sandbox).toBe('sandbox allow-scripts allow-forms allow-popups');
    expect(pagePolicy('tok', remote)).toContain("form-action 'none'");
  });
  it('refuses `javascript:` documents, which the guard would never see', () => {
    for (const remote of [true, false]) expect(pagePolicy('tok', remote)).toContain("require-trusted-types-for 'script'");
  });
  it('lets an allowed page onto the web, and still not back to its own files', () => {
    expect(pagePolicy('tok', true)).toContain('connect-src https: http:;');
  });
});

describe('looking at a file', () => {
  it('sees everything the disk keeps about it', async () => {
    const root = tempDir('sb-html-look-');
    const file = path.join(root, 'a.css');
    expect(await lookAt(file, root)).toEqual({ stamp: null, touched: 0 });
    fs.writeFileSync(file, 'a');
    const first = await lookAt(file, root);
    // an old time put back on it afterwards does not make it look old
    fs.utimesSync(file, new Date(0), new Date(0));
    const back = await lookAt(file, root);
    expect(back.stamp).not.toBe(first.stamp);
    expect(back.touched).toBeGreaterThanOrEqual(first.touched);
  });

  it('never follows a link: one to another computer would tell it what was asked for', async () => {
    const { root, top } = project();
    fs.mkdirSync(path.join(top, 'away', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(top, 'away', 'deep', 'x.css'), 'p{}');
    fs.symlinkSync(path.join(top, 'away'), path.join(root, 'linked'), 'junction');
    const stat = vi.spyOn(fs.promises, 'stat');
    const lstat = vi.spyOn(fs.promises, 'lstat');
    try {
      expect(await lookAt(path.join(root, 'linked', 'deep', 'x.css'), root)).toEqual({ stamp: null, touched: 0 });
      expect(stat).not.toHaveBeenCalled();
      expect(lstat.mock.calls.map(([asked]) => asked)).toEqual([path.join(root, 'linked')]);
    } finally {
      stat.mockRestore();
      lstat.mockRestore();
    }
  });
});
