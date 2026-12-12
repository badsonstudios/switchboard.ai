// Settings ▸ Sessions ▸ Remote Control for every session (#1847): whether each
// Claude session is made reachable from the user's Claude account the moment
// it starts, instead of by a click per session (#1782).
//
// MAIN'S SWITCH, like "Suggest my next prompt" beside it: main is what turns
// Remote Control on as a session starts (`sessions/remote-control-auto.ts`).
// Read on mount; the box shows what main answered, and is disabled until it
// has.
//
// THE BLURB SAYS WHAT IT MEANS, because this is the one setting that makes
// sessions reachable from outside this computer: who can reach them, that the
// phone badge shows which ones, and what switching it off does and does not do.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingCheckbox, SettingItem } from './controls';

interface RemoteControlAutoApi {
  getRemoteControlAuto?: () => Promise<boolean>;
  setRemoteControlAuto?: (on: boolean) => Promise<boolean>;
}

function api(): RemoteControlAutoApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: RemoteControlAutoApi } } }).window
    ?.switchboard?.settings;
}

export function RemoteControlAutoSection(): React.JSX.Element {
  const { t } = useTranslation();
  // null until main has answered: disabled rather than a guess a click acts on
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getRemoteControlAuto;
    // no bridge: shown on and usable, which is main's default too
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
      ?.setRemoteControlAuto?.(next)
      .then((now) => setOn(now === true))
      .catch(() => setOn(!next));
  };
  return (
    <SettingItem
      item="remote-control-auto"
      label={t('remoteControlAuto.title')}
      blurb={t('remoteControlAuto.blurb')}
    >
      <SettingCheckbox
        field="remoteControlAuto"
        checked={on === true}
        disabled={on === null}
        onChange={flip}
      >
        {t('remoteControlAuto.toggle')}
      </SettingCheckbox>
    </SettingItem>
  );
}
