// The app's own news, over the workspace (issue 2334): what is about no one
// session, or about one whose card cannot say it. They were the notices of the
// Events panel, which was closed most of the time.
//
//   * an update is installed, or still on offer after its window was closed;
//   * a monitor that had popped-out sessions on it is back;
//   * a dispatch was lost before it started: its card is gone with it;
//   * a card is in another conversation, until that card has been on screen,
//     and again when it is closed before the user has said "Got it";
//   * what quiet hours held back, once they are over;
//   * a problem report was taken back while it was being sent (issue 2448).
//
// One strip of rows. Each row has a live region of its own that is always
// there, so that what it comes to say is read out, and only that
// (`PinsNotice`). Main window only, like the banners above it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { HistoryRepairNotice } from '../../../shared/history-repair';
import type { QuietState } from '../../../shared/quiet-hours';
import type { LostDispatch } from '../lib/layout';
import { historyRepairRead, useHistoryRepairs, useUnmetHistoryRepairs } from '../lib/history-repairs';
import { useMissedDigest } from '../lib/missed-digest';
import { eventKindKey } from '../lib/rail-view';
import { openSessionLink } from '../lib/session-link';
import { sessionStore } from '../store/session-store';

/** One lost dispatch, in words (#1417): what its saved facts name, and nothing invented. */
export function lostDispatchLine(t: TFunction, d: LostDispatch): string {
  if (d.aiName && d.fromName) return t('events.lostDispatch.full', { ai: d.aiName, from: d.fromName });
  if (d.aiName) return t('events.lostDispatch.toAi', { ai: d.aiName });
  if (d.fromName) return t('events.lostDispatch.fromSender', { from: d.fromName });
  return t('events.lostDispatch.bare');
}

/** What the app did to a card's conversation, the same sentence here and on the card. */
export function historyRepairLine(t: TFunction, n: HistoryRepairNotice): string {
  return n.kind === 'adopted'
    ? t('events.historyAdopted', { card: n.cardTitle })
    : t('events.historyCeded', { card: n.cardTitle, kept: n.keptByTitle ?? '' });
}

/** "14:03:10", with the day in front when it was not today. */
function heldAt(at: number, earlierDay: boolean): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString();
  return earlierDay ? `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}` : time;
}

const stripStyle: React.CSSProperties = {
  // the roster's guard (always-visible-notices.test.ts)
  flexShrink: 0,
  // several at once must not push the workspace out of a small window
  maxBlockSize: '38vh',
  overflowY: 'auto',
};
const rowStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '4px 12px',
  background: 'var(--panel2)',
  borderBlockEnd: '1px solid var(--border)',
  color: 'var(--text)',
  fontFamily: 'var(--font-ui)',
  fontSize: 12,
  padding: '6px 12px',
};
const words: React.CSSProperties = { flex: '1 1 240px', minInlineSize: 0, overflowWrap: 'anywhere' };

function NoticeButton(props: {
  onClick: () => void;
  primary?: boolean;
  label?: string;
  handle: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="notice-btn"
      data-shell-notice-button={props.handle}
      aria-label={props.label}
      onClick={props.onClick}
      style={{
        background: props.primary ? 'var(--btn-primary-bg)' : 'transparent',
        color: props.primary ? 'var(--btn-primary-text)' : 'var(--text)',
        border: '1px solid var(--control-edge)',
        borderRadius: 'var(--radius-chip)',
        padding: '2px 10px',
        cursor: 'pointer',
        fontSize: 11,
        fontFamily: 'var(--font-ui)',
        flexShrink: 0,
      }}
    >
      {props.children}
    </button>
  );
}

export interface ShellNoticesProps {
  updateNotice: { kind: 'installed' | 'available'; version: string } | null;
  onUpdateNow: () => void;
  onUpdateRead: () => void;
  reconnectOffer: boolean;
  onRestoreLayout: () => void;
  onDismissOffer: () => void;
  lostDispatches: readonly LostDispatch[];
  onLostDispatchRead: (cardId: string) => void;
  /** the quiet hours as Settings last had them */
  quiet: QuietState | null;
  /** a problem report that was taken back, or null */
  reportTakenBack: 'not-sent' | 'maybe-sent' | null;
  onReportTakenBackRead: () => void;
}

export function ShellNotices(props: ShellNoticesProps): React.JSX.Element {
  const { t } = useTranslation();
  const { digest, clear } = useMissedDigest(props.quiet);
  // a card that is closed can neither say it nor be opened
  const sessions = React.useSyncExternalStore(
    (l) => sessionStore.subscribe(l),
    () => sessionStore.getState().sessions
  );
  const unmet = useUnmetHistoryRepairs();
  const repairs = useHistoryRepairs().filter((n) => unmet.includes(n) || !sessions.some((s) => s.id === n.cardId));
  const update = props.updateNotice;
  return (
    <div data-testid="shell-notices" style={stripStyle}>
      <div role="status">
        {props.reportTakenBack && (
          <div data-shell-notice="report-taken-back" style={rowStyle}>
            <span style={words}>
              {t(props.reportTakenBack === 'not-sent' ? 'report.takenBack' : 'report.takenBackMaybeSent')}
            </span>
            <NoticeButton handle="report-taken-back-read" onClick={props.onReportTakenBackRead}>
              {t('events.gotIt')}
            </NoticeButton>
          </div>
        )}
      </div>
      <div role="status">
        {update && (
          <div data-shell-notice={`update-${update.kind}`} style={rowStyle}>
            <span style={words}>
              {t(update.kind === 'installed' ? 'events.updateInstalled' : 'events.updateAvailable', {
                version: update.version,
              })}
            </span>
            {update.kind === 'available' && (
              <NoticeButton primary handle="update" onClick={props.onUpdateNow}>
                {t('events.updateNow')}
              </NoticeButton>
            )}
            <NoticeButton handle="update-read" onClick={props.onUpdateRead}>
              {t(update.kind === 'installed' ? 'events.gotIt' : 'events.notNow')}
            </NoticeButton>
          </div>
        )}
      </div>
      <div role="status">
        {props.reconnectOffer && (
          <div data-shell-notice="reconnect" style={rowStyle}>
            <span style={words}>{t('events.reconnectOffer')}</span>
            <NoticeButton primary handle="restore" onClick={props.onRestoreLayout}>
              {t('events.restore')}
            </NoticeButton>
            <NoticeButton handle="restore-no" onClick={props.onDismissOffer}>
              {t('events.notNow')}
            </NoticeButton>
          </div>
        )}
      </div>
      <div role="status">
        {props.lostDispatches.map((d) => {
          const line = lostDispatchLine(t, d);
          return (
            <div key={d.cardId} data-shell-notice="lost-dispatch" data-lost-dispatch={d.cardId} style={rowStyle}>
              <span style={words}>{line}</span>
              <NoticeButton
                handle="lost-dispatch-read"
                // named per row (§5.32): several would all be called "Got it"
                label={t('events.lostDispatch.dismiss', { line })}
                onClick={() => props.onLostDispatchRead(d.cardId)}
              >
                {t('events.gotIt')}
              </NoticeButton>
            </div>
          );
        })}
      </div>
      <div role="status">
        {repairs.map((n) => (
          <div key={n.id} data-shell-notice="history" data-history-repair={n.kind} style={rowStyle}>
            <span style={words}>{historyRepairLine(t, n)}</span>
            {sessions.some((s) => s.id === n.cardId) && (
              <NoticeButton
                handle="history-open"
                label={t('events.historyOpen', { card: n.cardTitle })}
                onClick={() => openSessionLink(n.cardId, 'notice')}
              >
                {t('events.dispatch.openReviewer')}
              </NoticeButton>
            )}
            <NoticeButton
              handle="history-read"
              label={t('events.historyDismiss', { card: n.cardTitle })}
              onClick={() => historyRepairRead(n.id)}
            >
              {t('events.gotIt')}
            </NoticeButton>
          </div>
        ))}
      </div>
      <div role="status">
        {digest.total > 0 && (
          <div data-shell-notice="digest" data-digest-total={digest.total} style={rowStyle}>
            <div style={words}>
              <span style={{ fontWeight: 600 }}>{t('events.digest.heading', { count: digest.total })}</span>
              {digest.sessions > 1 && (
                <span style={{ color: 'var(--muted)' }}> {t('events.digest.sessions', { count: digest.sessions })}</span>
              )}
              {digest.rows.map((r) => (
                <div key={r.id} data-digest-row={r.kind} style={{ fontSize: 11 }}>
                  <span style={{ color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
                    {heldAt(r.at, r.earlierDay)}
                  </span>{' '}
                  {/* the title as it was at the time (#482), never looked up now */}
                  {t('events.digest.row', { title: r.title, kind: t(eventKindKey(r.kind)) })}
                </div>
              ))}
              {digest.overflow > 0 && (
                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                  {t('events.digest.more', { count: digest.overflow })}
                </div>
              )}
            </div>
            <NoticeButton
              handle="digest-clear"
              // with the count: it takes the only record of a night nobody watched
              label={t('events.digest.clearLabel', { count: digest.total })}
              onClick={() => clear(digest.ids)}
            >
              {t('events.digest.clear')}
            </NoticeButton>
          </div>
        )}
      </div>
    </div>
  );
}
