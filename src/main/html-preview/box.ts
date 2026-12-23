// The box a previewed page runs in (issue 2090, DESIGN §5.37): one session for
// every page, and the options of the hidden window each load gets.
//
// THE SESSION HAS NO NETWORK, whatever the page or its policy says:
//
//   - every request is judged here (`judgeRequest`), and only the page's own files
//     are served, by `sb-html:`, a scheme nothing else answers;
//   - it is offline, behind a proxy that is not there, `localhost` included. That
//     is for what is not a request and nobody can cancel: a preconnect, and WebRTC,
//     which may not use UDP around the proxy either;
//   - names are not looked up. None of the above stops `<link rel=dns-prefetch>`,
//     and a name is enough to carry a secret out. Measured (`spike/probes/2090`):
//     neither the offline session, nor `x-dns-prefetch-control`, nor Chromium's
//     `--dns-prefetch-disable` stops it; Blink's own setting does. The whole app has
//     it (`no-name-lookups.ts`), and the window is given it as well.
//
//   - WebRTC looks names up too, on a road of its own that ends in none of those,
//     so a page has no WebRTC at all (`page-guard.ts`).
//
// A page the user has allowed onto the web does not change any of that. Main
// fetches for it (`web.ts`) and hands it the bytes.
import path from 'path';
import { errorText } from '../../shared/error-text';
import { HTML_PREVIEW_SCHEME, type HtmlSurface } from '../../shared/html-preview';
import type { Logger } from '../log/logger';
import { NO_NAME_LOOKUPS } from '../no-name-lookups';
import { judgeRequest, type PageRequestVerdict } from './requests';
import { turns } from './turns';
import { fetchFromWeb } from './web';

/** In memory: the name does not start with `persist:`. */
export const PAGE_PARTITION = 'sb-html-page';

/** Port 1 of this machine: nothing listens there. `<-loopback>` sends `localhost` to it too. */
const NO_PROXY = { proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' };

/** Things asked of the web at the same time, for all pages. */
const WEB_AT_ONCE = 8;

/** What the box asks about one load of one page. */
export interface BoxedPage {
  readonly token: string;
  readonly remote: boolean;
  /** one of its files, or Chromium's word on what the policy refused */
  serve(request: Request): Promise<Response>;
  /** the policy or the session said no to this address */
  refused(address: string): void;
  /** it did something that costs main work; false when it has done too much of it */
  spend(): boolean;
}

export interface BoxDeps {
  fromPartition: (name: string) => Electron.Session;
  /** the page a window is showing, by its contents' id */
  byContents: (id: number) => BoxedPage | undefined;
  byToken: (token: string) => BoxedPage | undefined;
  log: Logger;
}

const nothing = (status: number): Response => new Response(null, { status });

function noPowers(ses: Electron.Session): void {
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (event) => event.preventDefault());
}

/** A browser's name, without this app's or Electron's in it. */
export function plainUserAgent(ua: string): string {
  const known = ['Mozilla', 'AppleWebKit', 'Chrome', 'Safari'];
  return ua
    .split(' ')
    .filter((part) => !part.includes('/') || known.some((name) => part.startsWith(`${name}/`)))
    .join(' ');
}

export async function makeBox(deps: BoxDeps): Promise<Electron.Session> {
  const ses = deps.fromPartition(PAGE_PARTITION);
  noPowers(ses);
  const userAgent = plainUserAgent(ses.getUserAgent());

  /**
   * Addresses judged fit to fetch and not fetched yet. The handler below is not
   * told who is asking, so it does nothing it was not told to expect.
   */
  const expected = new Map<string, number>();

  ses.webRequest.onBeforeRequest((details, callback) => {
    let verdict: PageRequestVerdict = 'refuse';
    try {
      const page = details.webContentsId === undefined ? undefined : deps.byContents(details.webContentsId);
      verdict = page?.spend() ? judgeRequest(details, page) : 'refuse';
      if (verdict === 'refuse') page?.refused(details.url);
      // what was never collected is not kept for ever
      if (expected.size > 2000) expected.clear();
      if (verdict === 'fetch') expected.set(details.url, (expected.get(details.url) ?? 0) + 1);
    } catch (err) {
      deps.log.warn('html preview: a request could not be judged', { error: errorText(err) });
      verdict = 'refuse';
    }
    callback({ cancel: verdict === 'refuse' });
  });

  // from a try at this that failed further down
  for (const scheme of [HTML_PREVIEW_SCHEME, 'https', 'http']) {
    if (ses.protocol.isProtocolHandled(scheme)) ses.protocol.unhandle(scheme);
  }
  ses.protocol.handle(HTML_PREVIEW_SCHEME, async (request) => {
    try {
      const page = deps.byToken(new URL(request.url).host);
      return page ? await page.serve(request) : nothing(404);
    } catch (err) {
      deps.log.warn('html preview: a file could not be served', { error: errorText(err) });
      return nothing(500);
    }
  });

  const inTurn = turns(WEB_AT_ONCE);
  const fetchForPage = async (request: Request): Promise<Response> => {
    const left = expected.get(request.url) ?? 0;
    if (left === 0 || request.method !== 'GET') return nothing(403);
    if (left === 1) expected.delete(request.url);
    else expected.set(request.url, left - 1);
    try {
      return await inTurn(() => fetchFromWeb(request.url, { userAgent }));
    } catch (err) {
      deps.log.info('html preview: something from the web did not load', { error: errorText(err) });
      return nothing(502);
    }
  };
  ses.protocol.handle('https', fetchForPage);
  ses.protocol.handle('http', fetchForPage);

  // BEFORE any page is loaded in it, which is why this is awaited
  ses.enableNetworkEmulation({ offline: true });
  await ses.setProxy(NO_PROXY);
  return ses;
}

/** Where the hidden windows are: nowhere near anything that looks for a window by where it is. */
export const AWAY = { x: -32000, y: -32000 };

/** The hidden window for one load of a page. */
export function boxedWindow(ses: Electron.Session, surface: HtmlSurface): Electron.BrowserWindowConstructorOptions {
  return {
    show: false,
    ...AWAY,
    width: surface.width,
    height: surface.height,
    useContentSize: true,
    frame: false,
    // without this Windows adds a pixel or two to the size asked for
    thickFrame: false,
    skipTaskbar: true,
    focusable: false,
    // a page with no background of its own is on white, as in a browser
    backgroundColor: '#ffffff',
    webPreferences: {
      session: ses,
      offscreen: { deviceScaleFactor: surface.ratio },
      // the page's guard, NOT the app's preload; in its frames as well
      preload: path.join(__dirname, '../preload/page-guard.js'),
      nodeIntegrationInSubFrames: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      plugins: false,
      webgl: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
      spellcheck: false,
      autoplayPolicy: 'document-user-activation-required',
      additionalArguments: [NO_NAME_LOOKUPS],
    },
  };
}
