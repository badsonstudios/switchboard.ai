// Settings ▸ Sessions ▸ Suggest my next prompt (#1635): the switch for the
// AI's suggested next prompt, the dimmed text in an empty prompt box.
//
// MAIN'S SWITCH, like the waiting notes (`NotePlacementSection`): main is what
// asks each new session for suggestions and what keeps them. Read on mount;
// the box shows what main answered, and is disabled until it has.
//
// THE BLURB SAYS WHAT IT COSTS, and that is the point of it. Each suggestion
// is a separate request Claude Code makes after a reply, counted against the
// plan like any other (`spike/findings/1635-prompt-suggestions.md`), on every
// turn of every session. And switching off cannot stop a session that is
// already open from making them (CLI 2.1.337 acknowledges the pause and keeps
// going), so the blurb says that too rather than promising more than it does.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingCheckbox, SettingItem } from './controls';

interface PromptSuggestionsApi {
  getPromptSuggestions?: () => Promise<boolean>;
  setPromptSuggestions?: (on: boolean) => Promise<boolean>;
}

function api(): PromptSuggestionsApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: PromptSuggestionsApi } } }).window
    ?.switchboard?.settings;
}

export function PromptSuggestionsSection(): React.JSX.Element {
  const { t } = useTranslation();
  // null until main has answered: disabled rather than a guess a click acts on
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getPromptSuggestions;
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
      ?.setPromptSuggestions?.(next)
      .then((now) => setOn(now === true))
      .catch(() => setOn(!next));
  };
  return (
    <SettingItem
      item="prompt-suggestions"
      label={t('promptSuggestions.title')}
      blurb={t('promptSuggestions.blurb')}
    >
      <SettingCheckbox
        field="promptSuggestions"
        checked={on === true}
        disabled={on === null}
        onChange={flip}
      >
        {t('promptSuggestions.toggle')}
      </SettingCheckbox>
    </SettingItem>
  );
}
