// No name is looked up because a page's HTML says so (`<link rel="dns-prefetch">`).
//
// The app shows pages it did not write, in hidden windows with no network: the picture
// of a page (`fs/page-snapshot.ts`) and the HTML preview (`html-preview/box.ts`). An
// offline session and a dead proxy do not stop such a lookup, and a name is enough to
// carry a secret out. Nor do `x-dns-prefetch-control: off` and Chromium's
// `--dns-prefetch-disable`. Blink's own setting does.
//
// FOR THE WHOLE APP, because a window's own `additionalArguments` do not reach every
// process its page gets: Chromium puts a sandboxed frame (`<iframe sandbox>`) in one of
// its own, which is not given them, and the lookup is made from there. The app itself
// has no use for this kind of lookup. The hidden windows are given the setting as well.
//
// It does NOT stop WebRTC, which looks names up on a road of its own. A window where
// the page's scripts run needs `src/preload/page-guard.ts` too.
//
// Measured: `spike/findings/2126-page-snapshot-names.md`, `2090-html-preview-box.md`.
const SETTING = 'dnsPrefetchingEnabled=false';

/** For one window, in its `additionalArguments`. Not enough by itself: see above. */
export const NO_NAME_LOOKUPS = `--blink-settings=${SETTING}`;

/**
 * For every process of the app. Before `ready`: Chromium hands its switches to each
 * process as it starts. Settings the app was started with are kept, and this one goes
 * last, because the last word on a setting is the one Blink takes.
 */
export function noNameLookups(commandLine: Pick<Electron.CommandLine, 'getSwitchValue' | 'appendSwitch'>): void {
  const given = commandLine.getSwitchValue('blink-settings');
  commandLine.appendSwitch('blink-settings', given ? `${given},${SETTING}` : SETTING);
}
