// Settings ▸ Sessions ▸ "Sessions started by sessions" (#1800): whether a
// session may start other sessions and hand each one a task.
//
// A SWITCH, NOT A COUNT (issue 1922): this was a number, how many one session
// could have running (default 4, highest 12, 0 = off). Dan removed the count:
// the user decides whether sessions may start sessions, not how many.
//
// MAIN'S SWITCH, like "Remote Control for every session" beside it: main is
// what `start_session` asks. Read on mount; the box shows what main answered,
// and is disabled until it has.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingCheckbox, SettingItem } from './controls';

interface StartedApi {
  getStartedSessionsOn?: () => Promise<boolean>;
  setStartedSessionsOn?: (on: boolean) => Promise<boolean>;
}

function api(): StartedApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: StartedApi } } }).window?.switchboard?.settings;
}

export function StartedSessionsSection(): React.JSX.Element {
  const { t } = useTranslation();
  // null until main has answered: disabled rather than a guess a click acts on
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getStartedSessionsOn;
    // no bridge: shown on and usable, which is main's default too
    if (typeof read !== 'function') {
      setOn(true);
      return;
    }
    void read()
      .then((value) => {
        if (alive) setOn(value !== false);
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
      ?.setStartedSessionsOn?.(next)
      // what main now holds, so a refused write shows the truth
      .then((now) => setOn(now !== false))
      .catch(() => setOn(!next));
  };
  return (
    <SettingItem item="started-sessions" label={t('started.settings.title')} blurb={t('started.settings.body')}>
      <SettingCheckbox field="startedSessionsOn" checked={on === true} disabled={on === null} onChange={flip}>
        {t('started.settings.toggle')}
      </SettingCheckbox>
      <div style={{ color: 'var(--muted)', fontSize: 11, marginBlockStart: 4 }}>{t('started.settings.hint')}</div>
    </SettingItem>
  );
}
