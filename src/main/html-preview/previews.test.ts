// A preview's life, over stand-ins for Electron's windows. What a real page can and
// cannot do in a real one is `e2e/html-preview.spec.ts`'s.
import { EventEmitter } from 'events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HtmlPicture, HtmlPreviewEvent, HtmlPreviewState } from '../../shared/html-preview';
import { tempDir } from '../../test-temp-dirs';
import { createLogger, LogSink } from '../log/logger';
import type { Looked } from './page-files';
import { BUSY_LIMIT, HtmlPreviews, LINGER_MS, LOOK_MS, MAX_PAGE_MEMORY_KB, MAX_PREVIEWS, PRESS_MS, PULSE_MS, scrollFrom, START_AT_ALL_MS, START_MS, surfaceFrom } from './previews';

const log = createLogger(new LogSink({ dir: tempDir('sb-previews-log-') }), 'fs');
const PAGE = process.platform === 'win32' ? 'C:\\p\\mock\\index.html' : '/p/mock/index.html';
const ROOT = process.platform === 'win32' ? 'C:\\p' : '/p';

type Handler = (event: { preventDefault(): void; url?: string }) => void;
class FakeContents extends EventEmitter {
  static next = 1;
  readonly id = FakeContents.next++;
  loading = false;
  /** what the page's scripts answer; undefined for one that never does */
  answer: unknown = { x: 0, y: 0 };
  ran: string[] = [];
  sent: unknown[] = [];
  invalidated = 0;
  popup: ((d: { url: string }) => unknown) | undefined;
  mainFrame = {
    framesInSubtree: [{ osProcessId: 1000 + this.id }],
    executeJavaScript: (): Promise<unknown> => (this.answer === undefined ? new Promise(() => undefined) : Promise.resolve(0)),
  };
  crashed = false;
  forcefullyCrashRenderer = (): void => {
    this.crashed = true;
    this.emit('render-process-gone');
  };
  told: string[] = [];
  declare answers: () => Promise<void>;
  debugger = { attach: () => undefined, on: () => undefined, sendCommand: (name: string) => (this.told.push(name), this.answers()) };
  isLoadingMainFrame = (): boolean => this.loading;
  setWebRTCIPHandlingPolicy = vi.fn();
  setAudioMuted = vi.fn();
  setFrameRate = vi.fn();
  startPainting = vi.fn();
  stopPainting = vi.fn();
  invalidate = (): void => void (this.invalidated += 1);
  sendInputEvent = (e: unknown): void => void this.sent.push(e);
  setWindowOpenHandler = (h: (d: { url: string }) => unknown): void => void (this.popup = h);
  executeJavaScriptInIsolatedWorld = (_w: number, [{ code }]: [{ code: string }]): Promise<unknown> => {
    this.ran.push(code);
    return this.answer === undefined ? new Promise(() => undefined) : Promise.resolve(this.answer);
  };
  navigate(url: string): boolean {
    let stopped = false;
    this.emit('will-navigate', { url, preventDefault: () => { stopped = true; } } satisfies Parameters<Handler>[0]);
    return stopped;
  }
}
FakeContents.prototype.answers = async () => undefined;
class FakeWindow extends EventEmitter {
  static next = 1;
  readonly id = FakeWindow.next++;
  readonly webContents = new FakeContents();
  url = '';
  gone = false;
  size: [number, number] = [0, 0];
  static failure: Error | undefined;
  loadURL = async (url: string): Promise<void> => {
    this.url = url;
    if (FakeWindow.failure) throw FakeWindow.failure;
  };
  isDestroyed = (): boolean => this.gone;
  static bigger = 0;
  setBounds = (b: { width: number; height: number }): void => void (this.size = [b.width + FakeWindow.bigger, b.height + FakeWindow.bigger]);
  getBounds = (): { width: number; height: number } => ({ width: this.size[0], height: this.size[1] });
  destroy(): void {
    if (this.gone) return;
    this.gone = true;
    this.emit('closed');
  }
  /** the page is there to be seen */
  arrive(ready = true): void {
    this.webContents.emit('did-navigate');
    if (ready) this.webContents.emit('dom-ready');
    this.webContents.emit('did-stop-loading');
  }
  paint(dirty = { x: 0, y: 0, width: 800, height: 600 }, size = { width: 800, height: 600 }): void {
    const image = (w: number, h: number): unknown => ({
      getSize: () => ({ width: w, height: h }),
      crop: (r: { width: number; height: number }) => image(r.width, r.height),
      toBitmap: () => Buffer.alloc(w * h * 4),
    });
    this.webContents.emit('paint', {}, dirty, image(size.width, size.height));
  }
}

let windows: FakeWindow[];
let events: HtmlPreviewEvent[];
let opened: string[];
let copied: string[];
let files: Map<string, Looked>;
let memory: Array<{ pid: number; type?: string; memory: { workingSetSize: number; privateBytes?: number } }>;
let judge: (details: { url: string; method: string; resourceType: string; webContentsId?: number }) => boolean;
let previews: HtmlPreviews;
let inScope: boolean;

const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const state = (): HtmlPreviewState =>
  [...events].reverse().find((e) => e.kind === 'state')!.state;
const pictures = (): HtmlPicture[] => events.flatMap((e) => (e.kind === 'picture' ? [e.picture] : []));
const last = (): FakeWindow => windows[windows.length - 1];
/** the page asks for a file: judged, and noted as one it uses */
const uses = (win: FakeWindow, name: string, looked: Looked): void => {
  files.set(name, looked);
  const load = (previews as unknown as { byContents: Map<number, { asked: Map<string, unknown> }> }).byContents.get(win.webContents.id)!;
  load.asked.set(name, looked.stamp);
};

beforeEach(() => {
  vi.useFakeTimers();
  windows = [];
  events = [];
  opened = [];
  copied = [];
  files = new Map();
  memory = [];
  inScope = true;
  const session = (): unknown => ({
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    setDevicePermissionHandler: () => undefined,
    on: () => undefined,
    getUserAgent: () => 'Mozilla/5.0',
    setUserAgent: () => undefined,
    webRequest: {
      onBeforeRequest: (run: (d: unknown, done: (r: { cancel: boolean }) => void) => void) => {
        judge = (details) => {
          let cancelled = true;
          run(details, (r) => { cancelled = r.cancel; });
          return !cancelled;
        };
      },
    },
    protocol: { handle: () => undefined, isProtocolHandled: () => false, unhandle: () => undefined },
    enableNetworkEmulation: () => undefined,
    setProxy: async () => undefined,
  });
  previews = new HtmlPreviews({
    // the page's own session is made first and asked last, so `judge` is its
    fromPartition: () => session() as Electron.Session,
    createWindow: () => {
      const win = new FakeWindow();
      windows.push(win);
      return win as unknown as Electron.BrowserWindow;
    },
    openExternal: async (url) => void opened.push(url),
    writeClipboard: (text) => copied.push(text),
    processMemory: () => memory,
    scope: {
      resolve: (p) => (inScope ? { ok: true, path: String(p) } : { ok: false, reason: 'out-of-scope' }),
      sessionRoots: () => [ROOT],
    },
    emit: (_id, event) => events.push(event),
    log,
    look: async (file) => files.get(file) ?? { stamp: null, touched: 0 },
  });
});

const surface = { width: 800, height: 600, ratio: 1 };
async function shown(): Promise<FakeWindow> {
  previews.open('p', { path: PAGE, surface });
  await settle();
  last().arrive();
  await settle();
  return last();
}

describe('opening and closing', () => {
  it('draws the page in a window of its own and says when it is there', async () => {
    previews.open('p', { path: PAGE, surface });
    await settle();
    expect(state()).toMatchObject({ phase: 'loading', remote: false });
    expect(last().url).toMatch(/^sb-html:[/][/][0-9a-f]{32}[/]mock[/]index[.]html$/);
    last().arrive();
    await settle();
    expect(state().phase).toBe('shown');
    previews.close('p');
    expect(last().gone).toBe(true);
    expect(previews.stats()).toEqual({ previews: 0, windows: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says why a page it may not read is not shown, and opens no window', async () => {
    inScope = false;
    previews.open('p', { path: PAGE, surface });
    await settle();
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'out-of-scope' });
    expect(windows).toHaveLength(0);
  });

  it('closed before its window was made, makes none', async () => {
    previews.open('p', { path: PAGE, surface });
    previews.close('p');
    await settle();
    expect(windows).toHaveLength(0);
  });

  it('has a limit, and says so', async () => {
    for (let i = 0; i < MAX_PREVIEWS; i++) previews.open(`p${i}`, { path: PAGE, surface });
    await settle();
    previews.open('one more', { path: PAGE, surface });
    await settle();
    expect(windows).toHaveLength(MAX_PREVIEWS);
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'too-many' });
    // and Reload is no way round it, until there is room
    previews.reload('one more');
    await settle();
    expect(windows).toHaveLength(MAX_PREVIEWS);
    previews.close('p0');
    previews.reload('one more');
    await settle();
    expect(windows).toHaveLength(MAX_PREVIEWS + 1);
  });

  it('puts the reader back where they were, and tells where they are', async () => {
    previews.open('p', { path: PAGE, surface, scroll: { x: 0, y: 700 } });
    await settle();
    last().webContents.answer = { x: 0, y: 700 };
    last().arrive();
    await settle();
    expect(last().webContents.ran).toContain('scrollTo(0, 700)');
    last().webContents.answer = { x: 0, y: 950 };
    await settle(PULSE_MS + 200);
    expect(state().scroll).toEqual({ x: 0, y: 950 });
  });
});

describe('a page that does not load to the end', () => {
  const failure = (errno: number, code: string, url?: string): Error => Object.assign(new Error('x'), { errno, code, url });
  afterEach(() => {
    FakeWindow.failure = undefined;
    FakeContents.prototype.answers = async () => undefined;
  });

  it.each([
    ['went somewhere else, which was refused', failure(-3, 'ERR_ABORTED', 'https://example.com/there')],
    ['said stop()', failure(-3, '', 'sb-html://page/mock/index.html')],
    ['went somewhere that cannot be', failure(-302, 'ERR_UNKNOWN_URL_SCHEME', 'odd:there')],
  ])('is shown when its own script %s, whichever is heard from first', async (_what, err) => {
    FakeWindow.failure = err;
    expect((await shown()).gone).toBe(false);
    expect(state().phase).toBe('shown');
    // on a slow computer the load is called off before the file box is seen to
    let answer = (): void => undefined;
    const held = new Promise<void>((resolve) => (answer = resolve));
    FakeContents.prototype.answers = () => held;
    previews.open('q', { path: PAGE, surface });
    await settle(300);
    expect(state()).toMatchObject({ phase: 'loading', stop: undefined });
    // Chromium does not say `dom-ready` for these
    last().arrive(false);
    await settle(300);
    // not before a file box is out of the question
    expect(state().phase).toBe('loading');
    answer();
    await settle();
    expect(state().phase).toBe('shown');
    // and it stays, being one that answers
    await settle(START_MS * 2);
    expect(state().phase).toBe('shown');
    last().webContents.answer = undefined;
    await settle(START_MS * 2);
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'hung' });
  });

  it('says so when it is the page that failed, or the file box cannot be stopped, and Reload tries again', async () => {
    FakeWindow.failure = failure(-2, 'ERR_FAILED');
    previews.open('p', { path: PAGE, surface });
    await settle();
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'unavailable' });
    FakeWindow.failure = undefined;
    FakeContents.prototype.answers = async () => { throw new Error('no'); };
    previews.reload('p');
    await settle();
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'unavailable' });
    expect(last().gone).toBe(true);
    FakeContents.prototype.answers = async () => undefined;
    previews.reload('p');
    await settle();
    last().arrive();
    await settle();
    expect(state()).toMatchObject({ phase: 'shown', stop: undefined });
  });

  it('is not waited for for ever when there is nothing of it', async () => {
    FakeWindow.failure = failure(-3, 'ERR_ABORTED', 'https://example.com/there');
    previews.open('p', { path: PAGE, surface });
    await settle(START_AT_ALL_MS);
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'hung' });
  });
});

it('a load that is overtaken by another is not a crash', async () => {
  previews.open('p', { path: PAGE, surface });
  await settle();
  const first = last();
  previews.reload('p');
  await settle();
  expect(first.gone).toBe(true);
  expect(last()).not.toBe(first);
  expect(state().phase).toBe('loading');
});

describe('a file that changes', () => {
  it.each([['the page', PAGE], ['a stylesheet beside it', '/p/a.css']])('%s: loaded again once it has settled, with the old picture up until then', async (_what, file) => {
    const first = await shown();
    uses(first, PAGE, { stamp: 'page', touched: 1 });
    uses(first, file, { stamp: 'one', touched: 1 });
    await settle(LOOK_MS * 3);
    expect(windows).toHaveLength(1);
    files.set(file, { stamp: 'two', touched: 2 });
    await settle(LOOK_MS);
    files.set(file, { stamp: 'three', touched: 3 });
    await settle(LOOK_MS);
    expect(windows, 'still being written').toHaveLength(1);
    await settle(LOOK_MS);
    expect(windows).toHaveLength(2);
    expect(first.gone).toBe(false);
    expect(state().phase).toBe('shown');
    last().arrive();
    await settle();
    expect(first.gone).toBe(true);
  });

  it('a page that is gone keeps its last picture', async () => {
    const first = await shown();
    uses(first, PAGE, { stamp: 'one', touched: 1 });
    files.delete(PAGE);
    await settle(LOOK_MS * 6);
    expect(windows).toHaveLength(1);
    expect(first.gone).toBe(false);
  });
});

describe('the web', () => {
  const asks = (win: FakeWindow, url = 'https://cdn.example.com/x.js'): boolean =>
    judge({ url, method: 'GET', resourceType: 'script', webContentsId: win.webContents.id });

  it('is refused and named, until the reader allows it', async () => {
    const first = await shown();
    expect(asks(first)).toBe(false);
    await settle(100);
    expect(state().blockedHosts).toEqual(['cdn.example.com']);
    uses(first, PAGE, { stamp: 'one', touched: 1 });
    const answer = previews.setRemote('p', true);
    await settle();
    expect(await answer).toBe(true);
    last().arrive();
    await settle();
    expect(state()).toMatchObject({ remote: true, blockedHosts: [] });
    expect(asks(last())).toBe(true);
    // the page that was not allowed is not, whoever else is
    expect(asks(first)).toBe(false);
  });

  it('is not allowed to a page that is not the one on show any more', async () => {
    const first = await shown();
    uses(first, PAGE, { stamp: 'one', touched: 1 });
    files.set(PAGE, { stamp: 'two', touched: 2 });
    const answer = previews.setRemote('p', true);
    await settle();
    expect(await answer).toBe(false);
    last().arrive();
    await settle();
    expect(state().remote).toBe(false);
    expect(asks(last())).toBe(false);
  });

  it('ends at the first sign that a file it uses changed, and stays ended when it loads again', async () => {
    uses(await shown(), PAGE, { stamp: 'one', touched: 1 });
    void previews.setRemote('p', true);
    await settle();
    const allowed = last();
    allowed.arrive();
    await settle();
    uses(allowed, '/p/app.js', { stamp: 'one', touched: 1 });
    // out of sight as well
    previews.resize('p', surface, false);
    files.set('/p/app.js', { stamp: 'two', touched: Date.now() });
    await settle(LOOK_MS);
    expect(asks(allowed)).toBe(false);
    // and it is only loaded again once somebody is looking
    await settle(LOOK_MS * 4);
    expect(last()).toBe(allowed);
    previews.resize('p', surface, true);
    await settle(LOOK_MS * 2);
    expect(last()).not.toBe(allowed);
    last().arrive();
    await settle(100);
    expect(state()).toMatchObject({ remote: false, remoteEnded: true });
  });

  it('is blocked again at once, by the button and by a reload, not when the next page is up', async () => {
    for (const end of [() => void previews.setRemote('p', false), () => previews.reload('p')]) {
      uses(await shown(), PAGE, { stamp: 'one', touched: 1 });
      void previews.setRemote('p', true);
      await settle();
      const allowed = last();
      allowed.arrive();
      await settle();
      expect(asks(allowed)).toBe(true);
      end();
      expect(asks(allowed)).toBe(false);
    }
  });

  it('ends while the allowed page is still waiting for it, if a file changed', async () => {
    uses(await shown(), PAGE, { stamp: 'one', touched: 1 });
    void previews.setRemote('p', true);
    await settle();
    const waiting = last();
    uses(waiting, '/p/app.js', { stamp: 'one', touched: 1 });
    expect(asks(waiting)).toBe(true);
    files.set('/p/app.js', { stamp: 'two', touched: Date.now() });
    await settle(LOOK_MS);
    expect(asks(waiting)).toBe(false);
  });

  it('is asked for again after a reload or the panel closing', async () => {
    uses(await shown(), PAGE, { stamp: 'one', touched: 1 });
    void previews.setRemote('p', true);
    await settle();
    last().arrive();
    await settle();
    previews.reload('p');
    await settle();
    last().arrive();
    await settle();
    expect(state().remote).toBe(false);
  });
});

describe('links', () => {
  const press = (): void => previews.input('p', [{ type: 'up', x: 1, y: 1 }]);
  it('open in the browser, one for each press, and the page stays', async () => {
    const { webContents } = await shown();
    press();
    expect(webContents.navigate('https://example.com/a')).toBe(true);
    expect(webContents.navigate('https://example.com/b')).toBe(true);
    expect(opened).toEqual(['https://example.com/a']);
    press();
    expect(webContents.popup?.({ url: 'mailto:a@example.com' })).toEqual({ action: 'deny' });
    expect(opened).toHaveLength(2);
  });
  it('do not open by themselves, or long after a press', async () => {
    const { webContents } = await shown();
    webContents.navigate('https://example.com/a');
    press();
    await settle(PRESS_MS + 1);
    webContents.navigate('https://example.com/a');
    expect(opened).toEqual([]);
  });
  it.each(['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:', 'vscode://x', 'sb-html://tok/b.html', 'data:text/html,x'])(
    'never %s',
    async (url) => {
      const { webContents } = await shown();
      press();
      expect(webContents.navigate(url)).toBe(true);
      press();
      webContents.popup?.({ url });
      expect(opened).toEqual([]);
    }
  );
});

describe('a page that misbehaves', () => {
  it('that stops answering is closed, and not for one missed answer', async () => {
    const win = await shown();
    win.webContents.answer = undefined;
    await settle(PULSE_MS + 5100);
    expect(win.gone).toBe(false);
    await settle(PULSE_MS + 5100);
    expect(win.gone).toBe(true);
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'hung' });
    previews.reload('p');
    await settle();
    expect(state().phase).toBe('loading');
  });
  it('that never becomes a page is closed', async () => {
    previews.open('p', { path: PAGE, surface });
    // a slow computer: none of its scripts has run yet, so it is not stuck in one
    await settle(START_AT_ALL_MS - START_MS - 1000);
    expect(state().phase).toBe('loading');
    last().webContents.emit('did-navigate');
    await settle(START_MS - 1);
    expect(state().phase).toBe('loading');
    await settle(1);
    expect(last().gone).toBe(true);
    expect(state()).toMatchObject({ stop: 'hung' });
    // and there is an end to it for one that never gets that far
    previews.reload('p');
    await settle(START_AT_ALL_MS - 1);
    expect(state().phase).toBe('loading');
    await settle(1);
    expect(state()).toMatchObject({ stop: 'hung' });
    expect(vi.getTimerCount()).toBeLessThanOrEqual(2);
  });
  it('that takes too much memory is closed, its frames counted with it', async () => {
    const win = await shown();
    win.webContents.mainFrame.framesInSubtree.push({ osProcessId: 7 });
    memory = [
      { pid: 1000 + win.webContents.id, memory: { workingSetSize: MAX_PAGE_MEMORY_KB - 1 } },
      { pid: 7, memory: { workingSetSize: 2 } },
    ];
    await settle(PULSE_MS);
    expect(state()).toMatchObject({ stop: 'memory' });
  });
  it('that never stops asking is closed', async () => {
    const win = await shown();
    const id = win.webContents.id;
    for (let i = 0; i <= BUSY_LIMIT; i++) judge({ url: `https://a.example/${i}`, method: 'GET', resourceType: 'image', webContentsId: id });
    // now, and not when main next has a moment: it may never
    expect(win.webContents.crashed).toBe(true);
    await settle(1);
    expect(state()).toMatchObject({ stop: 'busy' });
  });
  it.each(['page-title-updated', 'page-favicon-updated', 'did-change-theme-color', 'console-message', 'content-bounds-updated', 'update-target-url'])('that floods main with %s is closed', async (name) => {
    const { webContents } = await shown();
    for (let i = 0; i <= BUSY_LIMIT; i++) webContents.emit(name, { preventDefault: () => undefined }, 'x');
    expect(webContents.crashed).toBe(true);
    expect(state()).toMatchObject({ stop: 'busy' });
  });
  it('that holds memory it has not used, or has the graphics process hold it, is closed', async () => {
    const win = await shown();
    const pid = 1000 + win.webContents.id;
    memory = [{ pid, memory: { workingSetSize: 5, privateBytes: MAX_PAGE_MEMORY_KB + 1 } }];
    await settle(PULSE_MS);
    expect(state()).toMatchObject({ stop: 'memory' });

    const graphics = (held: number): void => void (memory = [{ pid: 3, type: 'GPU', memory: { workingSetSize: held } }]);
    // what it held before these pages is not theirs
    graphics(MAX_PAGE_MEMORY_KB * 2);
    previews.reload('p');
    await settle();
    last().arrive();
    const older = last();
    previews.open('q', { path: PAGE, surface });
    await settle();
    last().arrive();
    await settle(PULSE_MS);
    expect([older.gone, last().gone]).toEqual([false, false]);
    // whose it is cannot be seen, so one at a time, the newest first
    graphics(MAX_PAGE_MEMORY_KB * 3 + 1);
    await settle(PULSE_MS);
    expect([older.gone, last().gone]).toEqual([false, true]);
    await settle(PULSE_MS * 2);
    expect(older.gone).toBe(false);
    graphics(MAX_PAGE_MEMORY_KB * 4 + 2);
    await settle(PULSE_MS);
    expect(older.gone).toBe(true);
  });
  it('that never finishes loading because it is in a loop is found out too', async () => {
    const win = await shown();
    win.webContents.loading = true;
    await settle(PULSE_MS * 3);
    expect(state().phase).toBe('shown');
    win.webContents.answer = undefined;
    await settle((PULSE_MS + 5100) * 2);
    expect(state()).toMatchObject({ stop: 'hung' });
  });
  it('whose frame is gone while it is being checked harms nobody', async () => {
    const win = await shown();
    Object.defineProperty(win.webContents, 'mainFrame', {
      get: () => {
        throw new Error('Render frame was disposed');
      },
    });
    await settle(PULSE_MS);
    expect(state().phase).toBe('shown');
  });
  it('is served nothing once closed, and its window goes a moment after a press', async () => {
    const win = await shown();
    previews.input('p', [{ type: 'down', x: 1, y: 1 }]);
    previews.close('p');
    // a window destroyed while a dropdown opens in it takes the app with it
    expect(win.gone).toBe(false);
    expect(previews.stats()).toEqual({ previews: 0, windows: 0 });
    expect(judge({ url: 'data:,x', method: 'GET', resourceType: 'image', webContentsId: win.webContents.id })).toBe(false);
    await settle(LINGER_MS);
    expect(win.gone).toBe(true);
  });
  it('that crashes says so', async () => {
    (await shown()).webContents.emit('render-process-gone');
    expect(state()).toMatchObject({ phase: 'stopped', stop: 'crashed' });
  });
  it('cannot hold up the app closing', async () => {
    const win = await shown();
    win.emit('close');
    expect(win.gone).toBe(true);
  });
});

describe('its picture', () => {
  it('waits for the last one to be drawn, and then sends all of it', async () => {
    const win = await shown();
    win.paint();
    expect(pictures()).toHaveLength(1);
    win.paint({ x: 5, y: 5, width: 10, height: 10 });
    expect(pictures()).toHaveLength(1);
    const before = win.webContents.invalidated;
    previews.drawn('p');
    await settle(20);
    expect(win.webContents.invalidated).toBe(before + 1);
  });
  it('is the part that changed, once all of it has been sent at this size', async () => {
    const win = await shown();
    const next = async (...args: Parameters<FakeWindow['paint']>): Promise<HtmlPicture | undefined> => {
      win.paint(...args);
      previews.drawn('p');
      await settle(300);
      return pictures().at(-1);
    };
    expect(await next({ x: 5, y: 5, width: 10, height: 10 })).toMatchObject({ x: 0, y: 0, w: 800, h: 600 });
    expect(await next({ x: 5, y: 6, width: 10, height: 11 })).toMatchObject({ x: 5, y: 6, w: 10, h: 11, width: 800, height: 600 });
    expect(await next({ x: 795, y: 0, width: 50, height: 10 })).toMatchObject({ w: 5 });
    expect(await next({ x: 5, y: 6, width: 10, height: 11 }, { width: 900, height: 600 })).toMatchObject({ x: 0, w: 900 });
    // a repaint of everything is given in the page's own pixels, on a denser screen
    expect(await next({ x: 0, y: 0, width: 800, height: 600 }, { width: 900, height: 600 })).toMatchObject({ x: 0, w: 900 });
  });
  it('of a new page comes, even when the old one went while a picture of it was waiting', async () => {
    const win = await shown();
    win.paint();
    previews.drawn('p');
    previews.reload('p');
    await settle();
    last().arrive();
    await settle(300);
    last().paint();
    expect(pictures()).toHaveLength(2);
  });
  it('is not sent for a panel nobody sees', async () => {
    const win = await shown();
    previews.resize('p', surface, false);
    expect(win.webContents.stopPainting).toHaveBeenCalled();
    win.paint();
    expect(pictures()).toHaveLength(0);
  });
  it('the page gets the size of the panel, on a computer that makes windows bigger than asked', async () => {
    FakeWindow.bigger = 1;
    try {
      const win = await shown();
      expect(win.size).toEqual([800, 600]);
      previews.resize('p', { width: 501, height: 400, ratio: 1 }, true);
      expect(win.size).toEqual([501, 400]);
      // the exact way takes the app down with a page that has just died
      expect(win.webContents.told).not.toContain('Emulation.setDeviceMetricsOverride');
    } finally {
      FakeWindow.bigger = 0;
    }
  });
  it('a new size resizes the window; a denser screen needs a new one', async () => {
    const win = await shown();
    previews.resize('p', { width: 500, height: 400, ratio: 1 }, true);
    expect(win.size).toEqual([500, 400]);
    previews.resize('p', { width: 500, height: 400, ratio: 2 }, true);
    await settle();
    expect(windows).toHaveLength(2);
  });
});

it('Ctrl+C is written by main, from the selection, and an empty one leaves the clipboard alone', async () => {
  const win = await shown();
  win.webContents.answer = 'chosen words';
  expect(await previews.copy('p')).toBe(true);
  win.webContents.answer = '';
  expect(await previews.copy('p')).toBe(false);
  expect(copied).toEqual(['chosen words']);
});

it('numbers from the bridge are made ones a window can have', () => {
  expect(surfaceFrom(undefined)).toEqual({ width: 800, height: 600, ratio: 1 });
  expect(surfaceFrom({ width: -5, height: Infinity, ratio: 99 })).toMatchObject({ width: 40, height: 600, ratio: 4 });
  const huge = surfaceFrom({ width: 8000, height: 8000, ratio: 4 });
  expect(huge.width * huge.height * huge.ratio ** 2).toBeLessThanOrEqual(16_000_001);
  expect(scrollFrom({ x: -1, y: '4' })).toEqual({ x: 0, y: 0 });
});

it('a page is not shown, so gets no click, until file boxes are known to be off', async () => {
  previews.open('p', { path: PAGE, surface });
  const answers: (() => void)[] = [];
  // Chromium answers this only once something is loading: waiting for it first hangs
  FakeContents.prototype.answers = () => new Promise<void>((r) => void answers.push(r));
  try {
    await settle();
    expect(last().url).toMatch(/^sb-html:/);
    last().arrive();
    await settle();
    expect(state().phase).toBe('loading');
    expect(last().webContents.told).toEqual(['Page.enable', 'Page.setInterceptFileChooserDialog']);
    answers.forEach((answer) => answer());
    await settle();
    expect(state().phase).toBe('shown');
  } finally {
    FakeContents.prototype.answers = async () => undefined;
  }
});
