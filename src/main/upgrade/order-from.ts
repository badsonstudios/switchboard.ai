// Who was in which group, who started whom and who was a PM, before the upgrade
// changes exactly that (issue 2260): `shared/upgrade` says what it is for. And how
// the PMs stood in the list of 0.8.167 (issue 2356).
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { pathKey } from '../../shared/projects';
import type { OrderFrom } from '../../shared/upgrade';
import { storedGroupsOf } from '../workspace/stored-groups';
import type { PersistedSession, WorkspaceState } from '../workspace/store';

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

/**
 * The PM cards as that list had them from top to bottom: each project's worktrees
 * as the user had put them, its main folder, the other ones, and in each the order
 * they were dragged into. One that was never moved stands behind those, in the
 * order the sessions were opened.
 */
export function pmsAsDrawn(state: Pick<WorkspaceState, 'sessions' | 'projects' | 'ui'>): string[] {
  const ui = state.ui && typeof state.ui === 'object' ? (state.ui as Record<string, unknown>) : {};
  const lists = ui.railOrder && typeof ui.railOrder === 'object' ? (ui.railOrder as Record<string, unknown>) : {};
  const keys = state.projects.flatMap((p) => {
    const own = Object.keys(lists).filter((k) => k.startsWith(`project:${p.id}:`));
    const placed = [...(p.worktreeOrder ?? []), p.primaryPath].map((at) => `project:${p.id}:${pathKey(at)}`);
    return [...placed.filter((k) => own.includes(k)), ...own.filter((k) => !placed.includes(k))];
  });
  const pms = state.sessions.filter((s) => s.pm === true).map((s) => s.id);
  const drawn = keys.flatMap((k) => (Array.isArray(lists[k]) ? (lists[k] as unknown[]) : [])).filter((id): id is string => pms.includes(id as string));
  return [...new Set([...drawn, ...pms])];
}

/**
 * The PMs of one project as its list has them: in that order, but the first is one
 * on Claude, as `ProjectPms` has it. Its card is what the project shows when no card
 * of it is open, and one on another AI cannot start work yet.
 */
export function onClaudeFirst(cards: readonly Pick<PersistedSession, 'id' | 'identity'>[]): string[] {
  const first = cards.find((c) => c.identity.providerId === CLAUDE_PROVIDER_ID);
  return [...(first ? [first.id] : []), ...cards.filter((c) => c !== first).map((c) => c.id)];
}
