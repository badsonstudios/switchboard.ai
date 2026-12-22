// The previews that are open, and each one's life (issue 2090, DESIGN §5.37).
//
// A preview is one panel's. Each LOAD of its page is a new hidden window with a
// new address: reloading in place would let the old version's scripts say no
// (`beforeunload`), or carry on. The last picture stays up until the new load has
// something to show.
//
// A PAGE CAN DO ANYTHING, SO NOTHING HERE WAITS FOR ONE. It has a process of its
// own; it is asked every two seconds if it is still there, and ended if it is not,
// if it takes too much memory, or if it keeps main busy. Closing never asks it.
import { randomBytes } from 'crypto';
import { errorText } from '../../shared/error-text';
import {
  HTML_PREVIEW_SCHEME,
  type HtmlPreviewEvent,
  type HtmlPreviewRequest,
  type HtmlPreviewState,
  type HtmlPreviewStop,
  type HtmlScroll,
  type HtmlSurface,
} from '../../shared/html-preview';
import { isAllowedLinkUrl } from '../../shared/link-schemes';
import type { ReadScope } from '../fs/read-scope';
import type { Logger } from '../log/logger';
import { AWAY, boxedWindow, makeBox, type BoxedPage } from './box';
import { exactSize } from './exact-size';
import { isPress, MAX_INPUTS, pageInputs } from './input';
import {
  lookAt,
  MAX_FILES_PER_PAGE,
  pageHome,
  pagePolicy,
  pageUrl,
  readPageFile,
  REPORT_PATH,
  spelledPath,
  type Looked,
  type PageFileAnswer,
  type PageHome,
  type Stamp,
} from './page-files';
import { webHost } from './requests';
import { turns } from './turns';

/** Open at once. Each is a process. */
export const MAX_PREVIEWS = 12;
/** How soon after a press a page may open a link, and it may open one for each. */
export const PRESS_MS = 1000;
/** From when its scripts can run: a page that is not there to be seen by then is stuck in one. */
export const START_MS = 10_000;
/** For all of it. Before its scripts run it cannot be stuck, only slow: a busy computer, or the web. */
export const START_AT_ALL_MS = 40_000;
/** Show what there is of a page that is still loading. */
const SHOW_ANYWAY_MS = 1500;
const ANSWER_MS = 5000;
/** Chromium's number for it. The name is missing from the error after a page's `stop()`. */
const ERR_ABORTED = -3;
export const PULSE_MS = 2000;
export const LOOK_MS = 500;
/** The most a page's processes may hold. */
export const MAX_PAGE_MEMORY_KB = 1.5 * 1024 * 1024;
/** Requests, refusals and windows a page may ask for in `BUSY_MS`. */
export const BUSY_LIMIT = 1500;
export const BUSY_MS = 5000;
/** Pictures cross the bridge no faster than this, so a page that never stops moving leaves main free. */
const PICTURE_BYTES_PER_MS = 300 * 1024;
const MAX_HOSTS = 20;
const MAX_PIXELS = 16_000_000;
/** Files read at the same time, for all pages. */
const READ_AT_ONCE = 4;
/** What one load may be given of its own files in a minute. */
export const MAX_READ_BYTES = 256 * 1024 * 1024;
/** How long a window stays after a press, when its page is done with: see `end`. */
export const LINGER_MS = 500;
/** A click is not to open a window of the page's. */
const NO_FEATURES = ['picture-in-picture', 'fullscreen', 'display-capture', 'camera', 'microphone', 'geolocation', 'clipboard-read', 'clipboard-write', 'screen-wake-lock', 'keyboard-map']
  .map((name) => `${name}=()`)
  .join(', ');
const MAX_COPY_CHARS = 1_000_000;
/** A script world no page can reach into. */
const WORLD = 2090;

export interface PreviewsDeps {
  fromPartition: (name: string) => Electron.Session;
  createWindow: (options: Electron.BrowserWindowConstructorOptions) => Electron.BrowserWindow;
  openExternal: (url: string) => Promise<void>;
  writeClipboard: (text: string) => void;
  /** in KB. `privateBytes` is Windows only, and is the one that sees memory taken and not used yet */
  processMemory: () => ReadonlyArray<{ pid: number; type?: string; memory: { workingSetSize: number; privateBytes?: number } }>;
  scope: Pick<ReadScope, 'resolve' | 'sessionRoots'>;
  emit: (id: string, event: HtmlPreviewEvent) => void;
  log: Logger;
  /** overridable for tests; production uses `lookAt` */
  look?: (file: string, root: string) => Promise<Looked>;
}

interface Load extends BoxedPage {
  remote: boolean;
  readonly win: Electron.BrowserWindow;
  readonly home: PageHome;
  /** when the user allowed it the web; a file touched since ends that */
  readonly allowedAt: number;
  /** every file it asked for, with what each looked like just before it was read */
  readonly asked: Map<string, Stamp>;
  readonly hosts: Set<string>;
  readonly timers: NodeJS.Timeout[];
  ready: boolean;
  /** its pictures are the ones on show */
  showing: boolean;
  waiting: boolean;
  /** how often in a row it did not answer: one can be a computer waking up */
  misses: number;
  /** what the files looked like last time, when that was not what was loaded */
  moving: { seen: string; times: number };
  spent: { since: number; count: number };
  over: boolean;
  /** when the reader last pressed something in it */
  touchedAt: number;
  read: { since: number; bytes: number };
  /** what the graphics process held when this began */
  sharedAt: number;
}

interface Preview {
  readonly id: string;
  readonly path: string;
  surface: HtmlSurface;
  visible: boolean;
  scroll: HtmlScroll;
  /** the one on show, and the one that is to take over from it */
  current?: Load;
  next?: Load;
  stop?: HtmlPreviewStop;
  remoteEnded: boolean;
  /** a picture is on its way to the panel */
  sending: boolean;
  missed: boolean;
  sent: { width: number; height: number };
  /** not before this */
  nextPictureAt: number;
  pressedAt: number;
  focused: boolean;
  stateDue?: NodeJS.Timeout;
  /** the panel's and not the page's: the next page's pictures wait for it as well */
  pictureDue?: NodeJS.Timeout;
}

/** Sizes from the bridge, made ones a window can have. */
export function surfaceFrom(raw: unknown): HtmlSurface {
  const { width, height, ratio } = (raw ?? {}) as Partial<Record<keyof HtmlSurface, unknown>>;
  const within = (v: unknown, least: number, most: number, otherwise: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(most, Math.max(least, v)) : otherwise;
  const w = Math.round(within(width, 40, 8000, 800));
  const h = Math.round(within(height, 40, 8000, 600));
  return { width: w, height: h, ratio: Math.min(within(ratio, 0.5, 4, 1), Math.sqrt(MAX_PIXELS / (w * h))) };
}

export function scrollFrom(raw: unknown): HtmlScroll {
  const { x, y } = (raw ?? {}) as Partial<Record<keyof HtmlScroll, unknown>>;
  const at = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  return { x: at(x), y: at(y) };
}

export class HtmlPreviews {
  private readonly open_ = new Map<string, Preview>();
  private readonly byContents = new Map<number, Load>();
  private readonly byToken = new Map<string, Load>();
  private box: Promise<Electron.Session> | undefined;
  private pulse: NodeJS.Timeout | undefined;
  private look: NodeJS.Timeout | undefined;
  /** laid out at another size than the panel's, a page would have its right edge cut off */
  private readonly size = exactSize(AWAY);

  private readonly lookAt: (file: string, root: string) => Promise<Looked>;
  private looking = false;
  private readonly inTurn = turns(READ_AT_ONCE);

  constructor(private readonly deps: PreviewsDeps) {
    this.lookAt = deps.look ?? lookAt;
  }

  open(id: string, request: Partial<HtmlPreviewRequest>): void {
    this.close(id);
    const p: Preview = {
      id,
      path: typeof request.path === 'string' ? request.path : '',
      surface: surfaceFrom(request.surface),
      visible: true,
      scroll: scrollFrom(request.scroll),
      remoteEnded: false,
      sending: false,
      missed: false,
      sent: { width: 0, height: 0 },
      nextPictureAt: 0,
      pressedAt: 0,
      focused: false,
    };
    this.open_.set(id, p);
    this.pulse ??= setInterval(() => this.checkAll(), PULSE_MS);
    this.look ??= setInterval(() => void this.lookAll(), LOOK_MS);
    void this.load(p, false);
  }

  close(id: string): void {
    const p = this.open_.get(id);
    if (!p) return;
    this.open_.delete(id);
    clearTimeout(p.stateDue);
    clearTimeout(p.pictureDue);
    this.end(p.next);
    this.end(p.current);
    p.next = p.current = undefined;
    if (this.open_.size > 0) return;
    clearInterval(this.pulse);
    clearInterval(this.look);
    this.pulse = this.look = undefined;
  }

  closeAll(): void {
    for (const id of [...this.open_.keys()]) this.close(id);
  }

  stats(): { previews: number; windows: number } {
    return { previews: this.open_.size, windows: this.byContents.size };
  }

  resize(id: string, raw: unknown, visible: boolean): void {
    const p = this.open_.get(id);
    if (!p) return;
    const surface = surfaceFrom(raw);
    const denser = surface.ratio !== p.surface.ratio;
    const sized = surface.width !== p.surface.width || surface.height !== p.surface.height;
    p.surface = surface;
    if (visible !== p.visible) {
      p.visible = visible;
      const contents = p.current?.win.webContents;
      if (visible) {
        contents?.startPainting();
        contents?.invalidate();
      } else contents?.stopPainting();
    }
    // a window has one density for life
    const newest = p.next ?? p.current;
    if (denser) void this.load(p, newest?.remote === true, newest?.allowedAt);
    else if (sized) for (const load of [p.current, p.next]) {
      if (!load) continue;
      this.size(load.win, surface.width, surface.height);
    }
  }

  /** The panel has drawn the last picture, and can take another. */
  drawn(id: string): void {
    const p = this.open_.get(id);
    if (!p?.sending) return;
    const early = p.nextPictureAt - Date.now();
    clearTimeout(p.pictureDue);
    if (early > 0) p.pictureDue = setTimeout(() => this.drawnNow(p), early);
    else this.drawnNow(p);
  }

  private drawnNow(p: Preview): void {
    p.sending = false;
    if (!p.missed) return;
    p.missed = false;
    if (p.visible) p.current?.win.webContents.invalidate();
  }

  input(id: string, raw: unknown): void {
    const p = this.open_.get(id);
    const load = p?.current;
    if (!p || !load || !Array.isArray(raw)) return;
    const contents = load.win.webContents;
    for (const one of raw.slice(0, MAX_INPUTS)) {
      const type = (one as { type?: unknown } | null)?.type;
      if (type === 'focus') void this.setFocus(p, load, (one as { on?: unknown }).on === true);
      else if (type === 'select-all') contents.selectAll();
      else {
        if (isPress(one)) p.pressedAt = Date.now();
        if (type !== 'move' && type !== 'leave' && type !== 'wheel') load.touchedAt = Date.now();
        for (const event of pageInputs(one)) contents.sendInputEvent(event);
      }
    }
  }

  /** Ctrl+C in the panel: the selection is asked for from outside the page and written by us. */
  async copy(id: string): Promise<boolean> {
    const load = this.open_.get(id)?.current;
    if (!load) return false;
    const text = await this.ask(
      load,
      `(() => { const a = document.activeElement; const n = a && 'selectionStart' in a ? a.value.slice(a.selectionStart, a.selectionEnd) : '';
        return (n || String(getSelection())).slice(0, ${MAX_COPY_CHARS}); })()`
    );
    if (typeof text !== 'string' || text === '') return false;
    this.deps.writeClipboard(text.slice(0, MAX_COPY_CHARS));
    return true;
  }

  reload(id: string): void {
    const p = this.open_.get(id);
    if (!p) return;
    this.blockNow(p);
    void this.load(p, false);
  }

  /** At once, and not when the page that may not is there: this one can take its time. */
  private blockNow(p: Preview): void {
    for (const load of [p.current, p.next]) if (load) load.remote = false;
  }

  /**
   * Let this page load things from the web, or stop it. False when one of its files
   * is not the one on show any more: the user was looking at something else.
   */
  async setRemote(id: string, on: boolean): Promise<boolean> {
    const p = this.open_.get(id);
    const load = p?.current;
    if (!p || !load) return false;
    if (!on) this.blockNow(p);
    const at = Date.now();
    const same = !on || (await this.unchanged(load));
    if (p.current !== load) return false;
    await this.load(p, on && same, at);
    return same;
  }

  // --- one load ---------------------------------------------------------------

  private async load(p: Preview, remote: boolean, allowedAt = Date.now()): Promise<void> {
    const from = p.current;
    const wasAllowedAt = from?.remote ? from.allowedAt : allowedAt;
    const unfinished = p.next;
    // first: an ended window that is still the next one would read as a crash
    p.next = undefined;
    this.end(unfinished);
    const running = [...this.open_.values()].filter((one) => one !== p && !one.stop).length;
    if (running >= MAX_PREVIEWS) return this.stop(p, 'too-many');
    const decision = this.deps.scope.resolve(p.path);
    if (!decision.ok) return this.stop(p, decision.reason);
    let ses: Electron.Session;
    try {
      this.box ??= makeBox({
        fromPartition: this.deps.fromPartition,
        byContents: (n) => this.byContents.get(n),
        byToken: (token) => this.byToken.get(token),
        log: this.deps.log,
      });
      ses = await this.box;
    } catch (err) {
      // a box that is not one is not kept, and nothing is loaded in it
      this.box = undefined;
      this.deps.log.warn('html preview: the box could not be made', { error: errorText(err) });
      return this.stop(p, 'unavailable');
    }
    if (from) await this.rememberScroll(p, from);
    // closed, or loaded again, while this one waited
    if (this.open_.get(p.id) !== p || p.current !== from || p.next) return;

    const token = randomBytes(16).toString('hex');
    const win = this.deps.createWindow(boxedWindow(ses, p.surface));
    const load: Load = {
      token,
      win,
      home: pageHome(decision.path, this.deps.scope.sessionRoots()),
      remote,
      allowedAt: wasAllowedAt,
      asked: new Map(),
      hosts: new Set(),
      timers: [],
      ready: false,
      showing: false,
      waiting: false,
      misses: 0,
      moving: { seen: '', times: 0 },
      spent: { since: 0, count: 0 },
      over: false,
      touchedAt: 0,
      read: { since: 0, bytes: 0 },
      sharedAt: this.memory().shared,
      serve: (request) => this.serve(p, load, request),
      refused: (address) => this.refused(p, load, address),
      spend: () => this.spend(p, load),
    };
    p.next = load;
    p.stop = undefined;
    if (remote) p.remoteEnded = false;
    this.tell(p);
    const contents = win.webContents;
    const contentsId = contents.id;
    this.byContents.set(contentsId, load);
    this.byToken.set(token, load);
    win.once('closed', () => {
      this.byContents.delete(contentsId);
      this.byToken.delete(token);
      if (this.isLive(p, load)) this.stop(p, load.over ? 'busy' : 'crashed');
    });
    // an app that is quitting closes every window: a page has no say in that
    win.on('close', () => win.destroy());
    this.guard(p, load);
    this.size(win, p.surface.width, p.surface.height);

    // A file box would put a window in front of the app. Chromium does not answer
    // this until something loads, so it is asked first and waited for before the
    // page is shown: a page not shown gets no clicks, and a file box needs one.
    let guarded = false;
    const noFileBox = (async () => {
      contents.debugger.attach('1.3');
      // the second one does nothing, and says nothing of it, without the first
      await Promise.all([
        contents.debugger.sendCommand('Page.enable'),
        contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }),
      ]);
      guarded = true;
    })();
    const show = (): void => void noFileBox.then(() => this.show(p, load), () => undefined);
    const after = (ms: number, run: () => void): void => void load.timers.push(setTimeout(run, ms));
    contents.once('dom-ready', () => {
      load.ready = true;
      after(SHOW_ANYWAY_MS, show);
    });
    const giveUp = (): void => {
      if (!(load.ready && guarded) && this.isLive(p, load)) this.stop(p, 'hung');
    };
    // Whatever ended the loading, what there is of the page by then is all of it. When
    // its script goes somewhere meanwhile there is no `dom-ready`, and after a `stop()`
    // no `did-finish-load` either.
    let begun = false;
    contents.once('did-navigate', () => {
      begun = true;
      if (!remote) after(START_MS, giveUp);
    });
    contents.on('did-stop-loading', () => {
      if (!begun || load.showing) return;
      load.ready = true;
      show();
    });
    after(START_AT_ALL_MS, giveUp);
    const failed = (err: unknown): void => {
      if (!this.isLive(p, load)) return;
      this.deps.log.info('html preview: a page did not load', { path: p.path, error: errorText(err) });
      // the page's own file could not be served, and `serve` has said why
      this.stop(p, p.stop ?? (load.over ? 'busy' : 'unavailable'));
    };
    // each by itself: either can be the first to be heard from
    void noFileBox.catch(failed);
    await win.loadURL(pageUrl(load.home, token)).catch((err: unknown) => {
      if (!wasCalledOff(err, token)) failed(err);
    });
  }

  /** Everything the page may not do that is not a request. */
  private guard(p: Preview, load: Load): void {
    const { webContents: contents } = load.win;
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    contents.setAudioMuted(true);
    contents.setFrameRate(30);
    contents.setWindowOpenHandler(({ url }) => {
      if (load.spend()) this.follow(p, load, url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event) => {
      event.preventDefault();
      if (load.spend()) this.follow(p, load, event.url);
    });
    // (the page's own is the one above, and is not told if this one says no first)
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame) return;
      event.preventDefault();
      load.spend();
    });
    contents.on('will-prevent-unload', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('login', (event) => event.preventDefault());
    contents.on('render-process-gone', () => {
      if (this.isLive(p, load)) this.stop(p, load.over ? 'busy' : 'crashed');
    });
    // `moveTo` and `resizeTo` move the hidden window
    contents.on('content-bounds-updated', (event) => {
      event.preventDefault();
      load.spend();
    });
    // Each of these costs main something, wanted or not, and a page can make them in
    // a loop: 100,000 titles held the whole app up for 6 seconds.
    contents.on('page-title-updated', () => void load.spend());
    contents.on('page-favicon-updated', () => void load.spend());
    contents.on('did-change-theme-color', () => void load.spend());
    contents.on('console-message', () => void load.spend());
    contents.debugger.on('message', () => void load.spend());
    contents.on('unresponsive', () => {
      if (this.isLive(p, load)) this.stop(p, 'hung');
    });
    contents.on('cursor-changed', (_event, type) => {
      if (load.spend() && p.current === load) this.deps.emit(p.id, { kind: 'cursor', cursor: cssCursor(type) });
    });
    contents.on('update-target-url', (_event, url) => {
      if (load.spend() && p.current === load) this.deps.emit(p.id, { kind: 'link', url: isAllowedLinkUrl(url) ? url.slice(0, 300) : '' });
    });
    contents.on('paint', (_event, dirty, image) => this.paint(p, load, dirty, image));
  }

  /** A link: to the browser, if the reader pressed something just now, once for each press. */
  private follow(p: Preview, load: Load, url: string): void {
    if (p.current !== load || Date.now() - p.pressedAt > PRESS_MS) return;
    if (!isAllowedLinkUrl(url) || url.length > 8192) return;
    p.pressedAt = 0;
    this.deps.openExternal(url).catch((err: unknown) =>
      this.deps.log.warn('html preview: a link could not be opened', { error: errorText(err) })
    );
  }

  private async serve(p: Preview, load: Load, request: Request): Promise<Response> {
    const { url } = request;
    const none = (status: number): Response => new Response(null, { status });
    if (new URL(url).pathname === REPORT_PATH) {
      this.refused(p, load, reportedAddress(await request.text()));
      return none(204);
    }
    const spelled = spelledPath(url, load.home);
    if (!spelled) return none(404);
    const looked = await this.lookAt(spelled, load.home.root);
    if (!load.asked.has(spelled)) {
      if (load.asked.size >= MAX_FILES_PER_PAGE) return none(404);
      load.asked.set(spelled, looked.stamp);
    }
    // the allow was for the files as they were then
    if (load.remote && looked.touched > load.allowedAt) this.endRemote(p, load);
    // not there, or a link: nothing below may follow it to find out
    const answer: PageFileAnswer =
      looked.stamp === null
        ? { ok: false, reason: 'not-found' }
        : await this.inTurn(async () =>
            // a page can be done with by the time its turn comes, and leave hundreds waiting
            this.isLive(p, load) ? await readPageFile(spelled, load.home, this.deps.scope) : { ok: false, reason: 'not-found' }
          );
    if (!this.isLive(p, load)) return none(404);
    if (answer.ok && !this.mayRead(p, load, answer.body.length)) return none(404);
    if (!answer.ok) {
      this.deps.log.info(`html preview: a file was refused: ${answer.reason}`, { path: spelled.slice(0, 200) });
      if (spelled === load.home.page && this.isLive(p, load)) {
        this.stop(p, answer.reason === 'not-a-page-file' ? 'not-a-file' : answer.reason);
      }
      return none(answer.reason === 'out-of-scope' ? 403 : 404);
    }
    return new Response(answer.body as unknown as BodyInit, {
      headers: {
        'content-type': answer.type,
        'content-security-policy': pagePolicy(load.token, load.remote),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'permissions-policy': NO_FEATURES,
      },
    });
  }

  private refused(p: Preview, load: Load, address: unknown): void {
    const host = webHost(address);
    if (!host || load.hosts.has(host) || load.hosts.size >= MAX_HOSTS) return;
    load.hosts.add(host);
    this.tellSoon(p);
  }

  private spend(p: Preview, load: Load): boolean {
    if (load.over) return false;
    const now = Date.now();
    if (now - load.spent.since > BUSY_MS) load.spent = { since: now, count: 0 };
    load.spent.count += 1;
    if (load.spent.count <= BUSY_LIMIT) return true;
    load.over = true;
    // Its process first, here and now: what is already on its way from a page in a
    // loop can keep main from ever getting to a timer.
    load.win.webContents.forcefullyCrashRenderer();
    // not from inside the request it is answering
    setImmediate(() => {
      if (this.isLive(p, load)) this.stop(p, 'busy');
    });
    return false;
  }

  /** Asking for one big file over and over fills main with copies of it. */
  private mayRead(p: Preview, load: Load, bytes: number): boolean {
    const now = Date.now();
    if (now - load.read.since > 60_000) load.read = { since: now, bytes: 0 };
    load.read.bytes += bytes;
    if (load.read.bytes <= MAX_READ_BYTES) return true;
    if (this.isLive(p, load)) this.stop(p, 'busy');
    return false;
  }

  /** The new load takes the panel over from the old one. */
  private show(p: Preview, load: Load): void {
    if (p.next !== load) return;
    void (async () => {
      const { x, y } = p.scroll;
      if (x || y) await this.ask(load, `scrollTo(${x}, ${y})`);
      if (p.next !== load) return;
      const old = p.current;
      p.next = undefined;
      p.current = load;
      load.showing = true;
      p.missed = false;
      p.sent = { width: 0, height: 0 };
      // a press on the old page is not one on this
      p.pressedAt = 0;
      this.end(old);
      if (p.focused) void this.setFocus(p, load, true);
      if (p.visible) load.win.webContents.invalidate();
      else load.win.webContents.stopPainting();
      this.tell(p);
    })();
  }

  private paint(p: Preview, load: Load, dirty: Electron.Rectangle, image: Electron.NativeImage): void {
    if (p.current !== load || !load.showing) return;
    if (p.sending || !p.visible) {
      p.missed = true;
      return;
    }
    const { width, height } = image.getSize();
    if (width === 0 || height === 0) return;
    const { width: w, height: h } = p.surface;
    // Chromium gives the part that changed in device pixels, but a repaint of
    // everything in the page's own
    const all =
      width !== p.sent.width || height !== p.sent.height || (dirty.x === 0 && dirty.y === 0 && dirty.width >= w - 4 && dirty.height >= h - 4);
    const x = all ? 0 : Math.max(0, dirty.x);
    const y = all ? 0 : Math.max(0, dirty.y);
    const part = { x, y, w: all ? width : Math.min(width - x, dirty.width), h: all ? height : Math.min(height - y, dirty.height) };
    if (part.w <= 0 || part.h <= 0) return;
    const pixels = (all ? image : image.crop({ x, y, width: part.w, height: part.h })).toBitmap();
    p.sending = true;
    p.sent = { width, height };
    p.nextPictureAt = Date.now() + Math.min(250, pixels.length / PICTURE_BYTES_PER_MS);
    this.deps.emit(p.id, { kind: 'picture', picture: { width, height, ...part, pixels } });
  }

  private async setFocus(p: Preview, load: Load, on: boolean): Promise<void> {
    p.focused = on;
    try {
      // the page is told it has the focus; the window, and the user's screen, never do
      await load.win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: on });
    } catch {
      // gone, and it matters to nothing but a blinking caret
    }
  }

  // --- watching over them -------------------------------------------------------

  /** Run something in a page, in a world of ours. Undefined when it does not answer. */
  private async ask(load: Load, code: string, ms = 300): Promise<unknown> {
    if (load.win.isDestroyed()) return undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        load.win.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(undefined), ms);
        }),
      ]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  private async rememberScroll(p: Preview, load: Load, ms = 300): Promise<boolean> {
    const at = await this.ask(load, '({ x: scrollX, y: scrollY })', ms);
    if (typeof at !== 'object' || at === null) return false;
    const now = scrollFrom(at);
    const moved = now.x !== p.scroll.x || now.y !== p.scroll.y;
    p.scroll = now;
    if (moved) this.tellSoon(p);
    return true;
  }

  /** What each process holds, in KB, and what the graphics process does, which is shared. */
  private memory(): { of: ReadonlyMap<number, number>; shared: number } {
    const of = new Map<number, number>();
    let shared = 0;
    try {
      for (const one of this.deps.processMemory()) {
        const held = Math.max(one.memory.workingSetSize, one.memory.privateBytes ?? 0);
        of.set(one.pid, held);
        if (one.type === 'GPU') shared = held;
      }
    } catch (err) {
      this.deps.log.warn('html preview: memory could not be read', { error: errorText(err) });
    }
    return { of, shared };
  }

  private checkAll(): void {
    const memory = this.memory();
    let greedy: { p: Preview; load: Load } | undefined;
    for (const p of this.open_.values()) {
      for (const load of [p.current, p.next]) {
        if (!load) continue;
        // Canvases are held by the graphics process, for every window together, so
        // whose they are is a guess: the newest page's.
        if (memory.shared - load.sharedAt > MAX_PAGE_MEMORY_KB && load.win.id > (greedy?.load.win.id ?? 0)) greedy = { p, load };
        try {
          if (!load.win.isDestroyed() && !this.check(p, load, memory.of)) break;
        } catch (err) {
          // a frame that went between being listed and being asked: it is gone, and says so itself
          this.deps.log.debug('html preview: a page could not be checked', { error: errorText(err) });
        }
      }
    }
    if (!greedy || !this.isLive(greedy.p, greedy.load)) return;
    this.stop(greedy.p, 'memory');
    // a wrong guess shows by it growing on, and then it is the next one's turn
    for (const p of this.open_.values()) for (const load of [p.current, p.next]) if (load) load.sharedAt = memory.shared;
  }

  /** False when that was the end of it. */
  private check(p: Preview, load: Load, memory: ReadonlyMap<number, number>): boolean {
    const contents = load.win.webContents;
    const pids = new Set(contents.mainFrame.framesInSubtree.map((f) => f.osProcessId));
    if ([...pids].reduce((sum, pid) => sum + (memory.get(pid) ?? 0), 0) > MAX_PAGE_MEMORY_KB) {
      this.stop(p, 'memory');
      return false;
    }
    if (load.waiting || !load.ready) return true;
    load.waiting = true;
    // the way the scroll is asked only answers once the page has loaded, which one
    // stuck in a loop never does
    const answer = contents.isLoadingMainFrame() ? this.isThere(load) : this.rememberScroll(p, load, ANSWER_MS);
    void answer.then((answered) => {
      load.waiting = false;
      load.misses = answered ? 0 : load.misses + 1;
      if (load.misses >= 2 && this.isLive(p, load)) this.stop(p, 'hung');
    });
    return true;
  }

  private async isThere(load: Load): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        load.win.webContents.mainFrame.executeJavaScript('0').then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), ANSWER_MS);
        }),
      ]);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async unchanged(load: Load): Promise<boolean> {
    for (const [file, was] of [...load.asked]) if ((await this.lookAt(file, load.home.root)).stamp !== was) return false;
    return true;
  }

  /** Has any file a page uses changed? The page and what is beside it: the panel's own watcher knows only the page. */
  private async lookAll(): Promise<void> {
    // a slow disk
    if (this.looking) return;
    this.looking = true;
    try {
      for (const p of [...this.open_.values()]) await this.lookFor(p);
    } finally {
      this.looking = false;
    }
  }

  private async lookFor(p: Preview): Promise<void> {
    const { next } = p;
    // one waiting for the web can take a while, and what it was allowed with can change
    if (next?.remote && !(await this.unchanged(next)) && next.remote) this.endRemote(p, next);
    const load = p.next ? undefined : p.current;
    if (!load || (!p.visible && !load.remote)) return;
    const now: string[] = [];
    let changed = false;
    let page: Looked | undefined;
    for (const [file, was] of [...load.asked]) {
      const looked = await this.lookAt(file, load.home.root);
      now.push(String(looked.stamp));
      changed ||= looked.stamp !== was;
      if (file === load.home.page) page = looked;
    }
    if (p.current !== load || p.next) return;
    if (!changed) {
      load.moving = { seen: '', times: 0 };
      return;
    }
    if (load.remote) this.endRemote(p, load);
    const seen = now.join('|');
    load.moving = { seen, times: load.moving.seen === seen ? load.moving.times + 1 : 0 };
    // Still being written; or gone, and the panel says that over the last picture.
    // An empty page is most often one about to be written, so it is given longer.
    if (page?.stamp === null) return;
    if (load.moving.times >= (page?.stamp?.startsWith('0:') ? 3 : 1)) void this.load(p, false);
  }

  private endRemote(p: Preview, load: Load): void {
    load.remote = false;
    p.remoteEnded = true;
    this.deps.log.info('html preview: a file changed, so remote content is blocked again', { path: p.path });
    this.tellSoon(p);
  }

  // --- saying so ------------------------------------------------------------------

  private isLive(p: Preview, load: Load): boolean {
    return this.open_.get(p.id) === p && (p.current === load || p.next === load);
  }

  /**
   * Done with, from this moment: it is asked nothing and served nothing.
   *
   * Its window can stay a little. ELECTRON CRASHES, the app and all, when a window is
   * destroyed while Chromium is opening a dropdown in it (`spike/probes/2090/
   * dropdown-probe.cjs`), and a press is what opens one.
   */
  private end(load: Load | undefined): void {
    if (!load) return;
    for (const timer of load.timers) clearTimeout(timer);
    if (load.win.isDestroyed()) return;
    this.byContents.delete(load.win.webContents.id);
    this.byToken.delete(load.token);
    const wait = load.touchedAt + LINGER_MS - Date.now();
    if (wait <= 0) {
      load.win.destroy();
      return;
    }
    load.win.webContents.stopPainting();
    setTimeout(() => {
      if (!load.win.isDestroyed()) load.win.destroy();
    }, wait);
  }

  private stop(p: Preview, why: HtmlPreviewStop): void {
    const { current, next } = p;
    p.current = p.next = undefined;
    p.stop = why;
    this.end(next);
    this.end(current);
    this.deps.log.info(`html preview stopped: ${why}`, { path: p.path });
    this.tell(p);
  }

  private tellSoon(p: Preview): void {
    p.stateDue ??= setTimeout(() => {
      p.stateDue = undefined;
      this.tell(p);
    }, 100);
  }

  private tell(p: Preview): void {
    if (this.open_.get(p.id) !== p) return;
    const load = p.current ?? p.next;
    const state: HtmlPreviewState = {
      phase: p.stop ? 'stopped' : p.current ? 'shown' : 'loading',
      stop: p.stop,
      remote: load?.remote === true,
      remoteEnded: p.remoteEnded,
      blockedHosts: [...(load?.hosts ?? [])],
      scroll: p.scroll,
    };
    this.deps.emit(p.id, { kind: 'state', state });
  }
}

/**
 * Did the page call its own loading off? One whose script goes somewhere else while it
 * loads (which is refused) or says `stop()` reads as a load that failed, and is not:
 * what there is of it stays, and is shown. One with nothing to show is found by its timer.
 */
function wasCalledOff(err: unknown, token: string): boolean {
  const { errno, url } = (err ?? {}) as { errno?: unknown; url?: unknown };
  return errno === ERR_ABORTED || (typeof url === 'string' && !url.startsWith(`${HTML_PREVIEW_SCHEME}://${token}/`));
}

/** What the policy refused, from the body of Chromium's report. */
function reportedAddress(body: string): unknown {
  try {
    return (JSON.parse(body) as { 'csp-report'?: { 'blocked-uri'?: unknown } })['csp-report']?.['blocked-uri'];
  } catch {
    return undefined;
  }
}

/** Electron's name for a cursor, as CSS. */
function cssCursor(type: string): string {
  const same = ['text', 'crosshair', 'help', 'move', 'wait', 'progress', 'not-allowed', 'grab', 'grabbing', 'zoom-in', 'zoom-out', 'col-resize', 'row-resize', 'ns-resize', 'ew-resize'];
  if (type === 'hand') return 'pointer';
  if (type === 'i-beam') return 'text';
  return same.includes(type) ? type : 'default';
}
