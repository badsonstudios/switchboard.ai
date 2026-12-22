// The HTML preview's channels (issue 2090). The rules are `previews.ts`'s; what is
// here is who may ask, and that nothing outlives the window that asked.
import type { IpcMainInvokeEvent } from 'electron';
import type { HtmlPreviewMessage } from '../../shared/html-preview';
import type { IpcBroker } from '../ipc/broker';
import { HtmlPreviews, type PreviewsDeps } from './previews';

export interface HtmlPreviewIpcDeps extends Omit<PreviewsDeps, 'emit'> {
  broker: Pick<IpcBroker, 'handle' | 'send'>;
  getWindow: () => Electron.BrowserWindow | null;
}

export function registerHtmlPreviewIpc(deps: HtmlPreviewIpcDeps): HtmlPreviews {
  const previews = new HtmlPreviews({
    ...deps,
    emit: (id, event) => {
      const message: HtmlPreviewMessage = { id, event };
      deps.broker.send(deps.getWindow(), 'htmlPreview:event', message);
    },
  });

  const hooked = new Set<number>();
  /** A window that closes, crashes or loads again has no panels left. */
  const follow = (event: IpcMainInvokeEvent): void => {
    const sender = event.sender;
    if (hooked.has(sender.id)) return;
    hooked.add(sender.id);
    sender.once('destroyed', () => {
      hooked.delete(sender.id);
      previews.closeAll();
    });
    sender.on('render-process-gone', () => previews.closeAll());
    sender.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) previews.closeAll();
    });
  };
  /** The panel makes the names up. */
  const named = (id: unknown): string | null => (typeof id === 'string' && id.length > 0 && id.length <= 64 ? id : null);

  deps.broker.handle('htmlPreview:open', (event, id: unknown, request: unknown): boolean => {
    const name = named(id);
    if (!name) return false;
    follow(event);
    previews.open(name, request ?? {});
    return true;
  });
  deps.broker.handle('htmlPreview:close', (_event, id: unknown): void => previews.close(named(id) ?? ''));
  deps.broker.handle('htmlPreview:resize', (_event, id: unknown, surface: unknown, visible: unknown): void =>
    previews.resize(named(id) ?? '', surface, visible === true)
  );
  deps.broker.handle('htmlPreview:drawn', (_event, id: unknown): void => previews.drawn(named(id) ?? ''));
  deps.broker.handle('htmlPreview:input', (_event, id: unknown, inputs: unknown): void =>
    previews.input(named(id) ?? '', inputs)
  );
  deps.broker.handle('htmlPreview:reload', (_event, id: unknown): void => previews.reload(named(id) ?? ''));
  deps.broker.handle('htmlPreview:copy', (_event, id: unknown): Promise<boolean> => previews.copy(named(id) ?? ''));
  deps.broker.handle('htmlPreview:remote', (_event, id: unknown, on: unknown): Promise<boolean> =>
    previews.setRemote(named(id) ?? '', on === true)
  );
  return previews;
}
