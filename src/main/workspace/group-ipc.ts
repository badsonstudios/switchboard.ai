// Persistent-group IPC (P2-E12-01, DESIGN "Persistent groups as containers"):
// CRUD over the WorkspaceStore's group records + session membership. All
// renderer input is validated here (§5.29) — ids are minted in the main
// process, never accepted from the renderer on create.
//
// HOW THIS SEAM SAYS NO (#326). It refuses by RESOLVING `null` and writing a
// line to the log, never by throwing. That is a deliberate choice over the
// alternative (leave the throws, add `.catch()` at the three call sites in
// App.tsx), and the reasoning is worth keeping because it decides how the NEXT
// caller behaves:
//
//   * A `.catch()` policy is safe by CONVENTION — it makes today's callers
//     safe and leaves tomorrow's (a context-menu rename, a §5.23 contribution,
//     `SessionGrid`'s own `setSessionGroup` call) safe only if whoever writes
//     them remembers. A result shape is safe by CONSTRUCTION: there is nothing
//     to remember, because there is nothing to reject.
//   * It is the house shape, and this file was already half-way into it —
//     `groups:update` has always declared `PersistedGroup | null` and always
//     returned `null` for a non-string or unknown id. Only the VALIDATION
//     branches threw, so the throws were the outlier inside this one file.
//     Elsewhere: `sessions:setTransport` answers `{ ok, reason }`,
//     `sessions:submitPrompt` and `sessions:interrupt` answer `false`.
//   * `null` is data, so the renderer can react to it (re-read the store, and
//     the field it just edited reverts to the truth). A rejection is not data;
//     the most a `.catch(log)` at the call site could do is stop the crash.
//   * A renderer-wide `unhandledrejection` handler would ALSO have stopped the
//     crash — and would have made #311's `pageerror` assertion in
//     `e2e/groups.spec.ts` vacuous by swallowing exactly what it watches for.
//     Rejected for that reason.
//
// What this does NOT change: the store still never sees a blank name, an
// untrimmed name, an over-long name, an off-format color or an unknown notify
// scope. Refusing is still refusing; it just no longer detonates in the caller.
// `group-ipc.test.ts` holds both halves — the refusal AND the log line.
//
// The residual this comment used to name is CLOSED (#346): the broker
// (`ipc/broker.ts`) threw `refused: <channel>` for any channel whose caller
// lacked the capability, so no per-family shape could make a rejection
// impossible in principle. It now answers an `IpcRefusal` instead, so the whole
// path from bridge to store refuses with a value. Unreachable either way today
// — our one renderer holds every capability — but the Phase-4 question is
// settled rather than pending: `shared/ipc/refusal.ts`.
import { randomUUID } from 'crypto';
import { PersistedGroup, WorkspaceStore } from './store';
import { GROUP_PALETTE } from '../../shared/group-palette';
import { clipCodeUnits } from '../../shared/clip-text';
import { isReservedColor } from '../../shared/reserved-hue';
import { IpcBroker } from '../ipc/broker';
import { LogFields, Logger } from '../log/logger';

const NAME_MAX = 60;
const SCOPES: ReadonlyArray<PersistedGroup['notifyScope']> = ['all', 'important', 'muted'];

// The palette moved to `shared/group-palette.ts` in #1165 (the store needs it
// to move saved groups off the two retired colours). Re-exported so nothing
// that imports it from here has to change.
export { GROUP_PALETTE };

/**
 * #rrggbb only — the renderer picks from the theme palette.
 *
 * AND NOT A YELLOWISH ONE (#1165). The palette offers none, but "not offered"
 * is the renderer's promise and this is the door: a caller that sent the old
 * orange would have had it saved until the next launch moved it. Refused here,
 * the rule is "no group can be given one", which is what was asked for.
 *
 * AND ONE OF THE PALETTE'S (#685), for the same reason one level up. A group's
 * colour is painted as TEXT (its name, its count), and whether that text can
 * be read is measured for the palette's colours in every theme
 * (`tokens.drift.test.ts`). "The renderer only offers those" made that
 * measurement a promise about a menu; refusing anything else here makes it a
 * promise about every colour a group can have. A colour already on disk from
 * before this is left alone: this is the door, not a migration.
 */
function isColor(c: unknown): c is string {
  return (
    typeof c === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(c) &&
    !isReservedColor(c) &&
    (GROUP_PALETTE as readonly string[]).includes(c.toLowerCase())
  );
}

/**
 * A group's name, or `null` if what was offered is not one.
 *
 * THIS IS THE HALF OF THE RULE THAT SURVIVES A RESTART (#311), and it is the
 * reason the group case was never as bad as the session one #294 fixed: a
 * rename arriving from the rail with an empty draft has always died here, so
 * `''` has never been a persisted group name. Keep it even though the rail now
 * refuses a blank at the field — the field is one caller and it is the
 * renderer, and this is the seam a §5.23 contribution or a future context-menu
 * rename would otherwise walk straight through. `group-ipc.test.ts` fails if
 * either half is removed.
 */
function cleanName(n: unknown): string | null {
  if (typeof n !== 'string') return null;
  const t = clipCodeUnits(n.trim(), NAME_MAX);
  return t.length > 0 ? t : null;
}

export function registerGroupIpc(store: WorkspaceStore, broker: IpcBroker, log: Logger): void {
  /**
   * Say no: `null` to the caller, one line in the log.
   *
   * The log line is the whole reason a result shape is not a silent swallow —
   * the seam still says out loud that it refused and why, in the one place
   * that knows why. Tests assert on it (#326 done-when 2).
   */
  const refuse = (channel: string, reason: string, fields: LogFields = {}): null => {
    log.warn(`${channel} refused: ${reason}`, fields);
    return null;
  };

  broker.handle('groups:list', () => store.listGroups());
  broker.handle('groups:palette', () => [...GROUP_PALETTE]);

  broker.handle('groups:create', (_e, opts: { name: string; color?: string }) => {
    const name = cleanName(opts?.name);
    if (!name) return refuse('groups:create', 'a group needs a non-empty name');
    if (opts?.color !== undefined && !isColor(opts.color))
      return refuse('groups:create', 'color must be one of the group palette');
    // lower-cased: the rail finds a group's place in the palette by `indexOf`
    const color =
      opts?.color?.toLowerCase() ?? GROUP_PALETTE[store.listGroups().length % GROUP_PALETTE.length];
    const group: PersistedGroup = { id: randomUUID(), name, color };
    store.upsertGroup(group);
    return group;
  });

  // An automatic folder group turned into one you own (#1603): a session was
  // dropped on it. ONE call, so the list never draws the new group empty
  // between a create and the moves, and a refusal changes nothing at all.
  broker.handle('groups:createWithSessions', (_e, opts: { name: string; cardIds: unknown }) => {
    const name = cleanName(opts?.name);
    if (!name) return refuse('groups:createWithSessions', 'a group needs a non-empty name');
    const ids = opts?.cardIds;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string'))
      return refuse('groups:createWithSessions', 'cardIds must be a non-empty list of strings');
    // only sessions main knows, checked BEFORE anything is written, so a
    // refusal leaves no empty group behind
    const known = new Set(store.listSessions().map((s) => s.id));
    const members = ids.filter((id) => known.has(id));
    if (members.length === 0) return refuse('groups:createWithSessions', 'none of those sessions exists');
    const color = GROUP_PALETTE[store.listGroups().length % GROUP_PALETTE.length];
    const group: PersistedGroup = { id: randomUUID(), name, color };
    store.upsertGroup(group);
    for (const id of members) store.setSessionGroup(id, group.id);
    log.info('automatic group made a group', { groupId: group.id, sessions: members.length });
    return group;
  });

  broker.handle('groups:update',
    (_e, id: string, patch: { name?: string; color?: string; notifyScope?: string }) => {
      if (typeof id !== 'string') return refuse('groups:update', 'id must be a string');
      const prior = store.listGroups().find((g) => g.id === id);
      // Not an error to shout about: a group deleted in another window while
      // this edit was open lands here, and there is nothing to fix.
      if (!prior) {
        log.debug('groups:update for an unknown group — ignored', { groupId: id });
        return null;
      }
      const next: PersistedGroup = { ...prior };
      if (patch?.name !== undefined) {
        const name = cleanName(patch.name);
        if (!name) return refuse('groups:update', 'group name must be non-empty', { groupId: id });
        next.name = name;
      }
      if (patch?.color !== undefined) {
        if (!isColor(patch.color))
          return refuse('groups:update', 'color must be one of the group palette', { groupId: id });
        next.color = patch.color.toLowerCase();
      }
      if (patch?.notifyScope !== undefined) {
        if (!SCOPES.includes(patch.notifyScope as PersistedGroup['notifyScope']))
          return refuse('groups:update', 'unknown notifyScope', { groupId: id });
        next.notifyScope = patch.notifyScope as PersistedGroup['notifyScope'];
      }
      store.upsertGroup(next);
      return next;
    }
  );

  /**
   * Reorder the groups (#1144): put `id` just before `beforeId`, or last.
   *
   * Answers the NEW ORDER as a list of ids, or `null` when refused — the same
   * "a result, not a silent swallow" shape as create and update, so the
   * renderer can tell a move that landed from one that did not.
   */
  broker.handle('groups:move', (_e, id: string, beforeId: string | null) => {
    if (typeof id !== 'string') return refuse('groups:move', 'id must be a string');
    if (beforeId !== null && typeof beforeId !== 'string')
      return refuse('groups:move', 'beforeId must be a string or null', { groupId: id });
    if (!store.moveGroup(id, beforeId)) {
      // Not shouted about, for the reason `groups:update` gives: a group
      // deleted elsewhere while the menu was open lands here.
      log.debug('groups:move named a group that is not there — ignored', {
        groupId: id,
        beforeId,
      });
      return null;
    }
    return store.listGroups().map((g) => g.id);
  });

  broker.handle('groups:delete', (_e, id: string) => {
    if (typeof id !== 'string') {
      refuse('groups:delete', 'id must be a string');
      return;
    }
    store.removeGroup(id);
  });

  broker.handle('groups:setSessionGroup', (_e, cardId: string, groupId: string | null) => {
    if (typeof cardId !== 'string') {
      refuse('groups:setSessionGroup', 'cardId must be a string');
      return;
    }
    if (groupId !== null && typeof groupId !== 'string') {
      refuse('groups:setSessionGroup', 'groupId must be a string or null', { cardId });
      return;
    }
    store.setSessionGroup(cardId, groupId);
  });
}
