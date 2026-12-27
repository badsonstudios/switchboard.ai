// The one automatic upgrade from 0.8.167's sessions, groups and PMs to the
// simpler model (issue 2260, DESIGN 5.40 part J). Called once at every start,
// between reading `workspace.json` and everything that uses it, before there is
// a window. `WorkspaceStore.needsUpgrade` is the whole of "has it been done".
//
// THE ORDER OF THE WRITES is what makes it safe to be stopped anywhere:
//
//  1. the backup (`backup.ts`);
//  2. files nothing else reads yet: `products.md`, reports too long for a box;
//  3. the workspace file, once, with everything in it.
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
import { writeFileDurable } from '../fs/durable-write';
import type { Logger } from '../log/logger';
import type { WorkspaceStore } from '../workspace/store';
import { BACKUP_PREFIX, backUp } from './backup';
import { upgradeState } from './change';
import { askTheDisk, type FactsDeps } from './facts';
import { OPERATOR_FOLDER, PRODUCTS_FILE, productsText, writeProducts } from './products';
import { unreadOf } from './unread';

export const REPORTS_FOLDER = 'reports-kept-by-the-update';

export interface UpgradeDeps extends FactsDeps {
  store: Pick<
    WorkspaceStore,
    'needsUpgrade' | 'loadedBody' | 'snapshot' | 'commitUpgrade' | 'refuseUpgrade' | 'release'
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

const TRIES = 5;

export async function runUpgrade(deps: UpgradeDeps): Promise<UpgradeSummary | undefined> {
  const { store, dataDir, log } = deps;
  if (!store.needsUpgrade()) {
    store.release();
    return undefined;
  }
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** A scanner holding a file for a moment is over in well under a second. */
  const stubborn = async <T>(write: () => T): Promise<T> => {
    for (let n = 1; ; n++) {
      try {
        return write();
      } catch (err) {
        if (n === TRIES) throw err;
        await wait(100 * n);
      }
    }
  };
  const now = deps.now?.() ?? new Date();
  let step: 'backup' | 'change' = 'backup';
  try {
    const body = store.loadedBody();
    if (body === null) throw new Error('there is no workspace file to copy');
    deps.beforeWrite?.('backup');
    const backup = await stubborn(() => backUp(dataDir, body, now));
    step = 'change';

    const state = store.snapshot();
    const facts = await askTheDisk(state, deps);
    const products = path.join(dataDir, OPERATOR_FOLDER, PRODUCTS_FILE);
    const done = upgradeState(state, facts, {
      at: now.toISOString(),
      backup,
      products,
      newId: deps.newId ?? (() => crypto.randomUUID()),
      unread: unreadOf(body, state),
      // named after the backup too, so that a second upgrade, after going back, writes over nothing
      reportsFile: (cardId) =>
        path.join(dataDir, REPORTS_FOLDER, `${path.basename(backup).slice(BACKUP_PREFIX.length)}-${cardId.replace(/[^\w-]/g, '_')}.md`),
    });

    if (done.files.length > 0) {
      deps.beforeWrite?.('files');
      for (const f of done.files) {
        await stubborn(() => {
          fs.mkdirSync(path.dirname(f.file), { recursive: true });
          writeFileDurable(f.file, `${f.file}.tmp`, f.text);
        });
      }
    }
    if (done.productGroups.length > 0) {
      deps.beforeWrite?.('products');
      const file = await stubborn(() => writeProducts(dataDir, productsText(done.productGroups)));
      if (done.state.upgrade) done.state.upgrade.products = file;
    }

    deps.beforeWrite?.('workspace');
    await stubborn(() => {
      if (!store.commitUpgrade(done.state)) throw new Error('the workspace file could not be written');
    });
    deps.beforeWrite?.('done');
    log.info('the workspace was upgraded to the simpler session model', { backup, ...done.summary?.counts });
    return done.state.upgrade;
  } catch (err) {
    log.error('the workspace was not upgraded: it is left as it was, and this run saves nothing', { step, error: errorText(err) });
    store.refuseUpgrade(step, errorText(err), dataDir);
    return undefined;
  }
}
