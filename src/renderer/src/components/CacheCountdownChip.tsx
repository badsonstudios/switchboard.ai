// The session card's prompt-cache countdown (#1613): "cache warm · 3m", then a
// neutral "cache cold" once the time has passed. Information, not an alarm: no
// colour but the muted ink, no notification, nothing that moves but the number.
//
// OFF BY DEFAULT (Settings ▸ Sessions ▸ Prompt cache countdown). With it Off,
// or on a session whose process has exited, this renders nothing and
// subscribes to nothing. With no fact from main (no cache touched yet, another
// AI, a compaction, an odd timestamp) it renders nothing too: the rule is
// "show nothing rather than a wrong warm".
//
// Its own file and one mount line in the card, beside the card's other
// readouts; it shrinks before they do on a narrow card.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useCacheCountdownMode, type CacheCountdownMode } from '../lib/cache-countdown-pref';
import { usePromptCacheFact } from '../lib/prompt-cache-facts';
import {
  cacheReadout,
  nextChangeAt,
  promptCacheClock,
  readoutKey,
  type PromptCacheClock,
} from '../lib/prompt-cache-clock';

export function CacheCountdownChip(props: {
  sessionId: string;
  /** false once the session's process has exited: then nothing shows */
  running: boolean;
  /** tests inject a clock with fake timers */
  clock?: PromptCacheClock;
}): React.JSX.Element | null {
  const mode = useCacheCountdownMode();
  if (mode === 'off' || !props.running) return null;
  return <Readout sessionId={props.sessionId} mode={mode} clock={props.clock ?? promptCacheClock} />;
}

function Readout(props: {
  sessionId: string;
  mode: Exclude<CacheCountdownMode, 'off'>;
  clock: PromptCacheClock;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { clock } = props;
  const fact = usePromptCacheFact(props.sessionId);
  // one shared clock: this card is woken only when ITS label can change
  const subscribe = React.useCallback(
    (fn: () => void) => clock.watch((now) => nextChangeAt(fact, now), fn),
    [clock, fact]
  );
  // a string, so a wake that changes nothing re-renders nothing
  const key = React.useSyncExternalStore(subscribe, () => readoutKey(cacheReadout(fact, clock.now())));
  if (!key || !fact) return null;

  const cold = key === 'cold';
  const minutes = cold ? 0 : Number(key.split(':')[1]);
  const ttl = t(fact.ttl === '1h' ? 'cacheCountdown.ttl1h' : 'cacheCountdown.ttl5m');
  const time = new Date(fact.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const sentence = cold
    ? t('cacheCountdown.coldTitle', { time, ttl })
    : t('cacheCountdown.warmTitle', { minutes, time, ttl });
  const label = cold
    ? t('cacheCountdown.cold')
    : minutes === 0
      ? t('cacheCountdown.warmUnderMinute')
      : t('cacheCountdown.warm', { minutes });

  if (props.mode === 'tooltip') {
    return (
      <span
        data-testid="card-cache-countdown"
        data-state={cold ? 'cold' : 'warm'}
        role="img"
        aria-label={sentence}
        title={sentence}
        style={chipStyle}
      >
        <ClockGlyph />
      </span>
    );
  }
  return (
    <span data-testid="card-cache-countdown" data-state={cold ? 'cold' : 'warm'} title={sentence} style={chipStyle}>
      {label}
    </span>
  );
}

const chipStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  color: 'var(--muted)',
  fontSize: 10,
  fontFamily: 'var(--font-mono)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  minInlineSize: 0,
  // shrinks long before the branch name beside it does
  flex: '0 1000 auto',
};

function ClockGlyph(): React.JSX.Element {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      <circle cx="5" cy="5" r="4.25" fill="none" stroke="currentColor" strokeWidth="1" />
      <path d="M5 2.6V5l1.7 1.1" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}
