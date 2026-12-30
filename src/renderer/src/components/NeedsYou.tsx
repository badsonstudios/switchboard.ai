// The Needs you block at the top of the Sessions list (issue 2249, DESIGN 5.40
// part E): everything waiting on the user, from every project, answered in place.
//
// A PLACE TO ANSWER, NOT A SECOND QUESTION. An answer takes the path of the
// session's own bar, to the same held request (`lib/answer-held`). What is not
// here is one click away: every line has Open session, where the full diff,
// "Allow all" and "Deny with feedback" are.
//
// NOTHING IS ANSWERED BY MISTAKE, by the rules of the strip in a PM session
// (`WorkerAsks`, which has the reasons): a request takes no answer until it was
// open for a moment, a control takes no press just after it MOVED, and the focus
// is never taken. And one rule that is stricter here, because a line in a narrow
// list has so little room: Allow takes no press while ANY of the request is out
// of sight. "Read all of it" is the way to an Allow with the whole text over it.
//
// `NeedsLine`, the frame of a line, knows nothing about requests or sessions.
// Pull requests that wait have a block of their own (`AwaitingPrs`).
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ASK_USER_QUESTION_TOOL, parseAskUserQuestion } from '../../../shared/ask-user-question';
import { clipCodeUnits } from '../../../shared/clip-text';
import type { DecideHeld, PermissionRequestDto } from '../../../shared/ipc/permissions';
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { DEFAULT_PANEL_ID } from '../extensibility/contributions';
import { answerHeld } from '../lib/answer-held';
import { allInSight } from '../lib/approval-room';
import { drawnProjectColour, useProjectColours } from '../lib/project-colours';
import { announce } from '../lib/live-region';
import { LOOK_MS, MovedUnder } from '../lib/moved-under';
import { useNeedsYou, type NeedsYouLine } from '../lib/needs-you';
import { argumentDetail, argumentSummary, headingKey } from '../lib/permission-batches';
import { previewLeavesOut } from '../lib/preview-cut';
import { REARM_CEILING_MS, useArmed } from '../lib/rearm';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';
import { ApprovalPreview } from './ApprovalPreview';
import { ApprovalReader, ReadAllButton, type Reading } from './ApprovalReader';
import { QuestionPanel } from './QuestionPanel';
import '../theme/needs-you.css';

/** how long a line of words about an answer stays */
const NOTE_MS = 6_000;
/** what the user presses in an open line, and what he types in */
const CONTROLS = 'button, a, [role="radio"], [role="checkbox"], [role="tab"]';
/** how much of a request a tooltip and a screen reader are given for its line: the rest is in the body */
const LABEL_MAX = 200;
const isField = (el: Element): boolean => el.matches('input, textarea');

/** "Allow Bash: npm ci", "Which colour?" */
function wantOf(t: TFunction, r: PermissionRequestDto): string {
  const questions = r.tool === ASK_USER_QUESTION_TOOL ? parseAskUserQuestion(r.input) : null;
  if (questions) {
    return t('needsYouBlock.question', { question: questions[0].question, more: questions.length - 1 });
  }
  // a plan's text is a page, and its first line says nothing
  if (r.tool === EXIT_PLAN_MODE_TOOL) return t('needsYouBlock.plan');
  const what = argumentDetail(r.input);
  return what === '' ? t('approval.title', { tool: r.tool }) : t('needsYouBlock.approval', { tool: r.tool, what });
}
const whoOf = (t: TFunction, l: NeedsYouLine): string =>
  l.project ? t('needsYouBlock.who', { project: l.project.name, session: l.session }) : l.session;

export function NeedsYou(): React.JSX.Element {
  const { t } = useTranslation();
  const lines = useNeedsYou();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const root = React.useRef<HTMLElement | null>(null);

  // only for a press that did nothing: a request answered elsewhere just goes
  const [note, setNote] = React.useState('');
  React.useEffect(() => {
    if (note === '') return;
    const timer = setTimeout(() => setNote(''), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);
  const say = (words: string): void => {
    setNote(words);
    announce(words);
  };

  // What had the focus can go with its request. The focus then goes to the frame,
  // which does nothing on Enter: not to the next line, and not to a message box.
  const focusIn = React.useRef(false);
  React.useLayoutEffect(() => {
    const el = root.current;
    const on = el?.ownerDocument.activeElement;
    if (el && focusIn.current && (!on || on === el.ownerDocument.body)) el.focus({ preventScroll: true });
  });

  const open = (l: NeedsYouLine): void => {
    if (!openSessionLink(l.cardId, 'needs-you')) return say(t('needsYouBlock.closed', { session: l.session }));
    sessionStore.visitAsking(l.cardId);
    // the request is on the conversation's tab, whichever tab the card was left on
    sessionStore.setPresentation(l.cardId, { view: DEFAULT_PANEL_ID });
  };

  return (
    <section
      ref={root}
      className="ny"
      data-needs-you-block={lines.length}
      aria-label={lines.length > 0 ? t('needsYouBlock.title') : undefined}
      // a place for the focus to go, never a stop on the way
      tabIndex={-1}
      onFocus={() => void (focusIn.current = true)}
      onBlur={(e) => {
        // the window lost the focus, not this
        if (e.currentTarget.ownerDocument.activeElement === e.target) return;
        focusIn.current = e.currentTarget.contains(e.relatedTarget);
      }}
    >
      {lines.length > 0 && (
        <h2 className="ny-head" data-needs-you-count={lines.length}>
          {t('needsYouBlock.heading', { count: lines.length })}
        </h2>
      )}
      {note !== '' && (
        <p className="ny-note" data-needs-you-note>
          {note}
        </p>
      )}
      {lines.length > 0 && (
        <ul className="ny-list" data-needs-you-list>
          {lines.map((l) => {
            const id = l.request.requestId;
            return (
              <NeedsLine
                key={id}
                id={id}
                project={l.project}
                name={l.session}
                who={whoOf(t, l)}
                want={wantOf(t, l.request)}
                open={openId === id}
                onToggle={() => setOpenId((was) => (was === id ? null : id))}
                action={{
                  words: t('needsYouBlock.open'),
                  label: t('needsYouBlock.openLabel', { who: whoOf(t, l) }),
                  run: () => open(l),
                }}
              >
                <RequestBody line={l} onSay={say} />
              </NeedsLine>
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface LineProject {
  name: string;
  color: string;
}

/** Whose it is: the project's colour and name, if it is in one, and which of the project's. */
export function LineWho({ project, name }: { project?: LineProject; name: string }): React.JSX.Element {
  const colour = drawnProjectColour(project?.color ?? 'transparent', useProjectColours());
  return (
    <>
      {project && <span aria-hidden className="ny-dot" data-needs-colour={project.color} style={{ background: colour }} />}
      {project && (
        <span className="ny-project" data-needs-project>
          {project.name}
        </span>
      )}
      <span className="ny-session" data-needs-session>
        {name}
      </span>
    </>
  );
}

/** One thing that waits, whatever kind it is: whose, what, the way there, and a body that opens under it. */
function NeedsLine(props: {
  id: string;
  project?: LineProject;
  /** which of the project's, or whose if it is in none */
  name: string;
  /** both, in words */
  who: string;
  want: string;
  open: boolean;
  onToggle: () => void;
  /** the way to it, on the line whether that is open or not */
  action: { words: string; label: string; run: () => void };
  children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { project, open } = props;
  const bodyId = React.useId();
  const item = React.useRef<HTMLLIElement | null>(null);
  const all = t('needsYouBlock.line', { who: props.who, want: props.want });
  const says = all.length > LABEL_MAX ? clipCodeUnits(all, LABEL_MAX) + '…' : all;
  // what the user opened is in view, buttons and all, if it fits
  React.useEffect(() => {
    if (open) item.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  return (
    <li ref={item} className="ny-item" data-needs-line={props.id} data-open={open || undefined}>
      {/* the mouse's convenience, as on the list's rows: the button in it is the control.
          The second click of a double click does not close what the first one opened */}
      <div className="ny-line" title={says} onClick={(e) => e.detail < 2 && props.onToggle()}>
        <button
          type="button"
          className="ny-who"
          data-needs-toggle
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          aria-label={says}
        >
          <LineWho project={project} name={props.name} />
        </button>
        <button
          type="button"
          className="ny-open"
          data-needs-open-session
          aria-label={props.action.label}
          onClick={(e) => {
            e.stopPropagation();
            props.action.run();
          }}
        >
          {props.action.words}
        </button>
        <span className="ny-want" data-needs-want aria-hidden>
          {props.want}
        </span>
      </div>
      {open && (
        <div id={bodyId} className="ny-body" role="group" aria-label={says}>
          {props.children}
        </div>
      )}
    </li>
  );
}

/** What is asked, and the answers to it. Mounted when its line is opened. */
function RequestBody({ line, onSay }: { line: NeedsYouLine; onSay: (words: string) => void }): React.JSX.Element {
  const { t } = useTranslation();
  const { request } = line;
  const { requestId } = request;
  const body = React.useRef<HTMLDivElement | null>(null);
  const armed = useArmed(requestId);
  const [sent, setSent] = React.useState(false);
  React.useEffect(() => {
    if (!sent) return;
    // the answer never landed: the buttons come back rather than stay dead
    const timer = setTimeout(() => setSent(false), REARM_CEILING_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  // ── is the control where it was ───────────────────────────────────────────
  const places = React.useRef(new MovedUnder()).current;
  const [still, setStill] = React.useState(true);
  const look = (own?: boolean): void => {
    if (!body.current) return;
    const controls = [...body.current.querySelectorAll(CONTROLS)];
    places.look(controls, own);
    setStill(controls.every((el) => places.steady(el)));
  };
  React.useEffect(() => {
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, []);
  const ready = armed && !sent;
  /** Does this press count? One that does not is stopped here, so that nothing is half chosen either. */
  const press = (e: React.SyntheticEvent, control: Element, typed: boolean): void => {
    // the window that shows the whole request is drawn from here, but is not in here
    if (!body.current?.contains(control)) return;
    look();
    if (ready && (typed || places.steady(control))) {
      // what this press itself moves is where the user expects it
      setTimeout(() => look(true), 0);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const answer: DecideHeld = (decision, _all, updatedInput) => {
    if (sent) return;
    setSent(true);
    void answerHeld(window.switchboard?.sessions, requestId, decision, undefined, updatedInput).then((got) => {
      if (got === 'sent') return;
      const who = whoOf(t, line);
      if (got === 'gone') return onSay(t('workerAsks.late', { who }));
      setSent(false);
      onSay(t('workerAsks.unsure', { who }));
    });
  };

  // by the request, not by its input: the panel starts over on a new array
  const questions = React.useMemo(
    () => (request.tool === ASK_USER_QUESTION_TOOL ? parseAskUserQuestion(request.input) : null),
    [requestId]
  );
  return (
    <div
      ref={body}
      data-needs-request={requestId}
      // would a press count now?
      data-armed={ready && still}
      onClickCapture={(e) => {
        const at = e.target as Element;
        if (!isField(at)) press(e, at.closest(CONTROLS) ?? at, false);
      }}
      onKeyDownCapture={(e) => {
        const at = e.target as Element;
        const typed = isField(at);
        if (typed ? e.key === 'Enter' && !e.shiftKey : e.key === 'Enter' || e.key === ' ') press(e, at, typed);
      }}
    >
      {questions ? (
        <QuestionPanel
          requestId={requestId}
          questions={questions}
          input={request.input}
          queued={0}
          onDecide={answer}
          quiet
        />
      ) : (
        <Approval request={request} onAnswer={answer} />
      )}
    </div>
  );
}

function Approval({
  request,
  onAnswer,
}: {
  request: PermissionRequestDto;
  onAnswer: (decision: 'allow' | 'deny') => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { tool, input, reason } = request;
  const card = React.useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = React.useState(true);
  const look = (): boolean => {
    const all = !card.current || allInSight(card.current, card.current.closest('[data-needs-you-list]'));
    setSeen(all);
    return all;
  };
  // before the first paint, and then at intervals: the list is scrolled, the column is dragged
  React.useLayoutEffect(() => void look());
  React.useEffect(() => {
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, []);
  // the plain panes, not the diff editor, which has no room in here
  const leftOut = React.useMemo(() => previewLeavesOut(tool, input, false), [tool, input]);
  // a comment in a plan is drawn nowhere
  const unseen = tool === EXIT_PLAN_MODE_TOOL && String(input.plan).includes('<!--');
  const held = !seen || unseen || leftOut.length > 0;

  const [reading, setReading] = React.useState<Reading | null>(null);
  const stopReading = React.useCallback(() => setReading(null), []);
  const whyId = React.useId();
  const named = headingKey(input);
  const title = tool === EXIT_PLAN_MODE_TOOL ? t('approval.planTitle') : t('approval.title', { tool });
  return (
    <div ref={card} className="ny-approval" data-needs-approval={tool}>
      {/* the line above cuts a long name, and for a tool of an MCP server the name is what is allowed */}
      <strong className="ny-title" data-approval-name>
        {title}
      </strong>
      {tool !== EXIT_PLAN_MODE_TOOL && named !== null && named !== 'command' && (
        <div className="ny-names" data-approval-argument>
          {argumentSummary(input)}
        </div>
      )}
      {reason && <div data-approval-reason>{reason}</div>}
      <ApprovalPreview input={input} tool={tool} />
      <div className="ny-actions">
        <button
          type="button"
          data-needs-allow
          data-primary
          aria-disabled={held || undefined}
          aria-describedby={held ? whyId : undefined}
          onClick={() => {
            // the room can have gone since the last look
            if (look() && !held) onAnswer('allow');
          }}
        >
          {t('approval.allow')}
        </button>
        <button type="button" data-needs-deny onClick={() => onAnswer('deny')}>
          {t('approval.deny')}
        </button>
      </div>
      {/* under the buttons, so that no button moves when it comes or goes */}
      {held && (
        <div className="ny-held" data-needs-held>
          <span id={whyId}>
            {leftOut.length > 0 ? t('approval.leftOut', { fields: leftOut.join(', ') }) : t('approval.beyond')}
          </span>{' '}
          <ReadAllButton onRead={(doc) => setReading({ id: request.requestId, doc })} />
        </div>
      )}
      {reading && (
        <ApprovalReader
          doc={reading.doc}
          id={reading.id}
          title={title}
          input={input}
          reason={reason}
          onClose={stopReading}
          onAnswer={(decision) => {
            stopReading();
            onAnswer(decision);
          }}
        />
      )}
    </div>
  );
}
