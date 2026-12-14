// The keep-awake indicator in the status bar (#1670): a small cup while
// switchboard is keeping the computer awake, with a tooltip naming the
// sessions responsible. Nothing at all when it is not.
//
// QUIET ON PURPOSE: muted ink, no animation, no words on the bar (the bar is
// one nowrap row and already crowded on a 1008-wide window). The words are in
// the tooltip and the accessible name.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { getKeepAwake, subscribeKeepAwake } from '../lib/keep-awake';

export function KeepAwakeIndicator(): React.JSX.Element | null {
  const { t } = useTranslation();
  const state = React.useSyncExternalStore(subscribeKeepAwake, getKeepAwake);
  if (!state.active) return null;
  const tip = t('keepAwake.tooltip', { count: state.sessions.length, list: state.sessions.join(', ') });
  return (
    <span
      data-testid="status-keep-awake"
      role="img"
      aria-label={tip}
      title={tip}
      style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--muted)', flexShrink: 0 }}
    >
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <path d="M2.5 6h9v4a3.5 3.5 0 0 1-3.5 3.5h-2A3.5 3.5 0 0 1 2.5 10z" strokeLinejoin="round" />
        <path d="M11.5 7.5h1a1.75 1.75 0 0 1 0 3.5h-1" />
        <path d="M5 2v2M8 1.5v2.5" strokeLinecap="round" />
      </svg>
    </span>
  );
}
