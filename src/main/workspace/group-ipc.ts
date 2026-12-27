// What is left of the group channels (P2-E12-01) since groups left the app
// (issue 2257): reading the old ones, and the colours a project can have.
//
// THERE IS NO WRITER, and that is the point: what the file holds about groups
// is kept for the version before and for issue 2260, which turns it into the
// new shape.
import { IpcBroker } from '../ipc/broker';
import { GROUP_PALETTE } from '../../shared/group-palette';
import type { WorkspaceStore } from './store';

export function registerGroupIpc(store: Pick<WorkspaceStore, 'listGroups'>, broker: IpcBroker): void {
  // the order the plain sessions start out in (`lib/plain-order`)
  broker.handle('groups:list', () => store.listGroups());
  broker.handle('groups:palette', () => [...GROUP_PALETTE]);
}
