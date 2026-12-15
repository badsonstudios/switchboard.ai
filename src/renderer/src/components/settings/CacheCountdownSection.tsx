// Settings ▸ Sessions ▸ Prompt cache countdown (#1613).
//
// Off, a small clock with the details on hover, or always visible on the
// session card. Off by default. The mode lives in `lib/cache-countdown-pref`
// (the workspace `ui` blob), so this section only draws it and writes a choice
// through; every card follows at once.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CACHE_COUNTDOWN_MODES,
  cacheCountdownModeOf,
  setCacheCountdownMode,
  useCacheCountdownMode,
} from '../../lib/cache-countdown-pref';
import { SettingItem } from './controls';

export function CacheCountdownSection(): React.JSX.Element {
  const { t } = useTranslation();
  const mode = useCacheCountdownMode();
  return (
    <SettingItem
      item="cache-countdown"
      label={t('cacheCountdown.settingTitle')}
      blurb={t('cacheCountdown.settingBlurb')}
    >
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span>{t('cacheCountdown.settingLabel')}</span>
        <select
          data-settings-field="cacheCountdown"
          aria-label={t('cacheCountdown.settingTitle')}
          value={mode}
          onChange={(e) => setCacheCountdownMode(cacheCountdownModeOf(e.currentTarget.value))}
          style={{ fontSize: 12 }}
        >
          {CACHE_COUNTDOWN_MODES.map((m) => (
            <option key={m} value={m}>
              {t(`cacheCountdown.${m}`)}
            </option>
          ))}
        </select>
      </label>
    </SettingItem>
  );
}
