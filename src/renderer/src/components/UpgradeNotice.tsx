// What the update changed (issues 2260 and 2356): once, after it, until the user
// closes it; and again from the Help menu.
//
// A BLOCK IN THE COLUMN, like the notices above it, and not a dialog: it covers
// nothing, so a session that needs the user is still in sight beside it, and it
// takes the keyboard from nobody. A long one scrolls in itself.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { upgradeLines } from '../../../shared/upgrade';
import { closeUpgradeSummary, useUpgradeSummary } from '../lib/upgrade-summary';

const block: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  // the roster's guard (always-visible-notices.test.ts)
  flexShrink: 0,
  maxHeight: '38vh',
  background: 'var(--panel2)',
  borderBlockEnd: '1px solid var(--border)',
  color: 'var(--text)',
  fontFamily: 'var(--font-ui)',
  fontSize: 12,
  lineHeight: 1.5,
  padding: '8px 12px',
};

const path: React.CSSProperties = { fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere', userSelect: 'text' };

export function UpgradeNotice(): React.JSX.Element {
  const { t } = useTranslation();
  const summary = useUpgradeSummary();
  return (
    // always there, so that what it comes to say is read out (WorkspaceNoticeBanner)
    <div role="status" data-testid="upgrade-notice" style={summary ? block : undefined}>
      {summary && (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <strong style={{ flex: '1 1 auto' }}>{t(summary.from === '0.9.0' ? 'upgrade.titleBack' : 'upgrade.title')}</strong>
            <button
              type="button"
              data-testid="upgrade-notice-read"
              onClick={closeUpgradeSummary}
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
          </div>
          {/* focusable, so that the keyboard can scroll it; nothing puts the focus here */}
          <div data-testid="upgrade-notice-text" tabIndex={0} style={{ overflowY: 'auto', minHeight: 0 }}>
            <ul style={{ margin: 0, paddingInlineStart: 18 }}>
              {upgradeLines(summary).map(({ kind, count }) => (
                <li key={kind} data-upgrade-line={kind}>
                  {t(`upgrade.line.${kind}`, { count })}
                  {kind === 'products' && summary.products && <span style={path}> {summary.products}</span>}
                </li>
              ))}
            </ul>
            <p style={{ margin: '6px 0 0' }}>
              {t('upgrade.backup')} <span style={path}>{summary.backup}</span>
            </p>
            <p style={{ margin: '4px 0 0' }}>{t('upgrade.again')}</p>
          </div>
        </>
      )}
    </div>
  );
}
