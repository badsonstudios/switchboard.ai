// Who was in which group, who started whom and who was a PM, before the upgrade
// changes exactly that (issue 2260): `shared/upgrade` says what it is for.
import type { OrderFrom } from '../../shared/upgrade';
import { storedGroupsOf } from '../workspace/stored-groups';
import type { WorkspaceState } from '../workspace/store';

export function orderFromOfState(state: Pick<WorkspaceState, 'sessions' | 'projects' | 'groups'>): OrderFrom {
  return {
    groups: storedGroupsOf(state.groups).map((g) => g.id),
    groupOf: Object.fromEntries(state.sessions.flatMap((s) => (s.groupId ? [[s.id, s.groupId]] : []))),
    starters: Object.fromEntries(state.sessions.flatMap((s) => (s.startedBy ? [[s.id, s.startedBy.cardId]] : []))),
    pms: state.sessions.filter((s) => s.pm === true).map((s) => s.id),
    projects: state.projects.map((p) => p.id),
    cards: state.sessions.map((s) => s.id),
  };
}
