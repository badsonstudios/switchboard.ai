// The `fs:read` channel end to end in main (P2-E16-01, §5.30 + §5.23).
//
// `read-scope.test.ts` pins the RULE and `read-file.test.ts` pins the READ;
// this pins that the handler obeys both and, just as importantly, that a
// refusal is written down. "Refused and logged" is the done-when, and a check
// that refuses silently is a check nobody can debug at 11pm.
//
// The fake broker is `sessions/ipc.test.ts`'s, for the same reason it exists
// there: it lets a channel be called without an Electron process.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { tempDir } from '../../test-temp-dirs';
import { Logger } from '../log/logger';
import { FileReadResult, MANUAL_ENTRY_PAGE } from '../../shared/ipc/fs';
import { FsIpcHandle, registerFsIpc, revealsInsteadOfOpening } from './ipc';
import { MAX_LINK_STATS } from '../../shared/ipc/fs';
import { HOST_STYLE, ReadScope } from './read-scope';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

function fakeBroker() {
  const handlers = new Map<string, Handler>();
  const sent: Array<{ channel: string; payload: unknown }> = [];
  return {
    broker: {
      handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
      // P2-E16-04 pushes; the real broker gates that on the window's grant, and
      // this records it so a test can read what a viewer would have been told.
      send: (_win: unknown, channel: string, payload: unknown) => sent.push({ channel, payload }),
    } as never,
    sent,
    channels: () => [...handlers.keys()],
    call: (channel: string, ...args: unknown[]): Promise<FileReadResult> => {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`nothing registered on ${channel}`);
      return Promise.resolve(fn({}, ...args) as FileReadResult);
    },
    /** …the same, from a NAMED caller — P2-E16-04 keys its watches by sender. */
    callAs: (event: unknown, channel: string, ...args: unknown[]): Promise<unknown> => {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`nothing registered on ${channel}`);
      return Promise.resolve(fn(event, ...args));
    },
  };
}

/** A logger that keeps its lines, so "and logged" is assertable. */
function recordingLog(): { log: Logger; lines: Array<{ level: string; msg: string; fields?: unknown }> } {
  const lines: Array<{ level: string; msg: string; fields?: unknown }> = [];
  const at =
    (level: string) =>
    (msg: string, fields?: unknown): void => {
      lines.push({ level, msg, fields });
    };
  const log = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => log,
  } as unknown as Logger;
  return { log, lines };
}

const BASE = tempDir('sb-fsipc-');
const ROOT = path.join(BASE, 'project');
/** a name long enough for Windows to give it a short one */
const ROOT_LONG = path.join(BASE, 'a project with a long name');
const OUTSIDE = path.join(BASE, 'secrets');
fs.mkdirSync(ROOT, { recursive: true });
fs.mkdirSync(ROOT_LONG, { recursive: true });
fs.mkdirSync(OUTSIDE, { recursive: true });
fs.writeFileSync(path.join(ROOT, 'PROGRESS.md'), '# progress\n');
fs.writeFileSync(path.join(ROOT, 'big.log'), 'z'.repeat(500));
fs.writeFileSync(path.join(OUTSIDE, 'id_rsa'), 'PRIVATE KEY\n');

describe('fs:read', () => {
  let bus: ReturnType<typeof fakeBroker>;
  let rec: ReturnType<typeof recordingLog>;
  let scope: ReadScope;

  beforeEach(() => {
    bus = fakeBroker();
    rec = recordingLog();
    scope = new ReadScope({ sessionFolders: () => [ROOT], log: rec.log });
    registerFsIpc({ broker: bus.broker, log: rec.log, scope, cap: 100 });
  });

  it('registers exactly the channels the capability map tags to this family', () => {
    expect(bus.channels()).toEqual([
      'fs:read',
      'fs:readPdf',
      'fs:listDir',
      'fs:listFiles',
      'fs:write',
      'fs:create',
      'fs:rename',
      'fs:trash',
      'fs:readAttachment',
      'fs:knownBy',
      'fs:pickFile',
      'fs:manual',
      'fs:openExternal',
      'fs:openPath',
      'fs:reveal',
      'fs:openViewable',
      'fs:statForLinks',
      'fs:openFromReply',
      'fs:watch',
      'fs:unwatch',
    ]);
  });

  it('fs:write is refused, and nothing is offered for editing, unless the switch is passed in', async () => {
    const file = path.join(ROOT, 'PROGRESS.md');
    const read = await bus.call('fs:read', file);
    expect(read).not.toHaveProperty('edit');
    expect(read).not.toHaveProperty('editRefusal');
    const ask = { root: ROOT, path: file, text: 'SECRET TEXT', encoding: 'utf-8', bom: false, base: 'x' };
    expect(await bus.call('fs:write', ask)).toEqual({ ok: false, reason: 'off' });
    expect(fs.readFileSync(file, 'utf8')).toBe('# progress\n');
    expect(rec.lines.some((l) => l.msg === 'fs:write refused: off')).toBe(true);
    expect(JSON.stringify(rec.lines)).not.toContain('SECRET TEXT');
  });

  it('with the switch on, a read says how to save and fs:write saves it', async () => {
    const on = fakeBroker();
    registerFsIpc({ broker: on.broker, log: rec.log, scope, cap: 100, editingAllowed: () => true });
    const file = path.join(ROOT, 'edit-me.txt');
    fs.writeFileSync(file, 'one');
    const read = await on.call('fs:read', file);
    if (!read.ok || !read.edit) throw new Error('not offered for editing');
    const { root, version, bom } = read.edit;
    expect(
      await on.call('fs:write', { root, path: file, text: 'two', encoding: read.encoding, bom, base: version.hash })
    ).toMatchObject({ ok: true });
    expect(fs.readFileSync(file, 'utf8')).toBe('two');
  });

  // E43 step 6a (issue 2106), through the real handlers.
  describe('a file that changed since it was loaded', () => {
    const file = path.join(ROOT, 'clash.txt');
    async function opened(text: string) {
      fs.writeFileSync(file, text);
      const on = fakeBroker();
      const handle = registerFsIpc({ broker: on.broker, log: rec.log, scope, cap: 100, editingAllowed: () => true });
      const look = async () => {
        const read = await on.call('fs:read', file);
        if (!read.ok || !read.edit) throw new Error('not offered for editing');
        return read.edit;
      };
      const save = (text2: string, base: string) =>
        on.call('fs:write', { root: ROOT, path: file, text: text2, encoding: 'utf-8', bom: false, base });
      return { handle, look, save };
    }
    const now = (): string => fs.readFileSync(file, 'utf8');

    it.each([
      ['in place', (text: string) => fs.writeFileSync(file, text)],
      ['by renaming another file over it', (text: string) => {
        fs.writeFileSync(`${file}.new`, text);
        fs.renameSync(`${file}.new`, file);
      }],
      ['with the old time put back', (text: string) => {
        const { atime, mtime } = fs.statSync(file);
        fs.writeFileSync(file, text);
        fs.utimesSync(file, atime, mtime);
      }],
    ])('written %s, unseen: a save never overwrites it silently', async (_how, change) => {
      const { look, save } = await opened('one');
      const { version } = await look();
      change('two');
      expect(await save('mine', version.hash)).toEqual({ ok: false, reason: 'changed' });
      expect(now()).toBe('two');
    });

    it('accepting the copy that was seen replaces that one, and no later one', async () => {
      const { look, save } = await opened('one');
      fs.writeFileSync(file, 'two');
      const seen = (await look()).version.hash;
      fs.writeFileSync(file, 'three');
      expect(await save('mine', seen)).toEqual({ ok: false, reason: 'changed' });
      expect(now()).toBe('three');
      expect(await save('mine', (await look()).version.hash)).toMatchObject({ ok: true });
      expect(now()).toBe('mine');
    });

    it('the same bytes written again are not a change', async () => {
      const { look, save } = await opened('one');
      const { version } = await look();
      fs.writeFileSync(file, 'one');
      fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
      expect(await save('mine', version.hash)).toMatchObject({ ok: true });
    });

    it('a read names the session whose tool call wrote it, and not after somebody else has', async () => {
      const { handle, look } = await opened('one');
      const writer = { session: 'card-1', name: 'ledger-core' };
      expect(await look()).not.toHaveProperty('writer');
      fs.writeFileSync(file, 'two');
      await handle.sessionWrote(writer, { file, at: Date.now() });
      expect((await look()).writer).toEqual(writer);
      const later = new Date(Date.now() + 5000);
      fs.writeFileSync(file, 'three');
      fs.utimesSync(file, later, later);
      expect(await look()).not.toHaveProperty('writer');
      // a file nobody may read, or that is gone again, is no error
      await handle.sessionWrote(writer, { file: path.join(ROOT, 'gone.txt'), at: Date.now() });
      await handle.sessionWrote(writer, { file: path.join(OUTSIDE, 'id_rsa'), at: Date.now() });
    });
  });

  /** the folder's Windows short name, or null where there is none */
  function shortName(dir: string): string | null {
    if (process.platform !== 'win32') return null;
    const said = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${dir}") do @echo %~sI"`], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
    }).stdout.trim();
    return said.includes('~') ? said : null;
  }

  it('who knows a file is asked by its real path, and never about one nobody may read', async () => {
    const on = fakeBroker();
    const asked: string[] = [];
    const web = { liveId: 'l1', card: 'c1', name: 'web', file: 'a.txt' };
    registerFsIpc({ broker: on.broker, log: rec.log, scope, cap: 100, knownBy: (real) => (asked.push(real), [web]) });
    const file = path.join(ROOT, 'known.txt');
    fs.writeFileSync(file, 'x');
    expect(await on.call('fs:knownBy', file)).toEqual([web]);
    for (const bad of [path.join(OUTSIDE, 'id_rsa'), 7, undefined]) expect(await on.call('fs:knownBy', bad)).toEqual([]);
    expect(asked).toEqual([fs.realpathSync.native(file)]);
  });

  // A session's folder as the user opened it is often not its real path. The
  // read and the save must both see through that, and only through that.
  it.for([
    ['a link to it', () => {
      const link = path.join(tempDir('sb-fsipc-link-'), 'way-in');
      fs.symlinkSync(ROOT, link, 'junction');
      return link;
    }],
    ['another letter case', () => (HOST_STYLE.caseInsensitive ? ROOT.toUpperCase() : null)],
    ['a Windows short name', () => shortName(ROOT_LONG)],
  ] as const)('a session folder opened by %s: its files can be edited, and nothing else', async ([how, spell], { skip }) => {
    const opened = spell();
    if (opened === null) return skip('this machine has no such spelling');
    const real = how === 'a Windows short name' ? ROOT_LONG : ROOT;
    const on = fakeBroker();
    const here = new ReadScope({ sessionFolders: () => [opened], log: rec.log });
    registerFsIpc({ broker: on.broker, log: rec.log, scope: here, cap: 100, editingAllowed: () => true });
    const file = path.join(real, 'spelled.txt');
    fs.writeFileSync(file, 'zero');
    // the file asked for in either spelling, saved with the folder the read named
    let n = 0;
    for (const asked of [path.join(opened, 'spelled.txt'), file]) {
      const read = await on.call('fs:read', asked);
      if (!read.ok || !read.edit) throw new Error(`not offered for editing: ${JSON.stringify(read)}`);
      expect(here.sessionRoots()).toEqual([read.edit.root]);
      const save = { path: asked, text: `save ${(n += 1)}`, encoding: read.encoding, bom: false, base: read.edit.version.hash };
      expect(await on.call('fs:write', { ...save, root: read.edit.root })).toMatchObject({ ok: true });
      expect(fs.readFileSync(file, 'utf8')).toBe(save.text);
    }
    // and the ways out are as shut as they are for the real path
    const secret = path.join(OUTSIDE, 'id_rsa');
    const out = path.join(real, 'way-out');
    fs.symlinkSync(OUTSIDE, out, 'junction');
    const root = here.sessionRoots()[0];
    const up = path.relative(fs.realpathSync.native(real), fs.realpathSync.native(secret));
    try {
      for (const asked of [
        `${opened}${path.sep}${up}`,
        path.join(opened, 'way-out', 'id_rsa'),
        secret,
      ]) {
        for (const from of [opened, root]) {
          const ask = { root: from, path: asked, text: 'x', encoding: 'utf-8', bom: false, base: 'x' };
          expect(await on.call('fs:write', ask), asked).toEqual({ ok: false, reason: 'out-of-scope' });
        }
        expect(await on.call('fs:read', asked), asked).toMatchObject({ ok: false });
      }
    } finally {
      fs.rmSync(out, { recursive: false, force: true });
    }
    expect(fs.readFileSync(secret, 'utf8')).toBe('PRIVATE KEY\n');
  });

  it('reads a file inside an open session folder', async () => {
    const r = await bus.call('fs:read', path.join(ROOT, 'PROGRESS.md'));
    expect(r).toMatchObject({ ok: true, text: '# progress\n', truncated: false });
  });

  it('refuses a path outside every root — AND logs it', async () => {
    const target = path.join(OUTSIDE, 'id_rsa');
    const r = await bus.call('fs:read', target);
    expect(r).toEqual({ ok: false, reason: 'out-of-scope' });
    // no bytes came back
    expect(JSON.stringify(r)).not.toContain('PRIVATE KEY');
    const line = rec.lines.find((l) => l.msg === 'fs:read refused: out-of-scope');
    expect(line?.level).toBe('warn');
    expect(line?.fields).toMatchObject({ path: target });
  });

  it('refuses a ../ climb out of the root, and logs the path that was ASKED for', async () => {
    const asked = path.join(ROOT, '..', 'secrets', 'id_rsa');
    expect(await bus.call('fs:read', asked)).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(rec.lines.some((l) => l.msg === 'fs:read refused: out-of-scope')).toBe(true);
  });

  it('answers a PDF on its own channel, and logs a refusal there too (issue 2088)', async () => {
    const pdf = path.join(ROOT, 'spec.pdf');
    fs.writeFileSync(pdf, '%PDF-1.4');
    try {
      expect(await bus.call('fs:readPdf', pdf)).toMatchObject({ ok: true });
      expect(await bus.call('fs:readPdf', path.join(ROOT, 'PROGRESS.md'))).toEqual({ ok: false, reason: 'not-a-pdf' });
      expect(rec.lines.some((l) => l.level === 'warn' && l.msg === 'fs:readPdf refused: not-a-pdf')).toBe(true);
    } finally {
      fs.rmSync(pdf);
    }
  });

  it('refuses a path that is not a path at all, without touching the disk', async () => {
    expect(await bus.call('fs:read', 42)).toEqual({ ok: false, reason: 'invalid-path' });
    expect(await bus.call('fs:read')).toEqual({ ok: false, reason: 'invalid-path' });
    expect(rec.lines.filter((l) => l.msg === 'fs:read refused: invalid-path')).toHaveLength(2);
  });

  it('answers not-found for a missing file in a folder it may read', async () => {
    expect(await bus.call('fs:read', path.join(ROOT, 'nope.md'))).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(rec.lines.some((l) => l.msg === 'fs:read refused: not-found')).toBe(true);
  });

  it('an over-cap file comes back truncated-with-a-flag, and the log says so', async () => {
    const r = await bus.call('fs:read', path.join(ROOT, 'big.log'));
    expect(r).toMatchObject({ ok: true, size: 500, truncated: true });
    expect(r.ok && r.text).toHaveLength(100);
    const line = rec.lines.find((l) => l.msg === 'fs:read truncated at the cap');
    // info, not warn: the caller got what it asked for. A user reporting "the
    // file looks cut off" and a 900 MB file are the same report from one side.
    expect(line?.level).toBe('info');
    expect(line?.fields).toMatchObject({ size: 500, cap: 100 });
  });

  it('a path picked by the user becomes readable through the same channel', async () => {
    // The seam P2-E16-02's `Open file…` calls. Nothing in the shipped app calls
    // it yet, which is exactly why it is asserted here.
    const target = path.join(OUTSIDE, 'id_rsa');
    expect(await bus.call('fs:read', target)).toEqual({ ok: false, reason: 'out-of-scope' });
    scope.addPicked(target);
    expect(await bus.call('fs:read', target)).toMatchObject({ ok: true, text: 'PRIVATE KEY\n' });
  });

  it('the handler resolves — it never rejects, whatever it is handed', async () => {
    // Every bridge call in the renderer is a bare `void x().then(...)` (#347).
    await expect(bus.call('fs:read', null)).resolves.toMatchObject({ ok: false });
    await expect(bus.call('fs:read', { toString: () => 'x' })).resolves.toMatchObject({ ok: false });
    await expect(bus.call('fs:read', ROOT)).resolves.toEqual({ ok: false, reason: 'not-a-file' });
  });
});

// ─── P2-E16-02: the viewer's three doors out of the app ────────────────────

/** A fake `FsShell` that records every call instead of touching the OS. */
function fakeShell() {
  const calls: Array<{ what: string; arg: string }> = [];
  /** every `defaultPath` the dialog was asked to open at (#569) */
  const hints: Array<string | undefined> = [];
  let picked: string | null = null;
  return {
    calls,
    hints,
    setPick: (p: string | null) => {
      picked = p;
    },
    shell: {
      openExternal: async (url: string) => {
        calls.push({ what: 'openExternal', arg: url });
      },
      trashItem: async (p: string) => {
        calls.push({ what: 'trashItem', arg: p });
        fs.renameSync(p, path.join(tempDir('sb-fsipc-bin-'), path.basename(p)));
      },
      openPath: async (p: string) => {
        calls.push({ what: 'openPath', arg: p });
        return '';
      },
      showItemInFolder: (p: string) => {
        calls.push({ what: 'reveal', arg: p });
      },
      pickFile: async (_win: unknown, defaultPath?: string) => {
        hints.push(defaultPath);
        return picked;
      },
    },
  };
}

describe('fs:listDir (#521 layer 2)', () => {
  // `list-dir.test.ts` owns the GUARD — every escape attempt, every bound. What
  // belongs here is the same thing the rest of this file owns: that the handler
  // obeys it, and that a refusal is WRITTEN DOWN. A scope check nobody can see
  // the refusals of is a check nobody can debug at 11pm.
  let bus: ReturnType<typeof fakeBroker>;
  let rec: ReturnType<typeof recordingLog>;

  beforeEach(() => {
    bus = fakeBroker();
    rec = recordingLog();
    registerFsIpc({
      broker: bus.broker,
      log: rec.log,
      scope: new ReadScope({ sessionFolders: () => [ROOT], log: rec.log }),
      dirCap: 100,
    });
  });

  it('lists a folder in scope', async () => {
    const r = (await bus.call('fs:listDir', { root: ROOT })) as unknown as {
      ok: boolean;
      entries: Array<{ name: string }>;
    };
    expect(r.ok).toBe(true);
    expect(r.entries.map((e) => e.name)).toContain('PROGRESS.md');
  });

  it('refuses an out-of-scope root — AND logs both strings it was sent', async () => {
    const r = await bus.call('fs:listDir', { root: OUTSIDE, path: OUTSIDE });
    expect(r).toEqual({ ok: false, reason: 'out-of-scope' });
    // nothing about what is in there crossed the bridge
    expect(JSON.stringify(r)).not.toContain('id_rsa');
    const line = rec.lines.find((l) => l.msg === 'fs:listDir refused: out-of-scope');
    expect(line?.level).toBe('warn');
    // BOTH halves, because either one can be the reason and they land on the
    // same word: a bad path under a good root is a different bug from a good
    // path under an invented root.
    expect(line?.fields).toMatchObject({ root: OUTSIDE, path: OUTSIDE });
  });

  it('refuses a ../ climb and logs it', async () => {
    const asked = path.join(ROOT, '..', 'secrets');
    expect(await bus.call('fs:listDir', { root: ROOT, path: asked })).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
    expect(rec.lines.some((l) => l.msg === 'fs:listDir refused: out-of-scope')).toBe(true);
  });

  it('never rejects, whatever an untyped caller sends', async () => {
    for (const junk of [undefined, null, 'x', 7, { root: {} }]) {
      await expect(bus.call('fs:listDir', junk)).resolves.toMatchObject({ ok: false });
    }
  });
});

describe('the document viewer’s shell channels (P2-E16-02)', () => {
  let bus: ReturnType<typeof fakeBroker>;
  let rec: ReturnType<typeof recordingLog>;
  let scope: ReadScope;
  let sh: ReturnType<typeof fakeShell>;

  beforeEach(() => {
    bus = fakeBroker();
    rec = recordingLog();
    sh = fakeShell();
    scope = new ReadScope({ sessionFolders: () => [ROOT], log: rec.log });
    registerFsIpc({
      broker: bus.broker,
      log: rec.log,
      scope,
      cap: 100,
      shell: sh.shell,
      getWindow: () => null,
    });
  });

  describe('fs:openExternal', () => {
    it('hands http, https and mailto to the browser', async () => {
      for (const url of ['http://example.com/a', 'https://example.com/b', 'mailto:a@b.c']) {
        expect(await bus.call('fs:openExternal', url)).toBe(true);
      }
      expect(sh.calls.map((c) => c.arg)).toEqual([
        'http://example.com/a',
        'https://example.com/b',
        'mailto:a@b.c',
      ]);
    });

    it('does NOTHING AT ALL for javascript:, and says so in the log', async () => {
      // The done-when names this one: "a `javascript:` link does nothing at
      // all". Not a warning dialog, not the browser — nothing.
      expect(await bus.call('fs:openExternal', 'javascript:alert(1)')).toBe(false);
      expect(sh.calls).toEqual([]);
      expect(rec.lines.some((l) => l.msg === 'fs:openExternal refused: scheme')).toBe(true);
    });

    it('refuses every other scheme a hostile document might reach for', async () => {
      const hostile = [
        'JavaScript:alert(1)', // case is not a defence
        'java\nscript:alert(1)',
        'data:text/html;base64,PHNjcmlwdD4=',
        'file:///etc/passwd',
        'vbscript:msgbox(1)',
        'ms-msdt:/id',
        'smb://host/share',
        'chrome://settings',
        '',
        '   ',
        null,
        42,
        {},
      ];
      for (const url of hostile) {
        expect(await bus.call('fs:openExternal', url)).toBe(false);
      }
      expect(sh.calls).toEqual([]);
    });
  });

  describe('fs:openPath and fs:reveal', () => {
    it('open and reveal a file inside the scope, using its RESOLVED path', async () => {
      const target = path.join(ROOT, 'PROGRESS.md');
      expect(await bus.call('fs:openPath', target)).toBe(true);
      expect(await bus.call('fs:reveal', target)).toBe(true);
      expect(sh.calls).toHaveLength(2);
      expect(sh.calls[0]).toMatchObject({ what: 'openPath' });
      expect(sh.calls[1]).toMatchObject({ what: 'reveal' });
      // fs.realpathSync.native may spell the temp dir differently than we do
      for (const c of sh.calls) expect(c.arg.endsWith('PROGRESS.md')).toBe(true);
    });

    it('refuses a path outside the scope — "open externally" is not a way past it', async () => {
      // `shell.openPath` on a `.exe` is EXECUTION, which is the whole reason
      // this re-checks the scope instead of trusting the renderer's string.
      const target = path.join(OUTSIDE, 'id_rsa');
      expect(await bus.call('fs:openPath', target)).toBe(false);
      expect(await bus.call('fs:reveal', target)).toBe(false);
      expect(sh.calls).toEqual([]);
      expect(rec.lines.filter((l) => l.msg.endsWith('refused: out-of-scope'))).toHaveLength(2);
    });

    it('refuses a ../ climb, because the check runs on the resolved path', async () => {
      const climb = path.join(ROOT, '..', 'secrets', 'id_rsa');
      expect(await bus.call('fs:openPath', climb)).toBe(false);
      expect(sh.calls).toEqual([]);
    });
  });

  describe('fs:openViewable: a picture or a page a reply offered (#1235)', () => {
    // Reached from ONE CLICK on markup an agent wrote. `shell.openPath` runs
    // whatever the system has registered for a file, so everything here is
    // about what that click can and cannot be aimed at.
    const file = (name: string, body = 'x'): string => {
      const p = path.join(ROOT, name);
      fs.writeFileSync(p, body);
      return p;
    };
    const refused = (reason: string): number =>
      rec.lines.filter((l) => l.msg === `fs:openViewable refused: ${reason}`).length;

    it('opens a picture and a web page inside the scope, by their RESOLVED path', async () => {
      for (const name of ['mock.svg', 'shot.PNG', 'page.html', 'old.htm']) {
        expect(await bus.call('fs:openViewable', file(name)), name).toBe(true);
      }
      expect(sh.calls.map((c) => c.what)).toEqual(['openPath', 'openPath', 'openPath', 'openPath']);
      expect(sh.calls[0].arg.endsWith('mock.svg')).toBe(true);
    });

    it('⚠️ refuses everything else IN THE SCOPE: a program is not a picture', async () => {
      for (const name of ['setup.bat', 'tool.exe', 'run.cmd', 'x.lnk', 'a.js', 'a.vbs', 'a.hta', 'notes.md', 'go.command']) {
        expect(await bus.call('fs:openViewable', file(name)), name).toBe(false);
      }
      expect(sh.calls).toEqual([]);
      expect(refused('not-viewable')).toBe(9);
    });

    it('⚠️ a page that is really a LINK TO A PROGRAM is refused: the type is checked on what it resolves to', async () => {
      const program = file('setup.bat', 'echo pwned');
      const disguised = path.join(ROOT, 'report.html');
      try {
        fs.symlinkSync(program, disguised);
      } catch {
        return; // this machine cannot make a symlink (no Developer Mode): nothing to prove here
      }
      expect(await bus.call('fs:openViewable', disguised)).toBe(false);
      expect(sh.calls).toEqual([]);
      expect(refused('not-viewable')).toBe(1);
    });

    it('refuses a FOLDER with a page’s name, a file that is not there, and a path outside the scope', async () => {
      fs.mkdirSync(path.join(ROOT, 'folder.html'), { recursive: true });
      expect(await bus.call('fs:openViewable', path.join(ROOT, 'folder.html'))).toBe(false);
      expect(await bus.call('fs:openViewable', path.join(ROOT, 'never-written.html'))).toBe(false);
      const outside = path.join(OUTSIDE, 'page.html');
      fs.writeFileSync(outside, 'x');
      expect(await bus.call('fs:openViewable', outside)).toBe(false);
      expect(await bus.call('fs:openViewable', path.join(ROOT, '..', 'secrets', 'page.html'))).toBe(false);
      expect(sh.calls).toEqual([]);
    });

    it('⚠️ a network path is refused AS A STRING: nobody is asked where it really is', async () => {
      const resolve = vi.spyOn(scope, 'resolve');
      const BS = String.fromCharCode(92);
      for (const p of [`${BS}${BS}evil.example${BS}share${BS}a.html`, '//evil.example/share/a.png']) {
        expect(await bus.call('fs:openViewable', p), p).toBe(false);
      }
      expect(resolve).not.toHaveBeenCalled();
      expect(sh.calls).toEqual([]);
    });

    it('refuses what is not a path at all, and a stream hidden behind a page’s name', async () => {
      for (const bad of [undefined, null, 42, '', { path: 'a.html' }]) {
        expect(await bus.call('fs:openViewable', bad)).toBe(false);
      }
      // `host.txt:payload.html` is an alternate data stream of host.txt on NTFS
      file('host.txt');
      expect(await bus.call('fs:openViewable', path.join(ROOT, 'host.txt:payload.html'))).toBe(false);
      expect(sh.calls).toEqual([]);
    });

    it('`fs:openPath` is untouched: the viewer’s own button still opens any file in the scope', async () => {
      expect(await bus.call('fs:openPath', path.join(ROOT, 'PROGRESS.md'))).toBe(true);
      expect(sh.calls).toHaveLength(1);
    });
  });

  describe('fs:openFromReply: a path a reply named (#1611)', () => {
    // Dan, 2026-11-17: a folder opens, a file opens in its associated app, and
    // anything that can be RUN is never run: the click shows it in its folder,
    // and there is no "run it anyway". Reached from one click on text an agent
    // wrote, so every check `fs:openViewable` makes is made here too.
    const DIR = path.join(ROOT, 'reply-paths');
    fs.mkdirSync(DIR, { recursive: true });
    const file = (name: string, body = 'x'): string => {
      const p = path.join(DIR, name);
      fs.writeFileSync(p, body);
      return p;
    };
    const refused = (reason: string): number =>
      rec.lines.filter((l) => l.msg === `fs:openFromReply refused: ${reason}`).length;
    const BS = String.fromCharCode(92);

    // THE TABLE: type × spelling → what the click does
    const OPENS = ['notes.md', 'plan.markdown', 'log.txt', 'shot.png', 'data.csv', 'report.PDF', 'page.html'];
    const REVEALS = [
      'setup.exe', 'run.bat', 'go.cmd', 'tool.ps1', 'mod.psm1', 'x.vbs', 'x.vbe', 'a.js', 'a.jse',
      'a.wsf', 'a.wsh', 'pkg.msi', 'patch.msp', 'link.lnk', 'saver.scr', 'app.hta', 'keys.reg',
      'old.com', 'x.pif', 'panel.cpl', 'lib.jar', 'build.sh', 'b.bash', 'fmt.ps1xml',
      'click.appref-ms', 'site.url', 'cmd.scf', 'setup.inf', 'one.application', 'g.gadget', 'con.msc',
      // case and Windows' own trailing-dot rule are not a way round it
      'LOUD.EXE', 'Mixed.Bat',
    ];

    it.each(OPENS)('opens %s in its associated app, by its RESOLVED path', async (name) => {
      expect(await bus.call('fs:openFromReply', file(name))).toBe('opened');
      expect(sh.calls).toHaveLength(1);
      expect(sh.calls[0].what).toBe('openPath');
      expect(sh.calls[0].arg.toLowerCase().endsWith(name.toLowerCase())).toBe(true);
    });

    it.each(REVEALS)('⚠️ never runs %s: it is shown in its folder instead', async (name) => {
      expect(await bus.call('fs:openFromReply', file(name, 'echo pwned'))).toBe('revealed');
      expect(sh.calls.map((c) => c.what)).toEqual(['reveal']);
    });

    it('the same, spelled with forward slashes, a ../ inside the scope, and mixed case', async () => {
      const exe = file('fwd.exe');
      const spellings = [
        exe.split(BS).join('/'),
        path.join(DIR, '..', 'reply-paths', 'fwd.exe'),
        ...(process.platform === 'win32' ? [exe.toUpperCase()] : []),
      ];
      for (const s of spellings) {
        expect(await bus.call('fs:openFromReply', s), s).toBe('revealed');
      }
      expect(sh.calls.every((c) => c.what === 'reveal')).toBe(true);
    });

    it('a FOLDER opens in the file manager', async () => {
      fs.mkdirSync(path.join(DIR, 'work_files'), { recursive: true });
      expect(await bus.call('fs:openFromReply', path.join(DIR, 'work_files'))).toBe('folder');
      expect(sh.calls.map((c) => c.what)).toEqual(['openPath']);
    });

    it('⚠️ a folder named like a program (a macOS .app) is shown, not opened', async () => {
      fs.mkdirSync(path.join(DIR, 'Thing.app'), { recursive: true });
      expect(await bus.call('fs:openFromReply', path.join(DIR, 'Thing.app'))).toBe('revealed');
      expect(sh.calls.map((c) => c.what)).toEqual(['reveal']);
    });

    it('⚠️ a harmless name that is really a LINK TO A PROGRAM is shown, not run', async () => {
      const program = file('payload.bat', 'echo pwned');
      const disguised = path.join(DIR, 'readme.txt');
      try {
        fs.symlinkSync(program, disguised);
      } catch {
        return; // this machine cannot make a symlink (no Developer Mode): nothing to prove here
      }
      expect(await bus.call('fs:openFromReply', disguised)).toBe('revealed');
      expect(sh.calls.map((c) => c.what)).toEqual(['reveal']);
    });

    it('refuses a path outside the scope, and a ../ climb out of it', async () => {
      const outside = path.join(OUTSIDE, 'notes.txt');
      fs.writeFileSync(outside, 'x');
      expect(await bus.call('fs:openFromReply', outside)).toBe(false);
      expect(await bus.call('fs:openFromReply', path.join(ROOT, '..', 'secrets', 'notes.txt'))).toBe(false);
      expect(await bus.call('fs:openFromReply', OUTSIDE)).toBe(false);
      expect(sh.calls).toEqual([]);
      expect(refused('out-of-scope')).toBe(3);
    });

    it('⚠️ a network path is refused AS A STRING: nobody is asked where it really is', async () => {
      const resolve = vi.spyOn(scope, 'resolve');
      for (const p of [`${BS}${BS}evil.example${BS}share${BS}a.txt`, '//evil.example/share/a.exe']) {
        expect(await bus.call('fs:openFromReply', p), p).toBe(false);
      }
      expect(resolve).not.toHaveBeenCalled();
      expect(sh.calls).toEqual([]);
    });

    it('refuses a file that is not there, and what is not a path at all', async () => {
      expect(await bus.call('fs:openFromReply', path.join(DIR, 'never-written.md'))).toBe(false);
      expect(refused('not-found')).toBe(1);
      for (const bad of [undefined, null, 42, '', { path: 'a.md' }, 'relative/a.md']) {
        expect(await bus.call('fs:openFromReply', bad)).toBe(false);
      }
      expect(sh.calls).toEqual([]);
    });

    it('⚠️ refuses a stream hidden behind a file’s name', async () => {
      file('host.txt');
      expect(await bus.call('fs:openFromReply', path.join(DIR, 'host.txt:payload.exe'))).toBe(false);
      expect(await bus.call('fs:openFromReply', path.join(DIR, 'host.txt:notes.txt'))).toBe(false);
      expect(sh.calls).toEqual([]);
    });

    it('`revealsInsteadOfOpening` on Linux and macOS: an execute bit is a program whatever its name', () => {
      // a script called `notes` with a shebang runs when it is opened there
      expect(revealsInsteadOfOpening('/p/notes', '/p/notes', 'file', 0o100755, 'linux')).toBe(true);
      expect(revealsInsteadOfOpening('/p/notes', '/p/notes', 'file', 0o100744, 'darwin')).toBe(true);
      expect(revealsInsteadOfOpening('/p/notes', '/p/notes', 'file', 0o100644, 'linux')).toBe(false);
      // a folder's execute bit means "may enter", not "runs"
      expect(revealsInsteadOfOpening('/p/dir', '/p/dir', 'dir', 0o40755, 'linux')).toBe(false);
      // Windows has no execute bit to read: the name decides
      expect(revealsInsteadOfOpening('C:\\p\\a.txt', 'C:\\p\\a.txt', 'file', 0o100777, 'win32')).toBe(false);
      // either spelling being a program is enough
      expect(revealsInsteadOfOpening('C:\\p\\a.txt', 'C:\\p\\b.exe', 'file', 0o100666, 'win32')).toBe(true);
      expect(revealsInsteadOfOpening('C:\\p\\a.exe.', 'C:\\p\\a.exe', 'file', 0o100666, 'win32')).toBe(true);
      expect(revealsInsteadOfOpening('C:\\p\\a.exe ', 'C:\\p\\x', 'file', 0o100666, 'win32')).toBe(true);
    });
  });

  describe('fs:statForLinks: which paths a reply named are really there (#1611)', () => {
    const DIR = path.join(ROOT, 'stat-links');
    fs.mkdirSync(path.join(DIR, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(DIR, 'a.md'), '# a');
    fs.writeFileSync(path.join(DIR, 'tool.exe'), 'x');
    fs.writeFileSync(path.join(OUTSIDE, 'b.md'), '# b');

    it('answers file, dir or null for each path, in order', async () => {
      const answer = await bus.call('fs:statForLinks', [
        path.join(DIR, 'a.md'),
        path.join(DIR, 'sub'),
        path.join(DIR, 'missing.md'),
        path.join(OUTSIDE, 'b.md'),
        path.join(DIR, 'tool.exe'),
        '//evil.example/share/x.md',
        42,
        'relative.md',
        path.join(DIR, 'a.md:hidden'),
      ]);
      // a program IS a file: whether a click runs it is the open's decision
      expect(answer).toEqual(['file', 'dir', null, null, 'file', null, null, null, null]);
      expect(sh.calls).toEqual([]);
    });

    it('looks at no more than MAX_LINK_STATS paths per call', async () => {
      const many = Array.from({ length: MAX_LINK_STATS + 10 }, () => path.join(DIR, 'a.md'));
      const answer = (await bus.call('fs:statForLinks', many)) as unknown as unknown[];
      expect(answer).toHaveLength(MAX_LINK_STATS);
    });

    it('a malformed call answers nothing, and is logged', async () => {
      for (const bad of [undefined, null, 'C:\\a.md', { 0: 'a' }]) {
        expect(await bus.call('fs:statForLinks', bad)).toEqual([]);
      }
      expect(rec.lines.filter((l) => l.msg === 'fs:statForLinks refused: invalid-path')).toHaveLength(4);
    });
  });

  describe('fs:pickFile', () => {
    it('grants what the user picked, so the read that follows succeeds', async () => {
      const target = path.join(OUTSIDE, 'id_rsa');
      expect(await bus.call('fs:read', target)).toEqual({ ok: false, reason: 'out-of-scope' });
      sh.setPick(target);
      expect(await bus.call('fs:pickFile')).toBe(target);
      expect(await bus.call('fs:read', target)).toMatchObject({ ok: true });
    });

    it('a cancelled dialog grants nothing and answers null', async () => {
      sh.setPick(null);
      expect(await bus.call('fs:pickFile')).toBe(null);
      expect(scope.pickedPaths()).toEqual([]);
    });

    // #569 — where the dialog OPENS. A hint grants nothing (the assertions
    // above own that); what these pin is that a renderer string reaching an OS
    // dialog is vetted before it gets there.
    const BACKSLASH = String.fromCharCode(92);

    describe('the starting-folder hint', () => {
      it('passes an absolute folder through', async () => {
        sh.setPick(path.join(OUTSIDE, 'a.txt'));
        await bus.call('fs:pickFile', OUTSIDE);
        expect(sh.hints.at(-1)).toBe(OUTSIDE);
      });

      it('grants nothing by itself — only the PICK does', async () => {
        const target = path.join(OUTSIDE, 'secret.txt');
        sh.setPick(null);
        await bus.call('fs:pickFile', OUTSIDE);
        expect(scope.pickedPaths()).toEqual([]);
        expect(await bus.call('fs:read', target)).toEqual({ ok: false, reason: 'out-of-scope' });
      });

      it.each([
        ['a relative path', 'somewhere/else'],
        ['an empty string', ''],
        ['a number', 42],
        ['an object', { defaultPath: '/tmp' }],
        ['a UNC share', BACKSLASH + BACKSLASH + 'host' + BACKSLASH + 'share'],
        ['a posix double-slash share', '//host/share'],
      ])('drops %s and lets the OS choose', async (_why, hint) => {
        sh.setPick(path.join(OUTSIDE, 'a.txt'));
        await bus.call('fs:pickFile', hint);
        expect(sh.hints.at(-1)).toBeUndefined();
      });
    });
  });
});

// ─── P2-E16-04: following the open file ────────────────────────────────────

describe('fs:watch / fs:unwatch (P2-E16-04)', () => {
  const FILE = path.join(ROOT, 'PROGRESS.md');

  let bus: ReturnType<typeof fakeBroker>;
  let rec: ReturnType<typeof recordingLog>;
  let scope: ReadScope;
  let handle: FsIpcHandle;
  let fire: (filename: string | null) => void;
  let closed: number;
  /** what the watch sees of the file; still, unless a test moves it */
  let stat: { mtimeMs: number; size: number; ino: number };

  const CHANGED = { channel: 'fs:changed', payload: { token: 'v1', state: 'changed' } };

  /** A renderer, as `callerOf` sees one: an id and a one-shot `destroyed`. */
  function sender(id: number) {
    const listeners: Array<() => void> = [];
    return {
      event: { sender: { id, once: (_e: string, fn: () => void) => listeners.push(fn) } },
      destroy: () => listeners.forEach((fn) => fn()),
    };
  }

  beforeEach(() => {
    bus = fakeBroker();
    rec = recordingLog();
    scope = new ReadScope({ sessionFolders: () => [ROOT], log: rec.log });
    closed = 0;
    fire = () => {};
    stat = { mtimeMs: 1, size: 1, ino: 1 };
    // The watch's timers run when a test says so, and the reads are real: how fast
    // the machine is decides nothing. (The clock is left alone; nothing waits on it.)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    handle = registerFsIpc({
      broker: bus.broker,
      log: rec.log,
      scope,
      cap: 100,
      getWindow: () => null,
      watch: {
        // The rules the debounce and the stat floor enforce are
        // `file-watch.test.ts`'s; what this file owns is the WIRING, so both
        // are turned down to nothing and the events are driven by hand.
        debounceMs: 0,
        pollMs: 1_000_000,
        watchFactory: (_dir, onChange) => {
          fire = onChange;
          return {
            close: () => {
              closed += 1;
            },
          };
        },
        probe: () => stat,
      },
    });
  });

  afterEach(() => {
    handle.stop();
    vi.useRealTimers();
  });

  it('watches a file in scope and pushes its change on fs:changed', async () => {
    expect(await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE })).toMatchObject({
      ok: true,
    });
    fire('PROGRESS.md');
    vi.advanceTimersByTime(1);
    expect(bus.sent).toEqual([CHANGED]);
  });

  it('refuses to watch what it would refuse to read, and logs it', async () => {
    const target = path.join(OUTSIDE, 'id_rsa');
    expect(await bus.callAs({}, 'fs:watch', { token: 'v1', path: target })).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
    expect(handle.watchStats().files).toBe(0);
    expect(rec.lines.some((l) => l.msg === 'fs:watch refused: out-of-scope')).toBe(true);
  });

  it('unwatching closes the watch — the panel-close path, asserted', async () => {
    await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE });
    expect(handle.watchStats()).toMatchObject({ files: 1, viewers: 1 });
    await bus.callAs({}, 'fs:unwatch', { token: 'v1' });
    expect(handle.watchStats()).toMatchObject({ files: 0, viewers: 0 });
    expect(closed).toBe(1);
  });

  it('survives the shapes an untyped caller can send', async () => {
    for (const req of [undefined, null, {}, { token: 42, path: FILE }, { token: 'v', path: 7 }]) {
      await expect(bus.callAs({}, 'fs:watch', req)).resolves.toMatchObject({ ok: false });
    }
    for (const req of [undefined, null, {}, { token: 42 }]) {
      await expect(bus.callAs({}, 'fs:unwatch', req)).resolves.toBe(true);
    }
    expect(handle.watchStats().files).toBe(0);
  });

  it('a destroyed window takes its watches with it, and hooks the sender ONCE', async () => {
    const a = sender(7);
    await bus.callAs(a.event, 'fs:watch', { token: 'v1', path: FILE });
    await bus.callAs(a.event, 'fs:watch', { token: 'v2', path: FILE });
    expect(handle.watchStats()).toMatchObject({ files: 1, viewers: 2 });
    a.destroy();
    expect(handle.watchStats()).toMatchObject({ files: 0, viewers: 0 });
    // one listener, not one per call: a viewer per glance would otherwise stack
    // a `destroyed` handler for the life of the window
    expect(closed).toBe(1);
  });

  // E43 step 6a (issue 2106)
  it('a session saying it wrote a file that is open here is passed on, with no event at all', async () => {
    await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE });
    await handle.sessionWrote({ session: 'card-1', name: 'web' }, { file: FILE, at: Date.now() });
    vi.advanceTimersByTime(1);
    expect(bus.sent).toEqual([CHANGED]);
  });

  // E43 step 6c (issue 2108)
  it('who is writing an open file is said as it starts, as it ends, and to a viewer that opens meanwhile', async () => {
    const now = (files: string[], liveId = 'l1', name = 'web'): void =>
      handle.sessionEditing({ liveId, writer: { session: `card-${liveId}`, name }, files });
    const web = { session: 'card-l1', name: 'web' };
    const core = { session: 'card-l2', name: 'core' };
    await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE });
    expect(bus.sent).toEqual([]);
    // a file nobody may read, and one that is not there yet, are not said
    now([FILE, path.join(OUTSIDE, 'id_rsa'), path.join(ROOT, 'new.txt')]);
    const notice = (token: string, by: unknown[]) => ({ ...CHANGED, payload: { token, state: 'editing', by } });
    expect(bus.sent).toEqual([notice('v1', [web])]);
    now([FILE], 'l2', 'core');
    await bus.callAs({}, 'fs:watch', { token: 'v2', path: FILE });
    expect(bus.sent.slice(1)).toEqual([notice('v1', [web, core]), notice('v1', [web, core]), notice('v2', [web, core])]);
    bus.sent.length = 0;
    now([], 'l2', '');
    now([]);
    now([]);
    expect(bus.sent.filter((m) => JSON.stringify(m).includes('v1'))).toEqual([notice('v1', [web]), notice('v1', [])]);
  });

  it('a read that a change is on its way behind says it may be half the file; unfollowed, it does not', async () => {
    expect(await bus.callAs({}, 'fs:read', FILE)).not.toHaveProperty('unfinished');
    await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE });
    expect(await bus.callAs({}, 'fs:read', FILE)).not.toHaveProperty('unfinished');
    fire('PROGRESS.md');
    expect(await bus.callAs({}, 'fs:read', FILE)).toMatchObject({ ok: true, unfinished: true });
    // and the change it was told of comes
    expect(bus.sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(bus.sent).toEqual([CHANGED]);
    expect(await bus.callAs({}, 'fs:read', FILE)).not.toHaveProperty('unfinished');
  });

  it('the change is reported while a read is running: the report is the word that another read is due', async () => {
    await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE });
    fire('PROGRESS.md');
    const reading = bus.callAs({}, 'fs:read', FILE);
    vi.advanceTimersByTime(1);
    expect(bus.sent).toEqual([CHANGED]); // before the read has its answer
    expect(await reading).not.toHaveProperty('unfinished');
    // written on while it was read, it may have caught half: said, and reported again
    const another = bus.callAs({}, 'fs:read', FILE);
    stat = { ...stat, mtimeMs: 2, size: 9 };
    expect(await another).toMatchObject({ unfinished: true });
    vi.advanceTimersByTime(1);
    expect(bus.sent).toEqual([CHANGED, CHANGED]);
  });

  it('stop() releases everything at quit', async () => {
    await bus.callAs({}, 'fs:watch', { token: 'v1', path: FILE });
    handle.stop();
    expect(handle.watchStats()).toMatchObject({ files: 0, viewers: 0 });
    expect(closed).toBe(1);
  });
});

describe('fs:manual (Help ▸ User manual)', () => {
  // A folder OUTSIDE every session root, which is what the installed manual is.
  const MANUAL = path.join(BASE, 'resources', 'manual');
  fs.mkdirSync(MANUAL, { recursive: true });
  fs.writeFileSync(path.join(MANUAL, MANUAL_ENTRY_PAGE), '# day one\n\n[next](02-sessions.md)\n');
  fs.writeFileSync(path.join(MANUAL, '02-sessions.md'), '# sessions\n');

  let bus: ReturnType<typeof fakeBroker>;
  let rec: ReturnType<typeof recordingLog>;
  const register = (manualDir?: () => string | null): void => {
    bus = fakeBroker();
    rec = recordingLog();
    registerFsIpc({
      broker: bus.broker,
      log: rec.log,
      scope: new ReadScope({ sessionFolders: () => [ROOT], log: rec.log }),
      manualDir,
    });
  };

  it('answers the first page, and the read that follows succeeds', async () => {
    register(() => MANUAL);
    const page = (await bus.call('fs:manual')) as unknown as string;
    expect(path.basename(page)).toBe(MANUAL_ENTRY_PAGE);
    expect(await bus.call('fs:read', page)).toMatchObject({ ok: true });
  });

  it('grants the FOLDER — a link to a neighbouring page is readable', async () => {
    register(() => MANUAL);
    const neighbour = path.join(MANUAL, '02-sessions.md');
    // not before anyone has asked for the manual…
    expect(await bus.call('fs:read', neighbour)).toEqual({ ok: false, reason: 'out-of-scope' });
    await bus.call('fs:manual');
    // …and afterwards, yes: this is the whole reason it is not a one-file grant
    expect(await bus.call('fs:read', neighbour)).toMatchObject({ ok: true, text: '# sessions\n' });
  });

  it('grants NOTHING above the manual folder', async () => {
    register(() => MANUAL);
    await bus.call('fs:manual');
    expect(await bus.call('fs:read', path.join(OUTSIDE, 'id_rsa'))).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
    expect(await bus.call('fs:read', path.join(MANUAL, '..', '..', 'secrets', 'id_rsa'))).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
  });

  it('takes no path from the caller — an argument cannot aim the grant', async () => {
    register(() => MANUAL);
    await bus.call('fs:manual', OUTSIDE);
    expect(await bus.call('fs:read', path.join(OUTSIDE, 'id_rsa'))).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
  });

  it('answers null AND logs when the folder is not on disk, or was never wired', async () => {
    const refused = (): boolean =>
      rec.lines.some((l) => l.level === 'warn' && l.msg.startsWith('fs:manual refused'));
    register(() => path.join(BASE, 'resources', 'no-such-manual'));
    expect(await bus.call('fs:manual')).toBe(null);
    expect(refused()).toBe(true);
    register();
    expect(await bus.call('fs:manual')).toBe(null);
    expect(refused()).toBe(true);
    register(() => null);
    expect(await bus.call('fs:manual')).toBe(null);
    expect(refused()).toBe(true);
  });

  it('a folder WITHOUT the first page is refused, logged — and NOT granted', async () => {
    // The order matters and this is what pins it: granting first and looking
    // second would answer null here and still leave the folder readable for the
    // rest of the run, with nothing on screen to show for it.
    const notAManual = path.join(BASE, 'resources', 'not-a-manual');
    fs.mkdirSync(notAManual, { recursive: true });
    fs.writeFileSync(path.join(notAManual, 'private.md'), 'not yours\n');
    register(() => notAManual);
    expect(await bus.call('fs:manual')).toBe(null);
    expect(rec.lines.some((l) => l.level === 'warn' && l.msg.startsWith('fs:manual refused'))).toBe(
      true
    );
    expect(await bus.call('fs:read', path.join(notAManual, 'private.md'))).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
  });

  it('a first page that is a FOLDER is not a page', async () => {
    const odd = path.join(BASE, 'resources', 'odd-manual');
    fs.mkdirSync(path.join(odd, MANUAL_ENTRY_PAGE), { recursive: true });
    register(() => odd);
    expect(await bus.call('fs:manual')).toBe(null);
  });
});

describe('fs:read — the encoding option (issue 2022)', () => {
  const LEGACY = path.join(ROOT, 'legacy.txt');
  fs.writeFileSync(LEGACY, Buffer.from([0xcf, 0xf0, 0x0a]));

  let bus: ReturnType<typeof fakeBroker>;
  beforeEach(() => {
    bus = fakeBroker();
    const rec = recordingLog();
    const scope = new ReadScope({ sessionFolders: () => [ROOT], log: rec.log });
    registerFsIpc({ broker: bus.broker, log: rec.log, scope, cap: 100 });
  });

  it('an offered encoding is used', async () => {
    const r = await bus.call('fs:read', LEGACY, { encoding: 'windows-1251' });
    expect(r).toMatchObject({ ok: true, encoding: 'windows-1251', encodingSource: 'chosen' });
  });

  it('anything else is ignored, not handed to TextDecoder: the read is the guess', async () => {
    for (const encoding of ['replacement', 'utf-16le', 'x-user-defined', 42, null]) {
      const r = await bus.call('fs:read', LEGACY, { encoding });
      expect(r).toMatchObject({ ok: true, encodingSource: 'detected' });
    }
    for (const opts of [undefined, null, 'windows-1251', []]) {
      const r = await bus.call('fs:read', LEGACY, opts);
      expect(r).toMatchObject({ ok: true, encodingSource: 'detected' });
    }
  });
});

describe('making, renaming and throwing away, over the bridge (E43 step 8)', () => {
  let bus: ReturnType<typeof fakeBroker>;
  let rec: ReturnType<typeof recordingLog>;
  let sh: ReturnType<typeof fakeShell>;
  let handle: FsIpcHandle;
  let root: string;
  const writer = { session: 'c1', name: 'web' };

  beforeEach(() => {
    bus = fakeBroker();
    rec = recordingLog();
    sh = fakeShell();
    root = fs.realpathSync.native(tempDir('sb-fsipc-ops-'));
    fs.mkdirSync(path.join(root, 'src', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'deep', 'a.txt'), 'one');
    handle = registerFsIpc({
      broker: bus.broker,
      log: rec.log,
      scope: new ReadScope({ sessionFolders: () => [root], log: rec.log }),
      shell: sh.shell,
      editingAllowed: () => true,
      appData: () => path.join(root, 'app data'),
      ops: { retryMs: [] },
      watch: { debounceMs: 5, pollMs: 20 },
    });
  });
  afterEach(() => handle.stop());

  const at = (...names: string[]): string => path.join(root, ...names);
  const notices = (): unknown[] => bus.sent.filter((s) => s.channel === 'fs:changed').map((s) => s.payload);
  /** long enough for the floor to have looked at every file more than once */
  const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 80));

  it('is off unless the switch is passed in', async () => {
    const off = fakeBroker();
    registerFsIpc({ broker: off.broker, log: rec.log, scope: new ReadScope({ sessionFolders: () => [root], log: rec.log }), shell: sh.shell });
    const answers = [
      await off.call('fs:create', { root, dir: root, name: 'x', kind: 'file' }),
      await off.call('fs:rename', { root, path: at('src'), name: 'x' }),
      await off.call('fs:trash', { root, paths: [at('src')] }),
    ];
    expect(answers).toEqual([1, 2, 3].map(() => ({ ok: false, reason: 'off' })));
    expect(sh.calls).toEqual([]);
  });

  it('a folder with a file open in it can be renamed: our own watch lets go, and follows', async () => {
    expect(await bus.call('fs:watch', { token: 't', path: at('src', 'deep', 'a.txt') })).toMatchObject({ ok: true });
    expect(await bus.call('fs:rename', { root, path: at('src'), name: 'lib' })).toMatchObject({ ok: true, from: at('src'), path: at('lib') });
    expect(handle.watchStats().watched).toEqual([at('lib', 'deep', 'a.txt')]);
    await settled();
    // it has not gone, and nobody is told that it has
    expect(notices()).toEqual([]);
    fs.writeFileSync(at('lib', 'deep', 'a.txt'), 'changed');
    await vi.waitFor(() => expect(notices()).toContainEqual({ token: 't', state: 'changed' }));
  });

  it('a file that is thrown away has gone, and its viewers are told once', async () => {
    await bus.call('fs:watch', { token: 't', path: at('src', 'deep', 'a.txt') });
    expect(await bus.call('fs:trash', { root, paths: [at('src')] })).toMatchObject({ results: [{ ok: true, real: at('src') }] });
    expect(sh.calls).toEqual([{ what: 'trashItem', arg: at('src') }]);
    await vi.waitFor(() => expect(notices()).toEqual([{ token: 't', state: 'gone' }]));
    await settled();
    expect(notices()).toHaveLength(1);
  });

  it('a refusal takes the watch up again', async () => {
    await bus.call('fs:watch', { token: 't', path: at('src', 'deep', 'a.txt') });
    fs.mkdirSync(at('lib'));
    expect(await bus.call('fs:rename', { root, path: at('src'), name: 'lib' })).toEqual({ ok: false, reason: 'exists' });
    fs.writeFileSync(at('src', 'deep', 'a.txt'), 'changed');
    await vi.waitFor(() => expect(notices()).toContainEqual({ token: 't', state: 'changed' }));
  });

  it('not while a session is writing something in it, and says which', async () => {
    const editing = (files: string[]): void => handle.sessionEditing({ liveId: 'l1', writer, files });
    editing([at('src', 'deep', 'a.txt')]);
    for (const p of [at('src'), at('src', 'deep', 'a.txt')]) {
      expect(await bus.call('fs:rename', { root, path: p, name: 'x' })).toEqual({ ok: false, reason: 'session-writing', by: ['web'] });
      expect(await bus.call('fs:trash', { root, paths: [p] })).toMatchObject({ results: [{ reason: 'session-writing', by: ['web'] }] });
    }
    editing([]);
    expect(await bus.call('fs:rename', { root, path: at('src'), name: 'x' })).toMatchObject({ ok: true });
  });

  it('who wrote a file is still known under its new name', async () => {
    await handle.sessionWrote(writer, { file: at('src', 'deep', 'a.txt'), at: Date.now() });
    await bus.call('fs:rename', { root, path: at('src'), name: 'lib' });
    expect(await bus.call('fs:read', at('lib', 'deep', 'a.txt'))).toMatchObject({ edit: { writer } });
  });

  it("the app's own files can be read and are read-only (issue 2130)", async () => {
    fs.mkdirSync(at('app data'));
    fs.writeFileSync(at('app data', 'workspace.json'), '{}');
    const read = await bus.call('fs:read', at('app data', 'workspace.json'));
    expect(read).toMatchObject({ ok: true, text: '{}', editRefusal: 'app-data' });
    expect(read).not.toHaveProperty('edit');
  });

  it('the bytes of a file, whatever it is, for a prompt: in scope, ordinary, not too large', async () => {
    const bytes = Buffer.from([0, 255, 137, 80]);
    fs.writeFileSync(at('a.png'), bytes);
    expect(await bus.call('fs:readAttachment', at('a.png'))).toEqual({ ok: true, name: 'a.png', bytes });
    expect(await bus.call('fs:readAttachment', at('src'))).toEqual({ ok: false, reason: 'not-a-file' });
    expect(await bus.call('fs:readAttachment', at('no'))).toEqual({ ok: false, reason: 'not-found' });
    expect(await bus.call('fs:readAttachment', path.join(OUTSIDE, 'id_rsa'))).toEqual({ ok: false, reason: 'out-of-scope' });
    const small = fakeBroker();
    registerFsIpc({ broker: small.broker, log: rec.log, scope: new ReadScope({ sessionFolders: () => [root], log: rec.log }), attachmentCap: 3 });
    expect(await small.call('fs:readAttachment', at('a.png'))).toEqual({ ok: false, reason: 'too-large' });
  });

  it('every refusal is written down', async () => {
    await bus.call('fs:create', { root: OUTSIDE, dir: OUTSIDE, name: 'x', kind: 'file' });
    await bus.call('fs:rename', { root, path: path.join(OUTSIDE, 'id_rsa'), name: 'x' });
    await bus.call('fs:trash', { root, paths: [path.join(OUTSIDE, 'id_rsa')] });
    for (const channel of ['fs:create', 'fs:rename', 'fs:trash']) {
      expect(rec.lines.some((l) => l.level === 'warn' && l.msg === `${channel} refused: out-of-scope`), channel).toBe(true);
    }
    expect(fs.readdirSync(OUTSIDE)).toContain('id_rsa');
    expect(fs.readdirSync(OUTSIDE)).not.toContain('x');
  });
});
