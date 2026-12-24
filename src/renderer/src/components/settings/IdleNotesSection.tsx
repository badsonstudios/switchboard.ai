// "Write a note when a session has been idle for [60] minutes" (#1618), in
// Settings ▸ Appearance ▸ Session notes, beside the waiting notes switch.
//
// MAIN'S SETTING, like the waiting notes: main runs the sweep, so main holds
// the value, and the section shows what main answered. Until main has
// answered, both controls are disabled rather than showing a guess a click
// could act on.
//
// A REFUSED OR FAILED READ IS SAID, not papered over (#1897). It used to show
// the defaults, which read as "this is your setting" and offered to save over
// whatever main really holds; now the controls stay disabled and a line says
// the read failed. A refused WRITE puts back what was held, as a failed one
// always did, instead of showing the defaults.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  IDLE_NOTE_DEFAULTS,
  IDLE_NOTE_MAX_MINUTES,
  IDLE_NOTE_MIN_MINUTES,
  idleNoteSettingsOf,
  type IdleNoteSettings,
} from '../../../../shared/session-note';
import { answered } from '../../../../shared/ipc/refusal';
import { SettingCheckbox, SettingItem, SettingPart } from './controls';

interface IdleNotesApi {
  getIdleNotes?: () => Promise<IdleNoteSettings>;
  setIdleNotes?: (next: Partial<IdleNoteSettings>) => Promise<IdleNoteSettings>;
}

function api(): IdleNotesApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: IdleNotesApi } } }).window?.switchboard?.settings;
}

export function IdleNotesSection(): React.JSX.Element {
  const { t } = useTranslation();
  const [held, setHeld] = React.useState<IdleNoteSettings | null>(null);
  // what is typed in the box, committed on Enter or leaving it
  const [draft, setDraft] = React.useState('');
  // main refused the read, or it failed: nothing to show, and the words say so
  const [readFailed, setReadFailed] = React.useState(false);
  const show = (s: IdleNoteSettings): void => {
    setHeld(s);
    setDraft(String(s.minutes));
  };
  React.useEffect(() => {
    let alive = true;
    const read = api()?.getIdleNotes;
    // no bridge: main's defaults, usable
    if (typeof read !== 'function') {
      show({ ...IDLE_NOTE_DEFAULTS });
      return;
    }
    void read()
      .then((raw) => {
        if (!alive) return;
        // `answered` first (#650): a refusal RESOLVES, and read as settings
        // it would have shown the defaults
        const s = answered(raw);
        if (s) show(idleNoteSettingsOf(s));
        else setReadFailed(true);
      })
      .catch(() => {
        if (alive) setReadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const save = (next: Partial<IdleNoteSettings>): void => {
    const before = held;
    if (!before) return;
    show(idleNoteSettingsOf(next, before));
    const write = api()?.setIdleNotes;
    if (typeof write !== 'function') return;
    void write(next)
      // what main now holds, so a refused or clamped write shows the truth
      .then((raw) => {
        const now = answered(raw);
        show(now ? idleNoteSettingsOf(now) : before);
      })
      .catch(() => show(before));
  };
  const commitMinutes = (): void => {
    if (!held) return;
    const n = Number(draft);
    // an unreadable entry goes back to what is held, rather than to a default
    if (draft.trim() === '' || !Number.isFinite(n)) {
      setDraft(String(held.minutes));
      return;
    }
    if (Math.round(n) === held.minutes) {
      setDraft(String(held.minutes));
      return;
    }
    save({ minutes: n });
  };

  return (
    <SettingItem item="idle-notes" label={t('notePlacement.idleTitle')} blurb={t('notePlacement.idleBlurb')}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
        <SettingCheckbox
          field="idleNotes"
          checked={held?.on === true}
          disabled={held === null}
          onChange={(on) => save({ on })}
        >
          {t('notePlacement.idleBefore')}
        </SettingCheckbox>
        <SettingPart part="idle-notes-minutes" label={t('notePlacement.idleMinutesLabel')}>
          <input
            type="number"
            data-settings-field="idleNoteMinutes"
            aria-label={t('notePlacement.idleMinutesLabel')}
            min={IDLE_NOTE_MIN_MINUTES}
            max={IDLE_NOTE_MAX_MINUTES}
            step={5}
            value={draft}
            disabled={held === null || !held.on}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onBlur={commitMinutes}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitMinutes();
            }}
            style={{ inlineSize: '5em', fontSize: 11.5 }}
          />
        </SettingPart>
        <span>{t('notePlacement.idleAfter')}</span>
      </div>
      {readFailed ? (
        <span role="alert" data-idle-notes-problem style={{ fontSize: 11, color: 'var(--status-crashed-ink)' }}>
          {t('notePlacement.idleReadFailed')}
        </span>
      ) : null}
    </SettingItem>
  );
}
