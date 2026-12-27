// What is left of the group channels (P2-E12-01) since groups left the app
// (issue 2257): reading the old ones, and the colours a project can have.
//
// THERE IS NO WRITER, and that is the point: what the file holds about groups
// was turned into the new shape by the upgrade (issue 2260). What is asked for here
// is what it kept for one last use.
import { IpcBroker } from '../ipc/broker';
import { GROUP_PALETTE } from '../../shared/group-palette';
import type { WorkspaceStore } from './store';

export function registerGroupIpc(store: Pick<WorkspaceStore, 'orderFrom'>, broker: IpcBroker): void {
  // the order the plain sessions start out in (`lib/plain-order`)
  broker.handle('groups:orderFrom', () => ({ from: store.orderFrom() ?? null }));
  broker.handle('groups:palette', () => [...GROUP_PALETTE]);
}
