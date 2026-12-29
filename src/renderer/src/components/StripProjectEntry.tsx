// One project, as an entry on the sessions strip (#1143, issue 2257).
//
// The strip's answer to a project's row in the list on the left: the same facts
// in one two-line cell (its colour, its name, how many sessions, and its own "N
// need you") with the sessions themselves one click away in a list that drops
// down from it.
//
// What marks it as a PROJECT rather than a session is the tinted arrow panel at
// its end. There is deliberately no menu icon: the menu is a right-click, as it
// is everywhere else in the app.
import React from 'react';
import { ShowingMark } from './ShowingMark';
import { useTranslation } from 'react-i18next';
import { RailSession } from '../model/types';
import {
  callCounts,
  finishedCount,
  itemCalls,
  rollupLead,
  waitRollup,
  ROLLUP_TOKEN,
  WAIT_WASH,
} from '../lib/rail-view';
import { rollupWords } from '../lib/rollup-words';
import { sessionStore } from '../store/session-store';
import { approvalAttrs, approvalHint, waitingOnApproval } from '../lib/approval-watch';
import { useApprovalWatch } from '../lib/use-approval-watch';
import { useWaitDismissed } from '../lib/use-wait-dismissed';
import { useInBackground } from '../lib/use-background';
import { CALLS } from '../../../shared/pm-board';
import { useProjectStands } from '../lib/pm-records';
import { stripCallAttrs } from '../lib/strip-overflow';
import type { CallingCards } from '../lib/queue';
import { StatusMark } from './StatusMark';
import { tint } from '../lib/tint';

/** the highest N that `Ctrl+N` reaches */
export const LAST_CHORD = 9;

/**
 * The `Ctrl+N` range a project holds, as the two ends to print — or `null` when
 * none of its sessions is within reach of a chord.
 *
 * The sessions of the projects first, then the plain
 * ones, so a chord means the same session wherever the list is drawn. A project
 * that straddles the ninth session shows the part that is reachable. Its pinned
 * sessions are counted before everybody's (issue 2253), so they can have a
 * number far from the rest: the range is the run its last sessions are in, and
 * never one with somebody else's numbers in it.
 */
export function chordRange(
  members: readonly RailSession[],
  ordinalOf: ReadonlyMap<string, number>
): { from: number; to: number } | null {
  const reachable = members
    .map((m) => ordinalOf.get(m.id))
    .filter((n): n is number => n !== undefined && n <= LAST_CHORD);
  if (reachable.length === 0) return null;
  const to = Math.max(...reachable);
  let from = to;
  while (reachable.includes(from - 1)) from -= 1;
  return { from, to };
}

export function StripProjectEntry(props: {
  projectId: string;
  name: string;
  color: string;
  members: readonly RailSession[];
  /** the cards that call the user, and why: the counts' whole input (#621) */
  calls: CallingCards;
  /** finished work nobody has looked at (#1219); absent = none */
  finished?: ReadonlySet<string>;
  /** messages other sessions have left, per card (#774) */
  waiting: ReadonlyMap<string, number>;
  /** card id -> its place in the jump order, 1-based */
  ordinalOf: ReadonlyMap<string, number>;
  /** its list is showing */
  open: boolean;
  /** the last jump landed on one of its sessions, and the beat has not run out */
  flash?: boolean;
  /** the cards that are collapsed or hidden — so the entry can say how many of
   *  ITS sessions are not on screen, now that no collapsed row lists them */
  folded?: ReadonlySet<string>;
  /** the id of the list it opens, for `aria-controls` */
  listId: string;
  /** asked to open or close; the element is what the list is placed against */
  onToggle: (anchor: HTMLElement) => void;
  /** a right-click anywhere on the entry: the menu, since there is no menu icon */
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useTranslation();
  // a dismissed "waiting" is calm in the roll-up too (#1413)
  const waitDismissed = useWaitDismissed();
  const inBackground = useInBackground(); // #1752: its own count, not "waiting"
  const cell = React.useRef<HTMLDivElement | null>(null);
  // THE COUNT AND THE ROWS AGREE (#1137): this is counted over the same
  // `calls` the rows in the list are lit from, so "2 need you" is exactly
  // two highlighted rows. It is never re-derived from the members' statuses.
  const counts = callCounts(props.members, props.calls);
  // ...and what its PMs left for the user on items no session calls for, which
  // the line above counts too (issue 2341)
  const items = itemCalls(useProjectStands(props.projectId).called, props.calls);
  // ...and the second number, from its own set (#1219). A session is in one
  // or the other, so the two add up to the rows that are lit.
  const done = props.finished ? finishedCount(props.members, props.finished) : 0;
  // #1202: a project drawn as one box is the only thing on screen for the
  // sessions inside it, so it carries their approval cue, on the soonest clock
  const approval = useApprovalWatch(waitingOnApproval(props.members, props.calls));
  // #1179: something inside is working, and the closed box says so: it wears the
  // same "working" look a session does (tokens.css, "a working session"), in the
  // PROJECT's colour, since it is the project being marked.
  //
  // WHAT IS INSIDE, BY STATE (#1351): "1 approval · 1 waiting", else "2
  // working", else "calm". Anything waiting on you outranks "working", so the look
  // stays off a project with one session working and one waiting: one mark at a
  // time, and the thing that needs you wins.
  const rollup = waitRollup(
    props.members,
    (id) => props.calls.has(id) || (props.finished?.has(id) ?? false),
    (id) => sessionStore.hasHeldQuestion(id),
    waitDismissed,
    inBackground,
    (id) => props.calls.get(id) === 'looping',
    items
  );
  // the most urgent call in it: it is lit for that, and not animated as "working"
  const call = CALLS.find((c) => (c !== 'stuck' && counts[c] > 0) || ((c === 'stuck' || c === 'waiting') && items[c] > 0));
  const lead = rollupLead(rollup);
  const leadToken =
    lead === undefined ? undefined : lead === 'working' ? 'working' : ROLLUP_TOKEN[lead];
  const waitingLead = lead !== undefined && lead !== 'working';
  const showsWorking = lead === 'working' && !call && done === 0;
  const waitingHere = props.members.reduce((n, m) => n + (props.waiting.get(m.id) ?? 0), 0);
  const range = chordRange(props.members, props.ordinalOf);
  const foldedHere = props.folded ? props.members.filter((m) => props.folded!.has(m.id)).length : 0;
  const summary = props.members.length === 0 ? t('strip.projectEmpty') : rollupWords(t, rollup);
  const toggle = (): void => {
    if (cell.current) props.onToggle(cell.current);
  };

  return (
    <div
      ref={cell}
      data-strip-project={props.projectId}
      onContextMenu={props.onContextMenu}
      data-needs-you={counts.needs > 0}
      data-call={call}
      {...approvalAttrs(approval)}
      // read back by the strip when it measures what is off each end
      {...stripCallAttrs(counts)}
      data-strip-project-finished={done}
      // the handle the "working" looks hang off, exactly as on a row or a pill
      data-session-status={showsWorking ? 'working' : undefined}
      data-strip-project-working={rollup.working}
      // the roll-up's most urgent part (#1351); `crashed` is one of them, so
      // this is not the rows' `data-wait-state`
      data-rollup-lead={waitingLead ? lead : undefined}
      data-flash={props.flash ? 'true' : undefined}
      title={approval.active ? approvalHint(t, approval) : undefined}
      style={{
        ['--work-accent' as string]: props.color,
        display: 'flex',
        alignItems: 'stretch',
        flexShrink: 0,
        minBlockSize: 43,
        borderRadius: 7,
        position: 'relative',
        // in the most urgent waiting state's colour while something inside is
        // waiting on you (#1351), as a waiting pill's edge is
        border: `1px solid ${
          waitingLead ? `var(--status-${leadToken})` : props.open ? props.color : 'var(--group-frame)'
        }`,
        background: 'var(--rail-card)',
        overflow: 'hidden',
        // the post-jump beat: the focus accent, as on a pill
        boxShadow: props.flash ? '0 0 0 2px var(--status-working-ink)' : undefined,
      }}
    >
      <button
        type="button"
        data-strip-project-open={props.projectId}
        aria-expanded={props.open}
        aria-controls={props.listId}
        // The whole of what the cell shows, in words: the marks beside the
        // name are decoration, and the second line is two facts a screen reader
        // should hear as one sentence about this project.
        aria-label={
          waitingHere > 0
            ? t('strip.projectLabelWaiting', {
                name: props.name,
                count: props.members.length,
                summary,
                waiting: waitingHere,
              })
            : t('strip.projectLabel', { name: props.name, count: props.members.length, summary })
        }
        onClick={toggle}
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'flex-start',
          gap: 3,
          paddingBlock: 4,
          paddingInline: 9,
          background: 'transparent',
          border: 'none',
          margin: 0,
          font: 'inherit',
          color: 'inherit',
          textAlign: 'start',
          cursor: 'pointer',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            aria-hidden
            style={{ inlineSize: 9, blockSize: 9, borderRadius: '50%', background: props.color, flexShrink: 0 }}
          />
          {range && (
            <span
              aria-hidden
              data-strip-project-range
              style={{
                paddingInline: 4,
                borderRadius: 3,
                fontFamily: 'var(--font-mono)',
                fontSize: 9,
                lineHeight: 1.4,
                color: 'var(--muted)',
                background: 'var(--chip)',
                whiteSpace: 'nowrap',
              }}
            >
              {range.from === range.to
                ? String(range.from)
                : t('strip.range', { from: range.from, to: range.to })}
            </span>
          )}
          <span
            data-strip-project-name
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: 'var(--text)',
              whiteSpace: 'nowrap',
            }}
          >
            {props.name}
          </span>
          <ShowingMark projects={[props.projectId]} />
          <span
            aria-hidden
            data-strip-project-count
            style={{
              minInlineSize: 14,
              paddingInline: 4,
              borderRadius: 7,
              textAlign: 'center',
              fontFamily: 'var(--font-ui)',
              fontSize: 9.5,
              fontWeight: 700,
              lineHeight: 1.5,
              // `--text`, not `--muted` (#685): on an 18% tint of the project's
              // colour the secondary ink is 4.27:1 for the teal on nordic.
              // Measured for all eight colours in tokens.drift.test.ts.
              color: 'var(--text)',
              background: tint(props.color, 18),
            }}
          >
            {props.members.length}
          </span>
        </span>
        <span
          aria-hidden
          style={{ display: 'flex', alignItems: 'center', gap: 5, paddingInlineStart: 15 }}
        >
          {/* the spinner (or, in look 6, the bars) a working session has, for
              a project that has one inside. Not while it needs you: its
              one mark then is the yellow words. */}
          {showsWorking && <StatusMark status="working" />}
          <span
            data-strip-project-summary
            style={{
              fontFamily: 'var(--font-ui)',
              fontSize: 9.5,
              fontWeight: waitingLead ? 700 : 400,
              // the most urgent state's ink, washed in its colour (#1351) —
              // the working ink is the looks' to give, and calm is quiet
              color: waitingLead ? `var(--status-${leadToken}-ink)` : 'var(--muted)',
              ...(waitingLead
                ? {
                    background: tint(`var(--status-${leadToken})`, WAIT_WASH),
                    borderRadius: 7,
                    paddingInline: 5,
                  }
                : {}),
              whiteSpace: 'nowrap',
            }}
          >
            {summary}
          </span>
          {waitingHere > 0 && (
            // Its own fact, beside "need you" and never inside it: a message
            // from another session is something to read, not a session that is
            // blocked on you, so it is not in the count or the strip's total.
            <span
              data-strip-project-waiting
              style={{
                fontFamily: 'var(--font-ui)',
                fontSize: 9.5,
                color: 'var(--status-working-ink)',
                whiteSpace: 'nowrap',
              }}
            >
              {t('strip.projectWaiting', { count: waitingHere })}
            </span>
          )}
          {foldedHere > 0 && (
            // The collapsed row used to list these. In this placement nothing
            // else does, so the project that holds them says how many.
            <span
              data-strip-project-folded
              style={{
                fontFamily: 'var(--font-ui)',
                fontSize: 9.5,
                color: 'var(--muted)',
                whiteSpace: 'nowrap',
              }}
            >
              {t('strip.projectFolded', { count: foldedHere })}
            </span>
          )}
        </span>
      </button>
      {/* THE ARROW PANEL. The mouse's larger target for the same toggle the
          name button is. NOT a button: a second control that does what the
          first one does is one too many for anyone not aiming a pointer, so
          it is hidden from assistive tech — and a hidden thing must not be
          able to hold focus, which a button clicked with the mouse does. The
          mousedown is cancelled for the same reason: the click still
          toggles, and focus stays where it was. */}
      <span
        aria-hidden
        data-strip-project-arrow={props.projectId}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        style={{
          display: 'flex',
          alignItems: 'center',
          paddingInline: 8,
          borderInlineStart: `1px solid ${tint(props.color, 45)}`,
          background: tint(props.color, 22),
          color: 'var(--text)',
          fontSize: 10,
          cursor: 'pointer',
        }}
      >
        <span
          style={{
            display: 'inline-block',
            transform: props.open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.12s',
          }}
        >
          {t('rail.chevron')}
        </span>
      </span>
    </div>
  );
}
