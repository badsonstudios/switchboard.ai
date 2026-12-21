// What a FOLDED project card or worktree box says about the sessions it hides
// (issue 1982): "3 working", "1 waiting", "calm"...
//
// Dan folded a project with sessions running in it, and its header read only
// "12 worktrees · 11 sessions". A folded session group already said what was
// inside it; a project said nothing. This is that line, for a project and for a
// folded box of several sessions inside one.
//
// THE GROUP HEADER'S RULE AND WORDS, not new ones: the sessions are rolled up
// by `waitRollup`, with the same store predicates the group header hands it,
// and worded by `foldedRollupParts`, which is built from the same two halves
// as the group's `rollupParts`. So a group and a project cannot drift apart.
//
// It does NOT say "N need you": the header already does, first and loudest,
// and the sessions counted there are left out of the WAITING words so none is
// counted twice. What is left to wait is a finished turn ("waiting for you")
// nobody has dismissed yet, or a crash with no event behind it. "N working"
// is not a wait, so it counts every running session, one that also needs you
// included (a loop warning or a returned review can land on a running one).
//
// Live: the members' statuses arrive as props (the rail draws again when one
// starts or ends a turn), and the store's dismissed / background state through
// the hooks that re-render on it. A held question is read from the store as
// the group header reads it, with no subscription of its own.
//
// Calm (PHILOSOPHY §4): no animation beyond the working mark a working session
// and a folded group already have, and nothing washed. The header is not a row.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { RailSession } from '../model/types';
import { foldedRollupParts, ROLLUP_TOKEN, waitRollup, type RollupWordPart } from '../lib/rail-view';
import { useWaitDismissed } from '../lib/use-wait-dismissed';
import { useInBackground } from '../lib/use-background';
import { sessionStore } from '../store/session-store';
import { StatusMark } from './StatusMark';

/**
 * The parts a folded header says after its "N need you" (`needing` are the
 * sessions that count counts). Kept current with the store.
 */
function useFoldedRollup(
  members: readonly RailSession[],
  needing: ReadonlySet<string>,
  finished: ReadonlySet<string> | undefined,
  workersWorking: number
): RollupWordPart[] {
  const waitDismissed = useWaitDismissed();
  const inBackground = useInBackground();
  const heldQuestion = (id: string): boolean => sessionStore.hasHeldQuestion(id);
  const rest = members.filter((m) => !needing.has(m.id));
  const needYou = members.length - rest.length;
  const rollup = waitRollup(
    rest,
    // the group's `lit`, less the sessions already counted as needing you
    (id) => finished?.has(id) ?? false,
    heldQuestion,
    waitDismissed,
    inBackground
  );
  // ...and the ones that need you, for whether they are RUNNING only: their
  // waits are the "N need you" already (no `lit`, so a running one reads as
  // running and not as the demand on it)
  const needingWorking = waitRollup(
    members.filter((m) => needing.has(m.id)),
    undefined,
    heldQuestion,
    waitDismissed,
    inBackground
  ).working;
  // ...and the workers the sessions started that are running (issue 2043): the
  // header says ONE working count, not the sessions' beside the workers'
  return foldedRollupParts({ ...rollup, working: rollup.working + needingWorking + workersWorking }, needYou);
}

const inkOf = (state: RollupWordPart['state']): string | undefined =>
  state === undefined
    ? undefined
    : state === 'working'
      ? 'var(--status-working-ink)'
      : `var(--status-${ROLLUP_TOKEN[state]}-ink)`;

export function FoldedRollup(props: {
  members: readonly RailSession[];
  needing: ReadonlySet<string>;
  finished: ReadonlySet<string> | undefined;
  /** what the line is in, for tests and the looks: `project` or `worktree` */
  of: 'project' | 'worktree';
  /**
   * How many of the members' WORKERS (#1776) are running, counted into the one
   * "N working" (issue 2043). The workers line beside it then leaves its own
   * "N working" out. 0 or absent: sessions only.
   */
  workersWorking?: number;
  style?: React.CSSProperties;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const parts = useFoldedRollup(props.members, props.needing, props.finished, props.workersWorking ?? 0);
  if (parts.length === 0) return null;
  return (
    <span
      data-folded-rollup={props.of}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        // on a list too narrow for every part, the last ones are clipped at
        // the box's edge rather than running out of it; "need you" and the
        // most urgent parts come first, so they are the ones kept
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        ...props.style,
      }}
    >
      {parts.map((p, i) => (
        <React.Fragment key={p.key}>
          {i > 0 && <span aria-hidden>{t('rail.rollupJoin').trim()}</span>}
          {p.state === 'working' && (
            // the working mark a folded group header shows (SessionsRail), the
            // ring or, in look 6, the bars: a working session's own animation
            <span aria-hidden style={{ display: 'flex', flexShrink: 0 }}>
              <StatusMark status="working" needsYou={false} />
            </span>
          )}
          <span
            data-rollup-part={p.state ?? 'quiet'}
            style={{
              flexShrink: 0,
              color: inkOf(p.state),
              fontWeight: p.state !== undefined ? 700 : undefined,
            }}
          >
            {p.count === undefined ? t(p.key) : t(p.key, { count: p.count })}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}
