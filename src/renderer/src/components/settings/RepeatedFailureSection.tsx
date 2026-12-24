// Settings ▸ Notifications ▸ A session going in circles (#1668): the switch
// and the count for the quiet Events item that says a working session keeps
// hitting the same failure. On, at 8, by default.
//
// MAIN'S SETTING: main runs the detector, so main holds the value, and the
// section shows what main answered. Until it has, both controls are disabled
// rather than showing a guess a click could act on. A failed write puts back
// what was held.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  REPEATED_FAILURE_CHOICES,
  REPEATED_FAILURE_DEFAULTS,
  REPEATED_FAILURE_WINDOW_MINUTES,
  repeatedFailureSettingsOf,
  type RepeatedFailureSettings,
} from '../../../../shared/repeated-failure';
import { answered } from '../../../../shared/ipc/refusal';
import { SettingCheckbox, SettingItem, SettingPart } from './controls';

interface RepeatedFailureApi {
  getRepeatedFailure?: () => Promise<RepeatedFailureSettings>;
  setRepeatedFailure?: (next: Partial<RepeatedFailureSettings>) => Promise<RepeatedFailureSettings>;
}

function api(): RepeatedFailureApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: RepeatedFailureApi } } }).window?.switchboard
    ?.settings;
}

export function RepeatedFailureSection(): React.JSX.Element {
  const { t } = useTranslation();
  // null until main has answered
  const [held, setHeld] = React.useState<RepeatedFailureSettings | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getRepeatedFailure;
    // no bridge: main's defaults
    if (typeof read !== 'function') {
      setHeld({ ...REPEATED_FAILURE_DEFAULTS });
      return;
    }
    void read()
      .then((raw) => {
        if (!alive) return;
        // `answered` first (#650): a refusal RESOLVES, and must not read as settings
        const s = answered(raw);
        setHeld(s ? repeatedFailureSettingsOf(s) : { ...REPEATED_FAILURE_DEFAULTS });
      })
      .catch(() => {
        if (alive) setHeld({ ...REPEATED_FAILURE_DEFAULTS });
      });
    return () => {
      alive = false;
    };
  }, []);

  const save = (next: Partial<RepeatedFailureSettings>): void => {
    const before = held;
    if (!before) return;
    setHeld(repeatedFailureSettingsOf(next, before));
    const write = api()?.setRepeatedFailure;
    if (typeof write !== 'function') return;
    void write(next)
      // what main now holds, so a refused write shows the truth
      .then((raw) => {
        const now = answered(raw);
        setHeld(now ? repeatedFailureSettingsOf(now) : before);
      })
      .catch(() => setHeld(before));
  };

  return (
    <SettingItem
      item="repeated-failure"
      label={t('events.looping.settings.title')}
      about={`${t('events.looping.settings.check')}. ${t('events.looping.settings.note')}`}
    >
      <SettingCheckbox
        field="repeatedFailure"
        checked={held?.on === true}
        disabled={held === null}
        onChange={(on) => save({ on })}
      >
        {t('events.looping.settings.check')}
      </SettingCheckbox>
      <SettingPart part="repeated-failure-times" label={t('events.looping.settings.timesLabel')} style={{ justifySelf: 'start' }}>
        <select
          data-settings-field="repeatedFailureTimes"
          aria-label={t('events.looping.settings.timesLabel')}
          value={String(held?.times ?? REPEATED_FAILURE_DEFAULTS.times)}
          disabled={held === null || !held.on}
          onChange={(e) => save({ times: Number(e.currentTarget.value) })}
          style={{ fontSize: 11.5 }}
        >
          {REPEATED_FAILURE_CHOICES.map((n) => (
            <option key={n} value={String(n)}>
              {t('events.looping.settings.times', { count: n, minutes: REPEATED_FAILURE_WINDOW_MINUTES })}
            </option>
          ))}
        </select>
      </SettingPart>
      <span style={{ fontSize: 11, color: 'var(--muted)', maxInlineSize: '46em' }}>
        {t('events.looping.settings.note')}
      </span>
    </SettingItem>
  );
}
