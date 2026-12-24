// Settings ▸ Notifications ▸ Keep the computer awake (#1670): the ONE switch
// for keep-awake, its status-bar indicator and its battery warning. On by
// default (Dan, 2026-12-14).
//
// MAIN'S SWITCH: main holds the OS request, so the box shows what main
// answered and is disabled until it has, like Remote Control's.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingCheckbox, SettingItem } from './controls';

interface KeepAwakeApi {
  getKeepAwake?: () => Promise<boolean>;
  setKeepAwake?: (on: boolean) => Promise<boolean>;
}

function api(): KeepAwakeApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: KeepAwakeApi } } }).window?.switchboard?.settings;
}

export function KeepAwakeSection(): React.JSX.Element {
  const { t } = useTranslation();
  // null until main has answered: disabled rather than a guess a click acts on
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getKeepAwake;
    // no bridge: shown on, which is main's default too
    if (typeof read !== 'function') {
      setOn(true);
      return;
    }
    void read()
      .then((value) => {
        if (alive) setOn(value === true);
      })
      .catch(() => {
        if (alive) setOn(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  const flip = (next: boolean): void => {
    setOn(next);
    void api()
      ?.setKeepAwake?.(next)
      .then((now) => setOn(now === true))
      .catch(() => setOn(!next));
  };
  return (
    <SettingItem item="keep-awake" label={t('keepAwake.title')} about={t('keepAwake.note')} unlabelled>
      <SettingCheckbox field="keepAwake" checked={on === true} disabled={on === null} onChange={flip}>
        {t('keepAwake.check')}
      </SettingCheckbox>
      <span style={{ fontSize: 11, color: 'var(--muted)', maxInlineSize: '46em' }}>{t('keepAwake.note')}</span>
    </SettingItem>
  );
}
