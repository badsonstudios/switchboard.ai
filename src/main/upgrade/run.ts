// The one automatic upgrade: from 0.8.167's sessions, groups and PMs to the
// simpler model (issue 2260, DESIGN 5.40 part J), and from 0.9.0's one PM for each
// project to any number of them (issue 2356). Called once at every start, between
// reading `workspace.json` and everything that uses it, before there is a window.
// `WorkspaceStore.needsUpgrade` is the whole of "has it been done".
//
// THE ORDER OF THE WRITES is what makes it safe to be stopped anywhere:
//
//  1. the backup (`backup.ts`);
//  2. files nothing else reads yet: `products.md`, reports too long for a box;
//  3. the workspace file, once, with everything in it.
//
// A write that finds a file held open waits for it, and is not done over
// (`patience.ts`).
//
// Stopped before the third, the file is what it was, and the next start does it
// all again: the same backup is found, and the same files. Stopped after it, it
// is done. There is no half.
//
// AND IT NEVER STOPS THE APP. What goes wrong here is logged and said on screen,
// and that run shows what there is and saves nothing (`refuseUpgrade`).
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import type { UpgradeSummary } from '../../shared/upgrade';
import type { Logger } from '../log/logger';
import { ONE_PM, type WorkspaceState, type WorkspaceStore } from '../workspace/store';
import { BACKUP_PREFIX, backUp, earlierCopies, put } from './backup';
import { upgradeState, type Upgraded } from './change';
import { askTheDisk, type FactsDeps } from './facts';
import { giveBack, hasSteppedBack, pmsToBe, saysWhoWas, type OldCopy } from './give-back';
import { patience, type Patience } from './patience';
import { OPERATOR_FOLDER, PRODUCTS_FILE, productsText, writeProducts } from './products';
import { unreadOf } from './unread';

export const REPORTS_FOLDER = 'reports-kept-by-the-update';

export interface UpgradeDeps extends FactsDeps {
  store: Pick<
    WorkspaceStore,
    'needsUpgrade' | 'loadedBody' | 'snapshot' | 'readCopy' | 'commitUpgrade' | 'refuseUpgrade' | 'release'
  >;
  dataDir: string;
  log: Logger;
  now?: () => Date;
  newId?: () => string;
  /** called before each write, by its name; tests stop there */
  beforeWrite?: (what: 'backup' | 'files' | 'products' | 'workspace' | 'done') => void;
  /** between two tries of a write that failed */
  wait?: (ms: number) => Promise<void>;
}

export async function runUpgrade(deps: UpgradeDeps): Promise<UpgradeSummary | undefined> {
  const { store, dataDir, log } = deps;
  if (!store.needsUpgrade()) {
    store.release();
    return undefined;
  }
  const patient = patience(deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))));
  const now = deps.now?.() ?? new Date();
  let step: 'backup' | 'change' = 'backup';
  try {
    const body = store.loadedBody();
    if (body === null) throw new Error('there is no workspace file to copy');
    const state = store.snapshot();
    const from = state.version === ONE_PM ? '0.9.0' : '0.8.167';
    deps.beforeWrite?.('backup');
    const backup = await backUp(dataDir, body, from, now, patient);
    step = 'change';

    // named after the backup too, so that a second upgrade, after going back, writes over nothing
    const reportsFile = (cardId: string): string =>
      path.join(dataDir, REPORTS_FOLDER, `${path.basename(backup).slice(BACKUP_PREFIX.length)}-${cardId.replace(/[^\w-]/g, '_')}.md`);
    let done: Upgraded;
    if (from === '0.9.0') {
      const copy = await copyFrom090(state, deps, patient);
      done = giveBack(state, copy, await askTheDisk(state, pmsToBe(state, copy), deps), { at: now.toISOString(), backup, reportsFile });
    } else {
      done = upgradeState(state, await askTheDisk(state, state.sessions.filter((s) => s.pm === true), deps), {
        at: now.toISOString(),
        backup,
        products: path.join(dataDir, OPERATOR_FOLDER, PRODUCTS_FILE),
        newId: deps.newId ?? (() => crypto.randomUUID()),
        unread: unreadOf(body, state),
        reportsFile,
      });
    }

    if (done.files.length > 0) {
      deps.beforeWrite?.('files');
      for (const f of done.files) {
        await patient(() => {
          fs.mkdirSync(path.dirname(f.file), { recursive: true });
          put(f.file, Buffer.from(f.text, 'utf8'));
        });
      }
    }
    if (done.productGroups.length > 0) {
      deps.beforeWrite?.('products');
      const file = await patient(() => writeProducts(dataDir, productsText(done.productGroups)));
      if (done.state.upgrade) done.state.upgrade.products = file;
    }

    deps.beforeWrite?.('workspace');
    await store.commitUpgrade(done.state, patient);
    deps.beforeWrite?.('done');
    log.info('the workspace was upgraded', { from, backup, ...done.summary?.counts });
    return done.state.upgrade;
  } catch (err) {
    log.error('the workspace was not upgraded: it is left as it was, and this run saves nothing', { step, error: errorText(err) });
    store.refuseUpgrade(step, errorText(err), dataDir);
    return undefined;
  }
}

/** The file as it was before 0.9.0, when that version made one PM of several; undefined = nothing to ask it, or no copy knows. */
async function copyFrom090(state: WorkspaceState, { store, dataDir, log }: UpgradeDeps, patient: Patience): Promise<OldCopy | undefined> {
  if (!state.upgrade || !hasSteppedBack(state)) return undefined;
  const { backup } = state.upgrade;
  for await (const { file, bytes } of earlierCopies(dataDir, backup, patient)) {
    try {
      const copy = store.readCopy(bytes);
      if (saysWhoWas(state, copy)) return copy;
      log.warn('a copy that 0.9.0 made does not have the PMs and the jobs in it that this version moved', { file });
    } catch (err) {
      log.warn('a copy that 0.9.0 made cannot be read', { file, error: errorText(err) });
    }
  }
  log.warn('there is no copy of before 0.9.0 to ask: the sessions that were PMs stay plain ones', { backup });
  return undefined;
}
