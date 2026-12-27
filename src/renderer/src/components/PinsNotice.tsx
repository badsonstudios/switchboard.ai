// The one-time notice after the update that gave a pin its new meaning (issue
// 2253): the sessions that were pinned already are on screen in every project
// from now on, and this says how many. It stays until it is read, a restart
// included, and never comes back.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useUpgradeSummary } from '../lib/upgrade-summary';
import { pinsNoticeRead, usePinsNotice } from '../lib/pinned-cards';

const bar: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '4px 12px',
  // the roster's guard (always-visible-notices.test.ts)
  flexShrink: 0,
  background: 'var(--panel2)',
  borderBlockEnd: '1px solid var(--border)',
  color: 'var(--text)',
  fontFamily: 'var(--font-ui)',
  fontSize: 12,
  padding: '6px 12px',
};

export function PinsNotice(): React.JSX.Element {
  const { t } = useTranslation();
  const pins = usePinsNotice();
  // the summary of the upgrade says it, among the rest (issue 2260)
  const count = useUpgradeSummary()?.counts.pinned ? 0 : pins;
  return (
    // always there, so that what it comes to say is read out (WorkspaceNoticeBanner)
    <div role="status" data-testid="pins-notice" style={count > 0 ? bar : undefined}>
      {count > 0 && (
        <>
          <span style={{ flex: '1 1 240px' }}>{t('pinnedCards.notice', { count })}</span>
          <button
            type="button"
            data-testid="pins-notice-read"
            onClick={pinsNoticeRead}
            style={{
              background: 'transparent',
              color: 'var(--text)',
              border: '1px solid var(--control-edge)',
              borderRadius: 'var(--radius-chip)',
              padding: '2px 10px',
              cursor: 'pointer',
              fontSize: 11,
              fontFamily: 'var(--font-ui)',
              flexShrink: 0,
            }}
          >
            {t('events.gotIt')}
          </button>
        </>
      )}
    </div>
  );
}
