// Handing over to the installer, which shuts this app down (P2-E19-04; E43 step 5).
//
// THE ORDER IS THE POINT: every question is answered, and every save has landed,
// before the installer is started. It is a function of its own so that order can
// be tested; `index.ts` supplies the real window, files and installer.
import type { InstallLaunch } from './install';

export interface HandOverDeps {
  /** sessions are mid-task: quit anyway? */
  confirmBusy: () => boolean;
  /** unsaved files: false keeps the app open (`UnsavedFiles.settle`) */
  settleFiles: () => Promise<boolean>;
  /** the e2e suite's seam: stop here, as though it had been started */
  suppressed: () => boolean;
  /** put the pending version on disk: after the launch there may be no `we` left */
  flush: () => void;
  /** false: the OS would not start it */
  launch: (file: string) => boolean;
  quit: () => void;
}

export async function handOver(file: string, deps: HandOverDeps): Promise<InstallLaunch> {
  if (!deps.confirmBusy()) return 'declined';
  if (!(await deps.settleFiles())) return 'declined';
  if (deps.suppressed()) return 'quit';
  deps.flush();
  if (!deps.launch(file)) return 'failed';
  deps.quit();
  return 'quit';
}
