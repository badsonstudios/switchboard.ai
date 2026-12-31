// The renderer's shared data shapes.
//
// These lived on the components that happened to render them first, which made
// the STORE import from `components/` — the state layer depending on the view.
// The concrete cost was a "test the store without React" unit test that
// transitively pulled in React, react-i18next and a 700-line rail component to
// borrow three type names.
//
// This module imports nothing but TYPES from `src/shared` — the IPC wire
// shapes these rows are BUILT from (`App.tsx` maps `sessions:cards` straight
// into `RailSession`). An `import type` is erased entirely, so the "state layer
// must not depend on the view" property above is untouched; what it buys is
// that a row cannot describe a card more loosely than the channel that fills
// it. Components re-export from here so existing imports keep working.
import type { CardSwitchBack, ConversationHandle, RailCardStatus } from '../../../shared/sessions';
import type { TransportKind } from '../../../shared/transport';
import type { CardAsleep, CardUnread } from '../../../shared/worker-sleep';
import type { DispatchResultDto } from '../../../shared/dispatch-result';
import type { LoopingDto } from '../../../shared/repeated-failure';
import type { ProjectRecord, WorktreeInfo } from '../../../shared/projects';

/** A session as the rail and the grid see it. */
export interface RailSession {
  id: string;
  title: string;
  folder?: string;
  accent?: string;
  /** which AI the card is on (#1293), off `sessions:cards`; absent = not known */
  providerId?: string;
  /**
   * The card's status, straight off `sessions:cards` — `SessionStatus` or the
   * card-only 'suspended' (#618) — plus the one value that does NOT come off
   * that channel: 'not-started' (#687), which the store mints for a card whose
   * `sessions:create` was refused. Main has never heard of such a card, so it
   * can never report one; see `RailCardStatus` for why that is a separate type
   * from the wire's `CardStatus` rather than one wider union.
   *
   * It was `string` here, which is where the narrowing `sessions:cards` gained
   * in #618 was being thrown away again: `App.tsx` maps `c.status` into this
   * field, so every rail consumer downstream (`presentStatus`, `ladder.ts`,
   * `urgency.ts`) was reading a widened value and casting it back.
   *
   * `presentStatus` (`lib/rail-view.ts`) still takes a tolerant `string` ON
   * PURPOSE — it is the fail-open reader for a value that can also come from a
   * persisted blob written by an older build, and it answers `PRESENTATION.idle`
   * for anything it does not know. Narrow at the SOURCE, stay tolerant at the
   * paint.
   */
  status?: RailCardStatus;
  /** with status 'asleep': what waits for it, and why it could not be woken (issue 2377) */
  asleep?: CardAsleep;
  /** messages its session has not taken yet, asleep or awake: closing the card loses them */
  unread?: CardUnread;
  /** a PM the user closed: how many messages it is given when they open it (issue 2432) */
  owed?: number;
  /** a finished worker session that does not sleep because a timer or a schedule of its own is set (issue 2432) */
  scheduled?: true;
  /** the AI of a session only the user may write to: its PM is not in full-auto, and nothing limits it (issue 2344) */
  heldOn?: string;
  /** ...and that PM is gone; also on one that sleeps */
  heldPmGone?: true;
  /** the session group of 0.8.167 and before: nothing sends it any more, the upgrade took it off the record (issue 2260) */
  groupId?: string;
  /** the top of the checkout its folder is in, as git prints it, or the folder */
  autoKey?: string;
  /** git common dir, `pathKey` form (E42, #1637): which project the card is in */
  repoKey?: string;
  /**
   * Where the card's agent works NOW, when its own `EnterWorktree` moved it
   * (#1616). `folder` stays where the card starts. Read through
   * `workFolderOf` (`lib/list-order.ts`), never directly.
   */
  workFolder?: string;
  /** the live session under this card, when running (events map by this) */
  liveId?: string;
  /** freeform task label (shown under the title) */
  taskLabel?: string;
  /**
   * The transport this card's NEXT session will run on (#397): its own choice,
   * else the env override, else the default. `undefined` means main did not
   * say, and callers must read that as the default — never as "Terminal".
   *
   * This is the CHOSEN transport, not the running one. They differ while a
   * transport change waits for a restart; `lib/trust-reach.ts` says why the
   * chosen one is the answer its question wants.
   */
  transport?: TransportKind;
  /** the way back after an AI switch (#1294); the AI itself is `providerId` above */
  switchBack?: CardSwitchBack;
  /** the conversation the session menu copies (#1694); absent = none yet */
  conversation?: ConversationHandle;
  /** the person's own Claude options the live session was started with (issue 1651) */
  extraArgs?: string[];
}

/**
 * A project as the rail draws it (E42, #1637): the stored record plus its
 * worktrees, read fresh. `worktrees: null` means git could not be read.
 */
export interface RailProject extends ProjectRecord {
  worktrees: WorktreeInfo[] | null;
}

/**
 * One attention event — the main-process EventFeed's view of a session.
 *
 * `sessionId` is whose ROW this is, which for every kind but one is the session
 * the state belongs to. A `dispatch-result` is filed under the **author** that
 * dispatched the session which produced it (P2-E13-05, §5.15) — see
 * `main/events/feed.ts`, and note that a session can therefore own more than one
 * row, which is why Dismiss goes by event id.
 */
export interface EventDto {
  id: number;
  sessionId: string;
  kind: 'done' | 'ready' | 'needs-input' | 'needs-permission' | 'crashed' | 'dispatch-result' | 'looping';
  at: string;
  /** set on, and only on, `kind === 'dispatch-result'` */
  dispatch?: DispatchResultDto;
  /** set on, and only on, `kind === 'looping'`: the same failure again and again (#1668) */
  looping?: LoopingDto;
  /** the user said "seen" to this crash, loop or returned review: nothing counts it (issue 2334) */
  seen?: true;
  /** on a `done` only: a wakeup the session's AI set itself is due then, epoch ms (issue 2200) */
  wakeAt?: number;
}
