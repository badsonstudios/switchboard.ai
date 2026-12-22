// The Search view's channels (issue 2094, §5.37): ask, stop asking, and the
// answers as they are found. A search belongs to the window that asked, and does
// not outlive it, or the page in it.
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron';
import type { FileSearchStart } from '../../../shared/ipc/file-search';
import type { IpcBroker } from '../../ipc/broker';
import { FileSearchService, type FileSearchDeps } from './file-search';

export interface FileSearchIpcDeps extends Omit<FileSearchDeps, 'push'> {
  broker: IpcBroker;
  getWindow: () => BrowserWindow | null;
}

export function registerFileSearchIpc(deps: FileSearchIpcDeps): FileSearchService {
  const { broker, getWindow, ...rest } = deps;
  const service = new FileSearchService({
    ...rest,
    push: (caller, event) => {
      const win = getWindow();
      if (win && !win.isDestroyed() && win.webContents.id === caller) broker.send(win, 'fs:searchResults', event);
    },
  });
  const known = new Set<number>();
  const callerOf = (sender: WebContents): number => {
    const { id } = sender;
    if (!known.has(id)) {
      known.add(id);
      sender.once('destroyed', () => {
        known.delete(id);
        service.cancel(id);
      });
      // reloaded or crashed: whoever was listening is gone
      sender.on('did-navigate', () => service.cancel(id));
      sender.on('render-process-gone', () => service.cancel(id));
    }
    return id;
  };
  broker.handle('fs:search', (e: IpcMainInvokeEvent, req: unknown): FileSearchStart =>
    service.search(callerOf(e.sender), req)
  );
  broker.handle('fs:searchCancel', (e: IpcMainInvokeEvent, id: unknown): void =>
    service.cancel(callerOf(e.sender), typeof id === 'string' ? id : '')
  );
  return service;
}
