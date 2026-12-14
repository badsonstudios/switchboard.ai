// Main's half of "links to other apps" (#1658): the only half that decides.
//
// The fake broker calls a handler the way the real one would after the grant
// check; `openExternal` is a recorder, so nothing here can launch an app.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../test-temp-dirs';
import type { Logger } from './log/logger';
import {
  APP_LINKS_FILE,
  fileAppLinkStore,
  permissionAllowed,
  registerAppLinksIpc,
  type AppLinkStore,
} from './app-links';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

function harness(initial: unknown = [], opts: { failWrite?: boolean; rejectOpen?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const opened: string[] = [];
  const lines: Array<{ level: string; msg: string }> = [];
  let stored: unknown = initial;
  const store: AppLinkStore = {
    read: () => stored,
    write: (list) => {
      if (opts.failWrite) throw new Error('disk full');
      stored = list;
    },
  };
  const at = (level: string) => (msg: string) => void lines.push({ level, msg });
  registerAppLinksIpc({
    broker: { handle: (c: string, fn: Handler) => handlers.set(c, fn) } as never,
    log: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } as unknown as Logger,
    store,
    openExternal: async (url) => {
      opened.push(url);
      if (opts.rejectOpen) throw new Error('no handler for this scheme');
    },
  });
  const call = (channel: string, ...args: unknown[]): unknown => {
    const fn = handlers.get(channel);
    if (!fn) throw new Error(`nothing on ${channel}`);
    return fn({}, ...args);
  };
  return { call, opened, lines, stored: () => stored, channels: () => [...handlers.keys()].sort() };
}

describe('links:openApp', () => {
  it('registers exactly its three channels', () => {
    expect(harness().channels()).toEqual(['links:appKinds', 'links:forgetAppKind', 'links:openApp']);
  });

  it('a FIRST click asks and opens nothing', () => {
    const h = harness();
    expect(h.call('links:openApp', 'vscode://file/a')).toBe('ask');
    expect(h.opened).toEqual([]);
    expect(h.stored()).toEqual([]);
  });

  it('Open (once) opens the exact string and remembers nothing', () => {
    const h = harness();
    expect(h.call('links:openApp', 'obsidian://open?vault=x&file=A%20b', 'once')).toBe('opened');
    expect(h.opened).toEqual(['obsidian://open?vault=x&file=A%20b']);
    expect(h.stored()).toEqual([]);
    expect(h.call('links:openApp', 'obsidian://open?vault=y')).toBe('ask');
  });

  it('Always remembers the kind, after which that kind opens without asking', () => {
    const h = harness();
    expect(h.call('links:openApp', 'VSCode://file/a', 'always')).toBe('opened');
    expect(h.stored()).toEqual(['vscode']);
    expect(h.call('links:openApp', 'vscode://file/b')).toBe('opened');
    expect(h.opened).toEqual(['VSCode://file/a', 'vscode://file/b']);
    // …and only that kind
    expect(h.call('links:openApp', 'slack://x')).toBe('ask');
  });

  it('refuses a hard-denied link on EVERY path, whatever the choice', () => {
    const h = harness();
    for (const url of ['ms-msdt://x', 'file://host/x.exe', 'javascript://%0aalert(1)', 'Search-MS://q', 'shell://startup']) {
      for (const choice of [undefined, 'once', 'always']) {
        expect(h.call('links:openApp', url, choice), `${url} ${choice}`).toBe('refused');
      }
    }
    expect(h.opened).toEqual([]);
    expect(h.stored()).toEqual([]);
    expect(h.lines.filter((l) => l.level === 'warn').length).toBeGreaterThan(0);
  });

  it('IGNORES a stored "always" for a hard-denied scheme', () => {
    const h = harness(['ms-msdt', 'file', 'search-ms', 'vscode']);
    expect(h.call('links:openApp', 'ms-msdt://id/PCWDiagnostic')).toBe('refused');
    expect(h.call('links:openApp', 'search-ms://query=x')).toBe('refused');
    expect(h.opened).toEqual([]);
    // the honest entry still works, and Settings never shows the planted ones
    expect(h.call('links:openApp', 'vscode://file/a')).toBe('opened');
    expect(h.call('links:appKinds')).toEqual(['vscode']);
  });

  it('refuses malformed links, web links and non-strings', () => {
    const h = harness(['vscode']);
    for (const url of ['vscode:file/a', ' vscode://a', 'https://example.test/', 'notes.md', 42, null]) {
      expect(h.call('links:openApp', url, 'once'), String(url)).toBe('refused');
    }
    expect(h.opened).toEqual([]);
  });

  it('refuses an unknown choice rather than reading it as "no choice"', () => {
    const h = harness(['vscode']);
    expect(h.call('links:openApp', 'vscode://a', 'yes please')).toBe('refused');
    expect(h.opened).toEqual([]);
  });

  it('an OS that has no handler is logged, not thrown (fail-open)', async () => {
    const h = harness([], { rejectOpen: true });
    expect(h.call('links:openApp', 'nosuchapp://x', 'once')).toBe('opened');
    await new Promise((r) => setTimeout(r, 0));
    expect(h.lines.some((l) => l.msg === 'links:openApp failed')).toBe(true);
  });

  it('a save that fails still opens the link the user chose, and says so in the log', () => {
    const h = harness([], { failWrite: true });
    expect(h.call('links:openApp', 'vscode://a', 'always')).toBe('opened');
    expect(h.opened).toEqual(['vscode://a']);
    expect(h.lines.some((l) => l.level === 'warn' && l.msg.includes('could not save'))).toBe(true);
  });
});

describe('links:appKinds and links:forgetAppKind', () => {
  it('lists the kinds, and a removed kind asks again', () => {
    const h = harness(['vscode', 'obsidian']);
    expect(h.call('links:appKinds')).toEqual(['obsidian', 'vscode']);
    expect(h.call('links:forgetAppKind', 'VSCode')).toEqual(['obsidian']);
    expect(h.call('links:openApp', 'vscode://a')).toBe('ask');
    expect(h.opened).toEqual([]);
  });

  it('forgetting something not on the list changes nothing', () => {
    const h = harness(['vscode']);
    expect(h.call('links:forgetAppKind', 'slack')).toEqual(['vscode']);
    expect(h.call('links:forgetAppKind', 42)).toEqual(['vscode']);
  });
});

describe('the stored file', () => {
  afterEach(() => cleanupTempDirs());

  it('round-trips, and a missing or corrupt file is "nothing allowed"', () => {
    const dir = tempDir('app-links-');
    const store = fileAppLinkStore(dir);
    expect(store.read()).toEqual([]);
    store.write(['vscode']);
    expect(store.read()).toEqual(['vscode']);
    fs.writeFileSync(path.join(dir, APP_LINKS_FILE), '{ not json');
    expect(store.read()).toEqual([]);
  });

  it('a hand-edited file with a hard-denied entry is not honoured', () => {
    const dir = tempDir('app-links-');
    fs.writeFileSync(path.join(dir, APP_LINKS_FILE), JSON.stringify({ version: 1, allowed: ['ms-msdt', 'obsidian'] }));
    const opened: string[] = [];
    const handlers = new Map<string, Handler>();
    registerAppLinksIpc({
      broker: { handle: (c: string, fn: Handler) => handlers.set(c, fn) } as never,
      log: { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger,
      store: fileAppLinkStore(dir),
      openExternal: async (u) => void opened.push(u),
    });
    expect(handlers.get('links:openApp')!({}, 'ms-msdt://x')).toBe('refused');
    expect(handlers.get('links:openApp')!({}, 'obsidian://open')).toBe('opened');
    expect(opened).toEqual(['obsidian://open']);
  });
});

describe('the permission backstop', () => {
  it("refuses Chromium's own hand-off to another app, and nothing else", () => {
    expect(permissionAllowed('openExternal')).toBe(false);
    for (const p of ['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen']) {
      expect(permissionAllowed(p), p).toBe(true);
    }
  });
});
