// "Sessions started by sessions" (#1800): how many sessions one session may
// have started and still running. 0 turns it off. Main's number, read and
// written by the section itself, like `PromptSuggestionsSection`.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_MAX_STARTED, MAX_STARTED_LIMIT, maxStartedOf } from '../../../../shared/started-sessions';
import { SettingItem } from './controls';

interface StartedApi {
  getMaxStarted?: () => Promise<number>;
  setMaxStarted?: (n: number) => Promise<number>;
}

function api(): StartedApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: StartedApi } } }).window?.switchboard?.settings;
}

const CHOICES = Array.from({ length: MAX_STARTED_LIMIT + 1 }, (_v, i) => i);

export function StartedSessionsSection(): React.JSX.Element {
  const { t } = useTranslation();
  const [max, setMax] = React.useState<number | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getMaxStarted;
    if (typeof read !== 'function') {
      setMax(DEFAULT_MAX_STARTED);
      return;
    }
    void read()
      .then((value) => {
        if (alive) setMax(maxStartedOf(value));
      })
      .catch(() => {
        if (alive) setMax(DEFAULT_MAX_STARTED);
      });
    return () => {
      alive = false;
    };
  }, []);
  const choose = (next: number): void => {
    const before = max;
    setMax(next);
    void api()
      ?.setMaxStarted?.(next)
      // what main now holds, so a refused write shows the truth
      .then((now) => setMax(maxStartedOf(now)))
      .catch(() => setMax(before));
  };
  return (
    <SettingItem item="started-sessions" label={t('started.settings.title')} blurb={t('started.settings.body')}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span>{t('started.settings.label')}</span>
        <select
          data-settings-field="maxStarted"
          aria-label={t('started.settings.label')}
          value={max ?? DEFAULT_MAX_STARTED}
          disabled={max === null}
          onChange={(e) => choose(Number(e.currentTarget.value))}
          style={{ fontSize: 12 }}
        >
          {CHOICES.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? t('started.settings.off') : String(n)}
            </option>
          ))}
        </select>
      </label>
      <div style={{ color: 'var(--muted)', fontSize: 11, marginBlockStart: 4 }}>{t('started.settings.hint')}</div>
    </SettingItem>
  );
}
