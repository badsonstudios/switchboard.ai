// The card's usage-limit line (issue 1607): "Usage limit reached · resets
// 3:40 PM", and the one opt-in action, "Continue when it resets".
//
// WHAT IT SHOWS, AND WHEN. Only what the session's AI reported (main's
// `StreamPlanLimit`): the limit is reached, with a reset still ahead. No
// report, a report it cannot read, or a reset already past → nothing, and the
// card behaves as it always did (P6).
//
// WHAT THE ACTION DOES. It sends the USER'S OWN words, typed here, at the
// reset time. The box starts empty and Schedule stays disabled until they type
// something: Switchboard never puts words in their mouth. One per session;
// Cancel takes it back; anything sent to the session first cancels it. There
// is no setting, and nothing starts one but this button (Dan's decision).
//
// The timer is main's (`continue-at-reset.ts`), so a closed popout or a
// reloaded window cancels nothing; this component only draws it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CONTINUE_TEXT_MAX, type ContinueEnd, type PendingContinue, type PlanLimitReport } from '../../../shared/plan-limit';
import { asPendingContinue, asPlanLimitReport, limitReachedUntil, quoteForLine, resetWhen } from '../lib/plan-limit-view';
import { answered } from '../../../shared/ipc/refusal';

/** The card's live session; `ended` hides the whole thing (an exited session cancels its continue). */
export interface UsageLimitLineProps {
  sessionId: string;
  ended: boolean;
}

/** Re-render at `until` (or at most a minute from now), so a reset that passes clears the line. */
function useNowUntil(until: number | null): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    // past (or none): nothing more will change by the clock alone
    if (until === null || until <= now) return;
    const wait = Math.max(0, Math.min(until - Date.now(), 60_000)) + 50;
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [until, now]);
  return now;
}

function usePlanLimit(sessionId: string): PlanLimitReport | null {
  const [report, setReport] = React.useState<PlanLimitReport | null>(null);
  React.useEffect(() => {
    let alive = true;
    setReport(null);
    const api = window.switchboard.sessions;
    let pushed = false;
    const off = api.onPlanLimit?.((m) => {
      if (m.sessionId !== sessionId) return;
      pushed = true;
      setReport(asPlanLimitReport(m.report));
    });
    void api.currentPlanLimit?.(sessionId).then(
      (raw) => {
        // a push that landed first is newer than this pull
        if (alive && !pushed) setReport(asPlanLimitReport(answered(raw)));
      },
      () => undefined
    );
    return () => {
      alive = false;
      off?.();
    };
  }, [sessionId]);
  return report;
}

function usePendingContinue(sessionId: string): { pending: PendingContinue | null; lastEnd: ContinueEnd | null } {
  const [pending, setPending] = React.useState<PendingContinue | null>(null);
  const [lastEnd, setLastEnd] = React.useState<ContinueEnd | null>(null);
  React.useEffect(() => {
    let alive = true;
    setPending(null);
    setLastEnd(null);
    const api = window.switchboard.sessions;
    let pushed = false;
    const off = api.onContinueAtReset?.((c) => {
      if (c.sessionId !== sessionId) return;
      pushed = true;
      setPending(asPendingContinue(c.pending));
      setLastEnd(c.ended ?? null);
    });
    void api.currentContinueAtReset?.(sessionId).then(
      (raw) => {
        if (alive && !pushed) setPending(asPendingContinue(answered(raw)));
      },
      () => undefined
    );
    return () => {
      alive = false;
      off?.();
    };
  }, [sessionId]);
  return { pending, lastEnd };
}

const lineStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 6,
  paddingInline: 10,
  paddingBlock: 4,
  borderBlockEnd: '1px solid var(--border)',
  background: 'color-mix(in srgb, var(--status-waiting) 10%, var(--panel2))',
  fontSize: 11,
  fontFamily: 'var(--font-ui)',
  color: 'var(--text)',
};

const buttonStyle: React.CSSProperties = {
  background: 'transparent',
  // a fill-less button's edge is how you find it (#1209)
  border: '1px solid var(--control-edge)',
  borderRadius: 6,
  color: 'var(--text)',
  cursor: 'pointer',
  fontSize: 11,
  padding: '1px 8px',
};

export function UsageLimitLine({ sessionId, ended }: UsageLimitLineProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const report = usePlanLimit(sessionId);
  const { pending, lastEnd } = usePendingContinue(sessionId);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notSentSeen, setNotSentSeen] = React.useState(false);
  const firstReset = report?.state === 'reached' ? (report.resetsAt ?? null) : null;
  // the clock only WAKES the line; the time it reads is always now, so a line
  // coming back after a pending continue ends never compares against a stale minute
  const now = Math.max(useNowUntil(pending ? null : firstReset), Date.now());
  const resetsAt = limitReachedUntil(report, now);

  // Closing the box drops what was typed: it starts empty every time it opens
  const closeEditor = React.useCallback(() => {
    setEditing(false);
    setDraft('');
    setRefusal(null);
  }, []);
  // another live session (a restart) is a new card state
  React.useEffect(() => {
    closeEditor();
  }, [sessionId, closeEditor]);
  // a new end is news again
  React.useEffect(() => {
    setNotSentSeen(false);
  }, [lastEnd]);
  // the session moved on: nothing to edit any more
  React.useEffect(() => {
    if (resetsAt === null) closeEditor();
  }, [resetsAt, closeEditor]);

  if (ended) return null;

  if (pending) {
    return (
      <div data-testid="usage-limit-line" data-usage-limit="pending" style={lineStyle} title={t('planLimit.pendingHint')}>
        <span style={{ flex: '1 1 auto', minInlineSize: 0, overflowWrap: 'anywhere' }}>
          {t('planLimit.pending', { text: quoteForLine(pending.text), time: resetWhen(pending.resetsAt, Date.now()) })}
        </span>
        <button
          type="button"
          data-testid="usage-limit-cancel"
          style={buttonStyle}
          onClick={() => void window.switchboard.sessions.cancelContinueAtReset?.(sessionId)}
        >
          {t('planLimit.cancel')}
        </button>
      </div>
    );
  }

  if (lastEnd === 'not-sent' && !notSentSeen) {
    return (
      <div data-testid="usage-limit-line" data-usage-limit="not-sent" role="status" style={lineStyle}>
        <span style={{ flex: '1 1 auto', minInlineSize: 0 }}>{t('planLimit.notSent')}</span>
        <button type="button" style={buttonStyle} onClick={() => setNotSentSeen(true)}>
          {t('planLimit.dismiss')}
        </button>
      </div>
    );
  }

  if (resetsAt === null) return null;
  const time = resetWhen(resetsAt, now);

  const submit = async (): Promise<void> => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      // a refused call resolves an IpcRefusal (#346): laundered here, read as "unavailable"
      const r = answered(await window.switchboard.sessions.scheduleContinueAtReset?.(sessionId, draft));
      if (r?.ok === true) {
        closeEditor();
      } else {
        const reason = r?.ok === false && typeof r.reason === 'string' ? r.reason : 'unavailable';
        setRefusal(
          t(`planLimit.refused.${reason}`, { defaultValue: t('planLimit.refused.default'), max: CONTINUE_TEXT_MAX })
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="usage-limit-line" data-usage-limit="reached" style={lineStyle}>
      <span
        style={{ flex: '1 1 auto', minInlineSize: 0, fontWeight: 600 }}
        title={t('planLimit.reachedHint', { time })}
      >
        {t('planLimit.reached', { time })}
      </span>
      {!editing && (
        <button
          type="button"
          data-testid="usage-limit-continue"
          title={t('planLimit.continueHint')}
          style={buttonStyle}
          onClick={() => {
            setRefusal(null);
            setEditing(true);
          }}
        >
          {t('planLimit.continue')}
        </button>
      )}
      {editing && (
        <form
          style={{ flexBasis: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <textarea
            data-testid="usage-limit-text"
            aria-label={t('planLimit.textLabel')}
            placeholder={t('planLimit.placeholder')}
            autoFocus
            rows={2}
            maxLength={CONTINUE_TEXT_MAX}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                closeEditor();
              } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            style={{
              resize: 'vertical',
              fontFamily: 'var(--font-ui)',
              fontSize: 12,
              color: 'var(--text)',
              background: 'var(--panel)',
              border: '1px solid var(--control-edge)',
              borderRadius: 6,
              padding: '4px 6px',
            }}
          />
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="submit"
              data-testid="usage-limit-schedule"
              disabled={!draft.trim() || busy}
              // disabled steps back in the readable grey, never by fading (#1211)
              style={{ ...buttonStyle, color: !draft.trim() || busy ? 'var(--muted)' : 'var(--text)', cursor: !draft.trim() || busy ? 'default' : 'pointer' }}
            >
              {t('planLimit.schedule', { time })}
            </button>
            <button type="button" style={buttonStyle} onClick={closeEditor}>
              {t('planLimit.never')}
            </button>
            {refusal && (
              <span role="alert" style={{ color: 'var(--status-crashed-ink)' }}>
                {refusal}
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
