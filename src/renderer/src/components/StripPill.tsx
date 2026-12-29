// One session that is part of no project, as a pill on the sessions strip (#1143).
//
// The strip's answer to a rail row for a plain session: the same facts in a
// two-line cell — name and the state as one short word, what it is working on
// underneath, the status mark at the end, the session's colour as a bar down
// the start edge. It carries the same live status looks as a row in every
// state, because it is built from the row's own pieces: `attentionPaint` for
// who is lit, `presentStatus` for the word, `AiBadge` for the mark (the AI's
// icon in the status ring, #1293 — `StatusMark` until then), and
// `sessionSpokenName` for what it is called out loud.
//
// THE EDGE SAYS WHETHER IT IS ON SCREEN. Solid: its card is in the workspace.
// Dashed: it is folded away (collapsed or hidden), and a click brings it back.
// This is what the collapsed row used to be for; in this placement the pill is
// the only place a folded-away session is listed at all.
import React from 'react';
import { ShowingMark } from './ShowingMark';
import { useTranslation } from 'react-i18next';
import { RailSession } from '../model/types';
import { attentionPaint, callCounts, presentStatus, waitPaint } from '../lib/rail-view';
import { stripCallAttrs } from '../lib/strip-overflow';
import { approvalAttrs, approvalHint, NO_APPROVAL, NO_CARDS } from '../lib/approval-watch';
import { useApprovalWatch } from '../lib/use-approval-watch';
import { useShownStatus } from '../lib/use-shown-status';
import { dismissWaiting, isDismissClick } from '../lib/seen';
import { tint } from '../lib/tint';
import { useBackgroundTasks } from '../lib/use-background';
import { backgroundTooltip } from '../lib/background-view';
import type { SessionCall } from '../../../shared/pm-board';
import { sessionSpokenName } from './SessionRow';
import { AiBadge, useAiName } from './AiBadge';
import { RemoteControlBadge, useRemoteControlSpoken } from './RemoteControl';

export function StripPill(props: {
  session: RailSession;
  /** why the strip counts this session as calling the user, if it does (#1137, issue 2341) */
  call?: SessionCall;
  /** finished, and nobody has looked (#1219): the OTHER count, never both */
  finished?: boolean;
  /** the card the grid is currently showing */
  selected: boolean;
  pinned: boolean;
  /** messages other sessions have left here (#774) */
  waiting: number;
  /** nested under the pill before it: the session that dispatched it (#951) */
  nested: boolean;
  /** its card is collapsed or hidden — not on screen until it is clicked */
  folded: boolean;
  /** the last jump landed here, and its beat has not run out (§5.8) */
  flash: boolean;
  onFocus: () => void;
  onContextMenu?: React.MouseEventHandler<HTMLButtonElement>;
  /** the drag handlers: a pill is dragged sideways to reorder */
  dragProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  /** a dragged pill would land on this side of it */
  dropEdge?: 'before' | 'after';
}): React.JSX.Element {
  const { t } = useTranslation();
  // the status as it is SHOWN: a held question says "question", not
  // "approval", though main gives both the same status (#1351)
  const shown = { ...props.session, status: useShownStatus(props.session.id, props.session.status) };
  const s = shown;
  const p = presentStatus(s.status);
  // WHO CALLS YOU is the count's own answer (#1137), not the status's
  const paint = attentionPaint(s.status, props.call, props.finished);
  // #1202: the same cue the row in the left list wears, from the same rule
  const approval = useApprovalWatch(
    s.status === 'needs-permission' ? [s.id] : NO_CARDS
  );
  // ...the CLOCK is read for every held approval (#1351: a dismissed one is
  // still held, and its word says how long it has left), but the PULSE stays
  // the count's (#1202): it never claims an approval the count has dropped
  const pulse = paint.call === 'needs' ? approval : NO_APPROVAL;
  // #1351: its STATE — approval, question, waiting — whether or not the count
  // is still on it. `paint.lit` keeps the 4px bar and the bold name.
  const wait = waitPaint(s.status, paint);
  const hue = `var(--status-${paint.token})`;
  const ink = `var(--status-${paint.token}-ink)`;
  const accent = s.accent ?? 'var(--faint)';
  // the AI too (#1319, the owner's call): the badge shows it, and the badge is
  // hidden inside this button's label like everything else on the pill
  const aiName = useAiName(s.providerId);
  // ...and Remote Control (#1782): the badge is decoration inside the label too
  const spoken = useRemoteControlSpoken(s.id, sessionSpokenName(t, s, props.pinned, props.waiting, aiName));
  // SELECTION OWNS THE FILL AND THE EDGE (#1405). #1351 let a waiting session
  // outrank selection here, so two waiting pills were the same gold and the
  // strip could not say which one you had open — the tab strip's defect, and
  // the same fix: waiting is said by the WORD (in its ink) and the start bar
  // (in its hue), never by the fill.
  const fill = props.selected ? tint(accent, 12) : props.folded ? 'transparent' : 'var(--rail-card)';
  const edge = props.selected ? accent : 'var(--group-frame)';
  // a finished turn nobody has dismissed (#1413): `s` is the SHOWN status, which
  // a review that came back can also say, and that is not dismissed here
  const dismissable = s.status === 'done' && props.call !== 'waiting';
  // what it is waiting on, when that is background work (#1752)
  const background = useBackgroundTasks(s.id);
  const backgroundHint = s.status === 'background' ? backgroundTooltip(t, background) : undefined;

  return (
    <button
      type="button"
      data-strip-pill={s.id}
      // hover shows this session's last prompt (#631, `LastPromptHover`)
      data-last-prompt-for={s.id}
      // "needs you" is an approval or a question, and nothing else (issue 2341)
      data-needs-you={paint.call === 'needs'}
      data-call={paint.call}
      data-finished={paint.finished ? 'true' : undefined}
      {...approvalAttrs(pulse)}
      // read back by the strip when it measures what is off each end
      {...stripCallAttrs(callCounts([s], new Map(props.call ? [[s.id, props.call]] : [])))}
      // background work is its own word, so the "working" looks leave it alone (#1752)
      data-session-status={s.status === 'background' ? 'background' : p.token}
      data-wait-state={wait.state}
      data-folded={props.folded}
      data-pinned={props.pinned}
      data-flash={props.flash ? 'true' : undefined}
      // the row's own words, plus the one fact only a pill carries
      aria-label={props.folded ? t('strip.pillFolded', { name: spoken }) : spoken}
      aria-current={props.selected ? 'true' : undefined}
      title={
        pulse.active ? approvalHint(t, pulse) : props.folded ? t('strip.pillFoldedHint') : backgroundHint
      }
      onClick={(e) => {
        // a click on the "waiting" word dismisses it, and only that (#1413)
        if (dismissable && isDismissClick(e.target)) {
          dismissWaiting(s.id);
          return;
        }
        props.onFocus();
      }}
      onContextMenu={props.onContextMenu}
      {...props.dragProps}
      data-drop-edge={props.dropEdge}
      style={{
        // the session's own colour, for the "working" look in force (#718)
        ['--work-accent' as string]: accent,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
        maxInlineSize: 210,
        minBlockSize: 43,
        paddingBlock: 4,
        paddingInlineStart: 11,
        paddingInlineEnd: 8,
        margin: 0,
        borderRadius: 7,
        border: `1px ${props.folded ? 'dashed' : 'solid'} ${edge}`,
        background: fill,
        // the post-jump beat: the focus accent, as on a row in a list
        boxShadow: props.flash ? '0 0 0 2px var(--status-working-ink)' : undefined,
        font: 'inherit',
        color: 'inherit',
        textAlign: 'start',
        cursor: 'pointer',
        // NO `opacity` here (#1211). A folded-away session that is calm used to
        // be faded to 0.72, which fades the words AND the fill under them: its
        // 9.5px label measured about 3.8:1 on an enabled, clickable pill. It
        // steps back by its NAME going to the readable grey instead (below),
        // beside the dashed edge it already had.
      }}
    >
      {props.dropEdge && (
        // The insertion line: where the thing you are dragging will land. The
        // rail's own (#559), stood on end — same ink as the focus ring, because it
        // is the same kind of statement.
        <span
          aria-hidden
          data-drop-line={props.dropEdge}
          style={{
            position: 'absolute',
            insetBlock: 2,
            [props.dropEdge === 'before' ? 'insetInlineStart' : 'insetInlineEnd']: 0,
            inlineSize: 2,
            borderRadius: 1,
            background: 'var(--status-working-ink)',
            zIndex: 1,
          }}
        />
      )}
      <span
        aria-hidden
        data-accent-bar
        style={{
          position: 'absolute',
          insetInlineStart: 0,
          insetBlockStart: 4,
          insetBlockEnd: 4,
          // thickens when it needs you, as the row's does
          inlineSize: paint.lit ? 4 : 2.5,
          borderRadius: '0 2px 2px 0',
          background: wait.washed ? hue : props.selected ? accent : tint(accent, 45),
        }}
      />
      {props.nested && (
        <span
          aria-hidden
          data-strip-lineage={s.id}
          style={{ fontSize: 11, lineHeight: 1, color: 'var(--muted)', flex: 'none' }}
        >
          {t('rail.lineageMark')}
        </span>
      )}
      <span
        aria-hidden
        style={{ display: 'flex', flexDirection: 'column', gap: 2, minInlineSize: 0 }}
      >
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
          <span
            data-strip-pill-title
            style={{
              minInlineSize: 0,
              fontSize: 11.5,
              fontWeight: paint.lit ? 700 : 600,
              // a folded-away session that is calm steps back; one waiting on you does not
              color: props.folded && !wait.washed ? 'var(--muted)' : 'var(--text)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {s.title}
          </span>
          <span
            data-strip-pill-state
            // the click target that dismisses "waiting" (#1413): a button
            // cannot hold a button, so the pill's own click reads this
            data-dismiss-waiting={dismissable ? 'pill' : undefined}
            title={dismissable ? t('rail.dismissWaitingHint') : undefined}
            style={{
              flexShrink: 0,
              fontFamily: 'var(--font-ui)',
              fontSize: 9,
              fontWeight: 700,
              color: paint.stateInk ? ink : 'var(--muted)',
              whiteSpace: 'nowrap',
            }}
          >
            {t(p.shortKey)}
          </span>
        </span>
        {/* ONE line, whatever the task-label size setting says: the strip's
            height is fixed, and the em dash holds the line open when there is
            no label so a pill does not change shape when one lands. */}
        <span
          data-strip-pill-label
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 9.5,
            lineHeight: 1.35,
            color: s.taskLabel ? 'var(--muted)' : 'var(--faint)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {s.taskLabel ?? '—'}
        </span>
      </span>
      <ShowingMark cards={[s.id]} />
      {props.pinned && (
        <span
          aria-hidden
          title={t('rail.pinnedHint')}
          style={{ fontSize: 9, lineHeight: 1, flexShrink: 0, color: 'var(--muted)' }}
        >
          {t('rail.pinIcon')}
        </span>
      )}
      {props.waiting > 0 && (
        // What other sessions have left here. Its own mark beside the status,
        // never instead of it, and never part of "need you" — the same call the
        // row makes, in the same ink.
        <span
          aria-hidden
          data-strip-pill-waiting={s.id}
          title={t('rail.waitingHint', { count: props.waiting })}
          style={{
            minInlineSize: 16,
            blockSize: 16,
            borderRadius: 8,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            paddingInline: 4,
            fontFamily: 'var(--font-ui)',
            fontWeight: 700,
            fontSize: 9.5,
            lineHeight: 1,
            color: 'var(--status-working-ink)',
            background: tint('var(--status-working)', 18),
          }}
        >
          {props.waiting}
        </span>
      )}
      <RemoteControlBadge cardId={s.id} decorative />
      <AiBadge providerId={s.providerId} status={s.status} call={props.call} />
    </button>
  );
}
