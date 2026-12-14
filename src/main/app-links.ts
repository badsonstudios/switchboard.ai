// Links to other apps (#1658): main's half, and the only half that decides.
//
// The renderer asks; main judges every string it is handed against
// `shared/app-links.ts` AGAIN, whatever the renderer already concluded. The
// renderer is where the question is shown, not where the rule lives.
//
// THE THREE CHANNELS:
//   * `links:openApp(url, choice?)` — without a choice, opens only a link whose
//     kind the user already said "Always" to, and otherwise answers `ask`.
//     `once` opens it and remembers nothing. `always` adds the kind, then
//     opens. A hard-denied or malformed link is refused on every path, and the
//     allow list is re-cleaned on every call, so an entry for a hard-denied
//     scheme in the stored file is never honoured.
//   * `links:appKinds` — the allowed kinds, for Settings.
//   * `links:forgetAppKind(scheme)` — take one back; the next link of that kind
//     asks again.
//
// THE STORED FILE is `app-links.json` in the app's data folder, its own file
// rather than a field in the workspace blob: it is a security list, and a list
// that only this module writes is a list only this module can get wrong.
// Fail-open: an unreadable or corrupt file reads as "nothing allowed yet",
// which means "ask" — the safe direction — and a failed write is logged and
// the open still happens for the click that asked.
import fs from 'fs';
import path from 'path';
import { errorText } from '../shared/error-text';
import {
  classifyLink,
  cleanAllowList,
  isAllowableScheme,
  type AppLinkScheme,
  type OpenAppLinkResult,
} from '../shared/app-links';
import { writeFileDurable } from './fs/durable-write';
import type { IpcBroker } from './ipc/broker';
import type { Logger } from './log/logger';

/** The file, in the app's data folder. */
export const APP_LINKS_FILE = 'app-links.json';

/** Where the allow list lives. Injectable, so a test needs no disk. */
export interface AppLinkStore {
  /** the stored list, exactly as found (unvalidated) */
  read(): unknown;
  write(list: AppLinkScheme[]): void;
}

/** The real store: one small JSON file, written through a temp file. */
export function fileAppLinkStore(dir: string): AppLinkStore {
  const file = path.join(dir, APP_LINKS_FILE);
  return {
    read() {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { allowed?: unknown } | null;
        return raw?.allowed;
      } catch {
        return [];
      }
    },
    write(list) {
      fs.mkdirSync(dir, { recursive: true });
      writeFileDurable(file, `${file}.tmp`, `${JSON.stringify({ version: 1, allowed: list }, null, 2)}\n`);
    },
  };
}

/**
 * The default session's permission answer (#1658). `openExternal` is the
 * permission Chromium asks before it hands a navigation to an unknown scheme
 * to the OS — a road to another app that skips the prompt and the deny list.
 * Refused. Everything else keeps Electron's own answer when nobody is asked,
 * which is "granted", so this changes nothing but that one road.
 */
export function permissionAllowed(permission: string): boolean {
  return permission !== 'openExternal';
}

export interface AppLinksDeps {
  broker: IpcBroker;
  log: Logger;
  store: AppLinkStore;
  /** `shell.openExternal`; replaced in tests and in e2e */
  openExternal: (url: string) => Promise<void>;
}

/** A link for a log line: capped, because hostile ones are unbounded. */
function clip(v: unknown): string {
  const s = typeof v === 'string' ? v : String(v);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

export function registerAppLinksIpc(deps: AppLinksDeps): void {
  /** The list main trusts: re-cleaned from the store on every call. */
  const allowed = (): AppLinkScheme[] => cleanAllowList(deps.store.read());

  const save = (list: AppLinkScheme[]): boolean => {
    try {
      deps.store.write(cleanAllowList(list));
      return true;
    } catch (err) {
      deps.log.warn('links: could not save the allowed app-link kinds', { error: errorText(err) });
      return false;
    }
  };

  const open = (url: string, scheme: string): OpenAppLinkResult => {
    // `openExternal` REJECTS when nothing on this machine handles the scheme;
    // an unhandled rejection in main is an error modal, so it is caught and
    // logged (the user already chose to open it; "nothing happened" is the
    // honest worst case)
    void deps
      .openExternal(url)
      .catch((err: unknown) => deps.log.warn('links:openApp failed', { scheme, error: errorText(err) }));
    deps.log.info('links:openApp opened a link to another app', { scheme });
    return 'opened';
  };

  deps.broker.handle('links:openApp', (_e, url: unknown, choice?: unknown): OpenAppLinkResult => {
    const verdict = classifyLink(url);
    if (verdict.kind !== 'app') {
      deps.log.warn(`links:openApp refused: ${verdict.kind === 'web' ? 'a web link' : verdict.reason}`, {
        url: clip(url),
      });
      return 'refused';
    }
    const link = url as string;
    if (choice === 'always') {
      const list = allowed();
      if (!list.includes(verdict.scheme)) save([...list, verdict.scheme]);
      return open(link, verdict.scheme);
    }
    if (choice === 'once') return open(link, verdict.scheme);
    if (choice !== undefined && choice !== null) {
      deps.log.warn('links:openApp refused: unknown choice', { choice: clip(choice) });
      return 'refused';
    }
    return allowed().includes(verdict.scheme) ? open(link, verdict.scheme) : 'ask';
  });

  deps.broker.handle('links:appKinds', (): AppLinkScheme[] => allowed());

  deps.broker.handle('links:forgetAppKind', (_e, scheme: unknown): AppLinkScheme[] => {
    const list = allowed();
    const s = typeof scheme === 'string' ? scheme.toLowerCase() : '';
    if (!isAllowableScheme(s) || !list.includes(s)) return list;
    const next = list.filter((k) => k !== s);
    return save(next) ? next : list;
  });
}
