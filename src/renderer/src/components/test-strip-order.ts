// The order the strip's tests draw from: the real `railOrder`, over projects said
// as "this project holds these cards". The first of them is its PM and the rest
// are what the PM started, which is what puts a session in a project (issue 2256).
import { railOrder, type RailOrderResult } from '../lib/list-order';
import { NO_LINEAGE } from '../lib/dispatch-lineage';
import type { RailProject, RailSession } from '../model/types';

/** a project of the strip, and the cards in it, its PM first */
export interface StripBox {
  project: RailProject;
  members: readonly string[];
}

export function stripBox(id: string, name: string, color: string, members: readonly string[] = []): StripBox {
  return {
    project: { id, name, color, commonDir: `/${id}/.git`, primaryPath: `/${id}`, hiddenWorktrees: [], worktrees: null, pm: members[0] },
    members,
  };
}

export function stripOrder(
  sessions: readonly RailSession[],
  boxes: readonly StripBox[],
  pinned: ReadonlySet<string> = new Set()
): RailOrderResult<RailSession> {
  const starters = new Map(boxes.flatMap(({ members: [pm, ...rest] }) => rest.map((id) => [id, pm] as const)));
  return railOrder(sessions, pinned, [], NO_LINEAGE, boxes.map((b) => b.project), starters);
}
