// Wire the repeated-failure detector (#1668) into the running app: what it
// reads, where its rows go, and its setting.
//
// It READS the Feed blocks main already builds, from both sources (the stream
// Feed and the transcript watcher; a session has exactly one), so background
// sessions cost nothing to render (§S7) and no new CLI contract is involved.
// It WRITES only to the Events feed. It never talks to a session: Stop on the
// row is the user's click, on the session's ordinary Stop.
import type { FeedBlock } from '../feed/blocks';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import type { StatusChange } from '../../shared/sessions';
import type { RepeatedFailureSettings } from '../../shared/repeated-failure';
import type { EventFeed } from './feed';
import { RepeatedFailureDetector } from './repeated-failure';

/** A turn is over once the status leaves these: the row goes with it. */
const IN_TURN: ReadonlySet<string> = new Set(['working', 'needs-input', 'needs-permission']);

export interface RepeatedFailureWiringDeps {
  feed: Pick<EventFeed, 'fileLooping' | 'updateLooping' | 'clearLooping'>;
  /** every Feed block source; `undefined` entries are skipped */
  sources: ReadonlyArray<
    | {
        onBlock(l: (sessionId: string, b: FeedBlock) => void): unknown;
        /** the session's blocks were discarded (a /clear, a rebind): its seqs start again */
        onReset?(l: (sessionId: string) => void): unknown;
      }
    | undefined
  >;
  manager: {
    /** the session's live status: a row is filed only while it is on a turn */
    get(sessionId: string): { status: string } | undefined;
    onStatusChange(l: (c: StatusChange) => void): unknown;
    onSessionExit(l: (e: { sessionId: string }) => void): unknown;
  };
  setting: { get(): RepeatedFailureSettings; set(next: unknown): RepeatedFailureSettings };
  broker: Pick<IpcBroker, 'handle'>;
  log: Logger;
  now?: () => number;
}

export function wireRepeatedFailure(d: RepeatedFailureWiringDeps): RepeatedFailureDetector {
  const detector = new RepeatedFailureDetector({
    settings: () => d.setting.get(),
    file: (sessionId, dto) => {
      d.log.info('session is hitting the same failure', { sessionId, count: dto.count, tool: dto.tool });
      d.feed.fileLooping(sessionId, dto);
    },
    update: (sessionId, dto) => {
      d.feed.updateLooping(sessionId, dto);
    },
    clear: (sessionId) => d.feed.clearLooping(sessionId),
    inTurn: (sessionId) => IN_TURN.has(d.manager.get(sessionId)?.status ?? ''),
    ...(d.now ? { now: d.now } : {}),
    log: d.log,
  });
  for (const source of d.sources) {
    source?.onBlock((sessionId, block) => detector.noteBlock(sessionId, block));
    // The blocks it counted are gone and their seqs will be used again, so a
    // remembered seq could hide a new failure and Peek would point at nothing:
    // start again, and take the row with it.
    source?.onReset?.((sessionId) => detector.turnEnded(sessionId));
  }
  d.manager.onStatusChange((change) => {
    if (!IN_TURN.has(change.to)) detector.turnEnded(change.sessionId);
  });
  d.manager.onSessionExit((e) => detector.forget(e.sessionId));

  d.broker.handle('settings:getRepeatedFailure', (): RepeatedFailureSettings => d.setting.get());
  d.broker.handle('settings:setRepeatedFailure', (_e, next: unknown): RepeatedFailureSettings => {
    const before = d.setting.get();
    const now = d.setting.set(next);
    if (before.on !== now.on || before.times !== now.times) d.log.info('repeated-failure setting', { ...now });
    // off: every row goes at once, and nothing counted so far is kept
    if (!now.on) detector.reset();
    return now;
  });
  return detector;
}
