// The approval bar (E10-04, §5.16): one held permission, and every way to answer it.
//
// Its own file since issue 2195. It was a private part of `FeedView`; the strip
// in a PM session (`WorkerAsks`) draws the same bar for a worker session's
// request, and a second copy would be a second opinion about what is allowed.
// It knows nothing about who is asking: the caller says what an answer does.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ASK_USER_QUESTION_TOOL } from '../../../shared/ask-user-question';
import type { DecideHeld } from '../../../shared/ipc/permissions';
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { targetPath } from '../../../shared/tool-paths';
import { argumentSummary, headingKey } from '../lib/permission-batches';
import { previewLeavesOut } from '../lib/preview-cut';
import { useApprovalRoom } from '../lib/approval-room';
import { ApprovalPreview } from './ApprovalPreview';
import { ApprovalReader, ReadAllButton, type Reading } from './ApprovalReader';
import { DenyFeedbackField } from './DenyFeedback';

/**
 * The least the approval bar is squeezed to (#1751): its heading plus its
 * pinned button row (15 + 6 + 33; a content-box height, so the bar's top
 * padding and border come on top). Every bar's content is taller — it always
 * has a body between the two — so this never adds space.
 */
const APPROVAL_FLOOR_PX = 54;

/**
 * The approval bar's own background. One constant because the button row pins
 * to the bar's bottom edge and has to paint the same thing the bar does (#1751)
 * — two literals would drift the first time either is tuned.
 */
const APPROVAL_TINT = 'color-mix(in srgb, var(--status-needs-permission) 8%, var(--panel2))';

/**
 * Inline approval bar (E10-04) — docked just above the composer (Dan's
 * 2026-07-22 feedback: it lives where the eyes already are, not at the top).
 */
export function ApprovalBar({
  approval,
  queued,
  onDecide,
  onAllowFile,
  colorScheme,
  away,
}: {
  approval: {
    requestId: string;
    tool: string;
    input: Record<string, unknown>;
    reason?: string;
  };
  queued: number;
  onDecide: DecideHeld;
  /**
   * Grant every later call on ONE file, and answer this one (#974).
   *
   * A NAMED PROP RATHER THAN A FIFTH POSITIONAL ARGUMENT ON `onDecide`, and
   * that is a direct consequence of #973's review: `onDecide` had quietly lost
   * `updatedInput` and then `reason` at a seam that typechecked either way, and
   * the lesson was that this signature grows badly. Granting a file is also not
   * a KIND of decision — it is a standing preference the bar happens to be a
   * place to set, which is exactly what `sessionStore.setAllowAll` already is
   * beside its own decision.
   *
   * Absent means the host cannot grant (tests, any future embedder), and the
   * button is not drawn rather than drawn dead.
   */
  onAllowFile?: (filePath: string) => void;
  /** absent means the plain panes — see `ApprovalPreview` */
  colorScheme?: 'light' | 'dark';
  /**
   * Drawn somewhere else than on the card that asks (issue 2195), so without its
   * conversation above it: what the call would touch is then written out in
   * full instead of cut to one line. Not a command, which the preview below
   * has in full (`previewLeavesOut` counts on both).
   *
   * Whoever draws it there also sees to it that it can be read beside its
   * buttons, and has a way to the session: `WorkerAsks` does both. On the card
   * itself this bar does (issue 2216).
   */
  away?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  // Which file this call would touch, or null for one that touches none — the
  // SHARED rule (`shared/tool-paths`), so the button cannot offer a path main
  // would not match a later call against.
  const filePath = targetPath(approval.input);
  const leftOut = React.useMemo(
    () => previewLeavesOut(approval.tool, approval.input, colorScheme !== undefined),
    [approval.tool, approval.input, colorScheme]
  );
  /** Claude Code asking for its PLAN to be approved, not for a tool (#1071) */
  const isPlan = approval.tool === EXIT_PLAN_MODE_TOOL;
  // WHICH REQUEST the objection field is open for, not merely whether it is
  // open (#973). Consecutive holds in one session reuse this component — the
  // props change and nothing remounts — so a boolean would leave the field open
  // over the NEXT question with the previous one's half-typed text in it, which
  // is an answer the user did not give about a request they have not read. This
  // is the same hazard `QuestionPanel`'s `key={requestId}` exists for, solved
  // where the state lives so it closes SYNCHRONOUSLY: an effect would leave one
  // frame showing the old field under the new heading.
  const [feedbackFor, setFeedbackFor] = React.useState<string | null>(null);
  const feedbackOpen = feedbackFor === approval.requestId;
  // `aria-expanded` needs an `aria-controls` to be worth anything, and several
  // cards render this bar at once, so the id cannot be a literal.
  const feedbackId = React.useId();
  // NEVER AN ALLOW BESIDE A TEXT NOBODY CAN SEE (issue 2216), be it a command or
  // a change to a file. In a low pane the text gives its room to the buttons,
  // down to nothing. Then the bar says so, what allows takes no press, and "Read
  // all of it" is the way to an Allow that has the whole text over it. The
  // buttons keep their places, so nothing slides under a pointer; and Deny works
  // whatever can be read.
  const bar = React.useRef<HTMLDivElement | null>(null);
  const room = useApprovalRoom(bar, !away);
  const { small } = room;
  /** run it, if the text could be read when this was drawn and can be at this very moment */
  const allows = (then: () => void) => (): void => {
    if (room.look() && !small) then();
  };
  const [reading, setReading] = React.useState<Reading | null>(null);
  const stopReading = React.useCallback(() => setReading(null), []);
  const whyId = React.useId();
  const allowProps = small ? { 'aria-disabled': true, 'aria-describedby': whyId } : {};
  const btn = (primary: boolean, off = false): React.CSSProperties => ({
    background: primary && !off ? 'var(--btn-primary-bg)' : 'var(--panel)',
    color: off ? 'var(--muted)' : primary ? 'var(--btn-primary-text)' : 'var(--text)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-chip)',
    padding: '4px 14px',
    cursor: off ? 'default' : 'pointer',
    fontFamily: 'var(--font-ui)',
    fontSize: 12,
  });
  const unread =
    leftOut.length > 0 ? t(away ? 'approval.leftOutAway' : 'approval.leftOut', { fields: leftOut.join(', ') }) : null;
  /** on the card: why what is below is not all of it */
  const notAll = away ? null : small ? t('approval.small') : (unread ?? (room.beyond ? t('approval.beyond') : null));
  const readAll = <ReadAllButton onRead={(doc) => setReading({ id: approval.requestId, doc })} />;
  const inHeading = headingKey(approval.input);
  const title = isPlan ? t('approval.planTitle') : t('approval.title', { tool: approval.tool });
  return (
    <div
      ref={bar}
      /* NAMED so a test can say "in the BAR" (#972). The permission's file path is
         also rendered by the Events panel (`events-v2.ts` → `argumentDetail`), so an
         unscoped text assertion can match there while the bar is still showing the
         PREVIOUS request — which is exactly how `stream-approval.spec.ts`'s queue
         test went red on CI and green everywhere else. */
      data-approval-bar={approval.tool}
      // an answer docked above the prompt box (#1777, `DOCKED_ANSWER_ATTR`)
      data-docked-answer=""
      style={{
        borderBlockStart: '2px solid var(--status-needs-permission)',
        background: APPROVAL_TINT,
        // no bottom padding: the button row carries it, so that pinned to the
        // bar's bottom edge (#1751, below) it keeps its gap and nothing scrolls
        // past beneath it
        padding: '8px 10px 0',
        fontSize: 11,
        /* ⚠️ A FLEX COLUMN THAT CAN SHRINK, AND AN EXPLICIT `minBlockSize` IS THE
           LOAD-BEARING LINE (#972; 0 until #1751 gave it a floor). The bar already defaulted to `flex: 0 1 auto` — shrinkable — but
           a flex item will not go below its content's min-content height without
           this, so a tall body pushed the bar past the bottom of the column and took
           Allow and Deny off the screen with it. MEASURED on Windows CI at a short
           window: `toBeInViewport` on Allow reported a viewport ratio of ZERO, and
           the same overflow is the best explanation for a click that landed on the
           button and never produced a decision.
           The `reason` div below has carried its own version of this guard since
           P2-E18-07 ("long reasons must not shove the buttons off a short card").
           This is that rule applied to the part that is now much taller than a
           reason. */
        display: 'flex',
        flexDirection: 'column',
        /* Its floor since #1751: the heading and the pinned button row, which
           every bar's content is taller than. Below it the card's column
           scrolls (see the root's style) rather than squeeze the answer out. */
        minBlockSize: APPROVAL_FLOOR_PX,
        /* AND IT SCROLLS WHEN EVEN THAT IS NOT ENOUGH (#1751), WITH THE BUTTONS
           PINNED. The floor lets the bar be squeezed below its heading, the
           objection field's floor and its button row — a short pane with Deny with
           feedback open does exactly that (`feed.spec.ts`, #981's second door) —
           and with overflow left visible the buttons then spilled out of the bar's
           box toward the composer. A plain scroller is no better: it opens at the
           top, with Allow scrolled out of sight (measured: viewport ratio 0). So it
           scrolls AND the button row sticks to its bottom edge, the same shape as
           the question panel in this slot. In any pane with room this changes
           nothing: the body gives first and the bar's content fits its box. Never
           `hidden` on a path that holds the answer. */
        overflowY: 'auto',
        /* `gap` AND NOT THE CHILDREN'S MARGINS, because a flex container does not
           collapse them. Margins that had been collapsing in the old block layout
           started stacking the moment this became a flex column, and the bar grew by
           ~40px — enough to squeeze the conversation to 12px and fail #716 on every
           platform. Caught locally this time, which is the only reason it is a
           footnote rather than another CI round trip. */
        gap: 6,
      }}
    >
      <div
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'baseline',
          flexShrink: 0,
        }}
      >
        {/* -ink, not the hue: the title sits on the bar's own 8% tint of that
            same hue, where the hue measures 2.19:1 on daylight and 4.04:1 on
            nordic. The ink lands at 5.08-8.00:1 across the four themes (#246). */}
        <span style={{ fontWeight: 700, color: 'var(--status-needs-permission-ink)' }}>
          {/* "ExitPlanMode" is Claude Code's internal name for a question that
              means "approve this plan?" (#1071) — and a title is not the place
              to teach someone the CLI's vocabulary. */}
          {title}
        </span>
        {queued > 0 && (
          <span style={{ fontSize: 10, color: 'var(--muted)' }}>{t('approval.more', { n: queued })}</span>
        )}
        <span
          title={notAll ?? undefined}
          // a path or an address is in this line and nowhere else; a command is below too
          data-approval-line={(!away && !isPlan && inHeading !== null && inHeading !== 'command') || undefined}
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            color: 'var(--muted)',
            minInlineSize: 0,
            flex: 1,
            ...(away && inHeading !== 'command'
              ? { overflowWrap: 'anywhere' }
              : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }),
          }}
        >
          {/* On the session's own card this stands IN this line (issue 2195). A
              line of its own took 20 px from the command, which a card in a
              short window does not have: 30 px of it became 10. */}
          {notAll !== null && (
            <span id={whyId} data-approval-left-out data-approval-small={small || undefined} style={{ color: 'var(--text)', fontWeight: 600, marginInlineEnd: 8 }}>
              {notAll}
            </span>
          )}
          {/* shared with the grouped prompt (P2-E9-11): the two are placements
              of ONE question (§5.16), and a user who reads the summary on one
              and a different one on the other has been shown two things and
              told they are the same */}
          {/* nothing for a plan (#1071): its one argument IS the body below, and
              the summary of it was the escaped one-liner this item removes */}
          {isPlan ? '' : argumentSummary(approval.input)}
        </span>
        {/* Outside the line that is cut, so that it is there in the narrowest card.
            Beside a path that is cut off it stands alone: the "…" says why, and
            words would take more of the path. */}
        {!small && !away && (notAll !== null || room.lineCut) && readAll}
      </div>
      {/* The CLI's OWN prose for why it is asking (P2-E18-07, stream transport
          only — a hook payload carries nothing like it). Renderable text we did
          not have to write, which is P7 working in our favour.
          `--text`, NOT a hue token: this background is already tinted with
          `--status-needs-permission`, and on nordic the ink IS the hue, which
          measured 3.89:1 in #125. A token validated against a flat background
          is not validated against a tinted one. */}
      {approval.reason && (
        <div
          data-approval-reason
          style={{
            color: 'var(--text)',
            lineHeight: 1.4,
            // long reasons must not shove the buttons off a short card
            maxBlockSize: 64,
            overflow: 'auto',
            flexShrink: 0,
          }}
        >
          {approval.reason}
        </div>
      )}
      {/* What it would do beyond what is drawn below (issue 2195): "every match",
          "in the background", the rest of a long command. A line of its own only
          in the strip, which offers nothing that has too little room to be read. */}
      {away && unread !== null && (
        <div data-approval-left-out style={{ color: 'var(--text)', fontWeight: 600, flexShrink: 0, overflowWrap: 'anywhere' }}>
          {unread}
        </div>
      )}
      {/* What the call would DO, shared with the grouped band (#953). These
          were two inline branches, `old_string`/`new_string` and `command`, so
          the tools the default autonomy gates most often — Write, MultiEdit,
          NotebookEdit — rendered the heading and then nothing, and Allow on
          them was a signature on an unread page. Shared rather than copied for
          the reason the summary line above is shared: §5.16 is ONE question,
          and two placements that answer "what am I agreeing to" differently
          have shown the user two things and called them the same. */}
      <ApprovalPreview input={approval.input} tool={approval.tool} colorScheme={colorScheme} wrap={away} />
      {/* ABOVE the button row and BELOW the body, which is the only place it can
          go. The bar is a flex column whose body is the shrinkable part; the field
          shrinks too (see `DenyFeedbackField`), so opening it takes room from the
          diff and never from Allow and Deny. Putting it under the buttons would
          move them mid-gesture — the #972 failure, where a click that landed on
          Allow produced no decision at all. */}
      {feedbackOpen && (
        <DenyFeedbackField
          id={feedbackId}
          onSend={(reason) => {
            // CLOSED HERE, not left to the request swapping under it (review).
            // The swap is what normally closes it and that path is tested — but
            // a decision can land on nothing (`decidePermission` answers false
            // for a request main no longer holds, and no `permissionResolved` is
            // coming), and then the field would still be open, still populated,
            // and Send still armed over whatever appeared next.
            setFeedbackFor(null);
            onDecide('deny', false, undefined, reason);
          }}
          onCancel={() => setFeedbackFor(null)}
        />
      )}
      {/* `flexShrink: 0`: whatever else gives, the ANSWER does not. §5.16 is about a
          held request being answerable, and a button below the fold is not.

          `flexWrap` SINCE #974, when the row reached five. Without it a narrow
          card overflows horizontally and the buttons past the edge are simply
          unreachable — there is no scrollbar on a flex row and nothing tells the
          user what they are missing. Wrapping makes the row taller instead,
          which costs the diff some height and keeps every answer clickable;
          that is the same trade the whole bar already makes.

          PINNED TO THE BAR'S BOTTOM EDGE SINCE #1751, for the one case where the
          bar itself has to scroll (see its style). Opaque, in the bar's own tint,
          spanning its padding, and carrying the bar's bottom padding; in a bar
          with room it sits exactly where it always did. */}
      <div
        data-approval-actions=""
        style={{
          display: 'flex',
          gap: 6,
          flexShrink: 0,
          flexWrap: 'wrap',
          position: 'sticky',
          insetBlockEnd: 0,
          zIndex: 1,
          marginInline: -10,
          paddingInline: 10,
          paddingBlockEnd: 8,
          background: APPROVAL_TINT,
        }}
      >
        <button data-approval-allow="" {...allowProps} onClick={allows(() => onDecide('allow'))} style={btn(true, small)}>
          {t('approval.allow')}
        </button>
        {/* §5.16's MIDDLE RUNG (#974), in §5.16's own order: between "this one"
            and "everything". Only for a call that names a file — a `Bash`
            command has nothing to scope a grant to, and `targetPath` is the one
            list main matches against, so the button cannot offer a path the
            router would not recognise. */}
        {onAllowFile && filePath !== null && approval.tool !== ASK_USER_QUESTION_TOOL && (
          <button
            data-approval-allow=""
            data-approval-allow-file=""
            title={t('approval.allowFileHint', { path: filePath })}
            {...allowProps}
            onClick={allows(() => onAllowFile(filePath))}
            style={btn(false, small)}
          >
            {t('approval.allowFile')}
          </button>
        )}
        {/* NOT for a question (#563). This bar only ever sees an
            `AskUserQuestion` when its payload failed to parse and the panel
            stood down — a rare fallback, but one where "Allow all (this
            session)" reads as "answer all its questions for me", which is not
            what it does and not something anything can do. It is already inert
            for questions on both allow-all paths; hiding it means the button
            never makes a promise the app has deliberately refused to keep. */}
        {/* NOR FOR A PLAN (#1071). The button means here what it means
            everywhere — nothing more is asked until the session next starts —
            so on this bar one press approved the plan AND every change after
            it. Plan mode's promise is "changes nothing until you approve it",
            and the plan is the one request where that promise is the point.
            After Allow the session is an ask session, and the button is on
            its very next bar for anyone who wants it. */}
        {approval.tool !== ASK_USER_QUESTION_TOOL && !isPlan && (
          <button
            data-approval-allow=""
            {...allowProps}
            onClick={allows(() => onDecide('allow', true))}
            style={btn(false, small)}
          >
            {t('approval.allowAll')}
          </button>
        )}
        <button onClick={() => onDecide('deny')} style={btn(false)}>
          {t('approval.deny')}
        </button>
        {/* Deny and Deny-with-feedback are SEPARATE buttons, not one button that
            opens a field. A bare Deny is one click today and stays one click;
            routing it through a field would tax the answer this app most wants a
            user to feel free to give. §5.16 lists them side by side for the same
            reason. */}
        <button
          data-approval-deny-feedback=""
          aria-expanded={feedbackOpen}
          aria-controls={feedbackOpen ? feedbackId : undefined}
          title={t('approval.denyFeedbackHint')}
          onClick={() => setFeedbackFor(feedbackOpen ? null : approval.requestId)}
          style={btn(false)}
        >
          {t('approval.denyFeedback')}
        </button>
        {/* With too little room it is HERE. In a card that is narrow too the buttons
            take two lines, and pinned, they cover the heading. Last, so that no
            button moves for it. */}
        {small && readAll}
      </div>
      {/* by the request, like the objection field: the next one is not what was being read */}
      {reading?.id === approval.requestId && (
        <ApprovalReader
          doc={reading.doc}
          id={approval.requestId}
          title={title}
          input={approval.input}
          reason={approval.reason}
          onClose={stopReading}
          onAnswer={(decision) => {
            stopReading();
            onDecide(decision);
          }}
        />
      )}
    </div>
  );
}
