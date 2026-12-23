// Settings > PM sessions, the window's half (issue 2143): what main holds, and
// what it said to a change. Every control on the page goes through here, so
// "refused, and the old value kept" is one rule and not fourteen.
//
// NOT OPTIMISTIC: a control shows what main answered, never what was asked for.
// Fail-open: with no bridge, or a call that fails, the page stays up, its
// controls are disabled or keep their value, and it says so.
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import {
  PM_SETTINGS_DEFAULTS,
  resetStageTemplates,
  type PmSettings,
  type PmSettingsKey,
  type PmSettingsSave,
  type PmText,
  type PmTextKey,
  type PmTextOpenIn,
  type PmTextOpened,
  type PmTextSave,
} from '../../../shared/pm';

/** The part of `window.switchboard.pm` this page uses; any of it may be missing. */
export interface PmSettingsApi {
  getSettings?: () => Promise<PmSettings>;
  setSettings?: (patch: Partial<PmSettings>) => Promise<PmSettingsSave>;
  resetSettings?: (keys?: PmSettingsKey[]) => Promise<PmSettings>;
  onSettingsChanged?: (cb: (settings: PmSettings) => void) => () => void;
  getTexts?: () => Promise<PmText[]>;
  setText?: (key: PmTextKey, text: string, seen?: string) => Promise<PmTextSave | null>;
  resetText?: (key: PmTextKey, seen?: string) => Promise<PmTextSave | null>;
  openText?: (key: PmTextKey, where: PmTextOpenIn) => Promise<PmTextOpened>;
}

export function pmApi(): PmSettingsApi | undefined {
  return (globalThis as { window?: { switchboard?: { pm?: PmSettingsApi } } }).window?.switchboard?.pm;
}

/** Why a control still shows its old value. */
export type PmNotSaved = 'refused' | 'failed';

export interface PmSettingsState {
  /** null until main has answered: the controls are then disabled */
  settings: PmSettings | null;
  /** main could not be read the last time it was asked */
  unreadable: boolean;
  /** the last change to each setting that did not take */
  notSaved: Partial<Record<PmSettingsKey, PmNotSaved>>;
  /**
   * Store one setting; answers what is held for it now. Of a setting made of
   * parts, give ONLY the part that changed: the others are as they were drawn,
   * and a change to one of them may still be on its way to main.
   */
  save: <K extends PmSettingsKey>(key: K, value: Partial<PmSettings[K]>) => Promise<PmSettings[K] | undefined>;
  reset: (key: PmSettingsKey) => Promise<void>;
}

/**
 * @param shown read again each time the page comes into view: it is mounted the
 * whole time Settings is open, on whichever tab.
 */
export function usePmSettings(shown: boolean): PmSettingsState {
  const [settings, setSettings] = React.useState<PmSettings | null>(null);
  const [unreadable, setUnreadable] = React.useState(false);
  const [notSaved, setNotSaved] = React.useState<PmSettingsState['notSaved']>({});

  React.useEffect(() => {
    if (!shown) return;
    let alive = true;
    void (async () => {
      const got = await ask(() => pmApi()?.getSettings?.());
      if (!alive) return;
      if (got) setSettings(got);
      setUnreadable(!got);
    })();
    return () => {
      alive = false;
    };
  }, [shown]);

  React.useEffect(() => {
    return pmApi()?.onSettingsChanged?.((next) => setSettings(next));
  }, []);

  const note = React.useCallback((key: PmSettingsKey, what: PmNotSaved | undefined): void => {
    setNotSaved((was) => {
      const next = { ...was };
      if (what) next[key] = what;
      else delete next[key];
      return next;
    });
  }, []);

  const save = React.useCallback(
    async <K extends PmSettingsKey>(key: K, value: Partial<PmSettings[K]>): Promise<PmSettings[K] | undefined> => {
      const got = await ask(() => pmApi()?.setSettings?.({ [key]: value }));
      if (!got) {
        note(key, 'failed');
        return undefined;
      }
      setSettings(got.settings);
      note(key, got.refused.includes(key) ? 'refused' : undefined);
      return got.settings[key];
    },
    [note]
  );

  const reset = React.useCallback(
    async (key: PmSettingsKey): Promise<void> => {
      const got = await ask(() => pmApi()?.resetSettings?.([key]));
      if (got) setSettings(got);
      note(key, got ? undefined : 'failed');
    },
    [note]
  );

  return { settings, unreadable, notSaved, save, reset };
}

/** One call to main: its answer, or undefined when it refused, threw or is not there. */
export async function ask<T>(call: () => Promise<T> | undefined): Promise<Exclude<T, null> | undefined> {
  try {
    const got = await call();
    return (answered(got) ?? undefined) as Exclude<T, null> | undefined;
  } catch {
    return undefined;
  }
}

/** Would Reset change nothing? For the templates it keeps the user's own, so they do not count. */
export function isPmDefault(settings: PmSettings, key: PmSettingsKey): boolean {
  const back = key === 'stageTemplates' ? resetStageTemplates(settings.stageTemplates) : PM_SETTINGS_DEFAULTS[key];
  return JSON.stringify(settings[key]) === JSON.stringify(back);
}
