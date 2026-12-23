// The playbook or the worker brief on the PM sessions page (issue 2143): the
// whole Markdown file in a text box.
//
// THIS ONE HAS A SAVE. Everything else on the page is stored as you change it;
// a long text stored on every key would hand a half-written instruction to a
// job that starts meanwhile. What you have not saved is kept while the app
// runs, so closing Settings does not throw it away.
//
// THE FILE CAN CHANGE OUTSIDE THE APP at any time. Main is told what you had
// been shown (`seen`) with every write, and writes nothing when the file says
// something else by then; this asks which of the two texts to keep.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { PM_TEXT_MAX, samePmText, type PmText, type PmTextKey, type PmTextOpenIn, type PmTextSave } from '../../../../../shared/pm';
import { normalizeNewlines } from '../../../../../shared/sibling-message';
import { nativeConfirm } from '../../../lib/native-dialog';
import { ask, pmApi } from '../../../lib/pm-settings';
import { SettingItem, SettingsButton } from '../controls';
import { pmNoteStyle, pmProblemStyle } from './PmItem';

interface Draft {
  /** what the file said when the typing started */
  seen: string;
  text: string;
}
const drafts = new Map<PmTextKey, Draft>();

/** Tests only: a module variable outlives the test that set it. */
export function resetPmDraftsForTests(): void {
  drafts.clear();
}

type Said = 'saved' | 'reset' | 'failed' | 'changed' | 'no-editor' | 'no-file';

export function PmTextEditor(props: {
  k: PmTextKey;
  label: string;
  blurb: string;
  /** what the file says; null until it has been read */
  file: PmText | null;
  /** main's word on what the file says now */
  onFile: (file: PmText) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { k, file, label } = props;
  const [typed, setDraftState] = React.useState<Draft | undefined>(() => drafts.get(k));
  const [said, setSaid] = React.useState<Said | null>(null);
  const [busy, setBusy] = React.useState(false);
  const setDraft = (next: Draft | undefined): void => {
    if (next) drafts.set(k, next);
    else drafts.delete(k);
    setDraftState(next);
  };

  // only a last newline more than what you were shown is nothing to keep once
  // the file has moved on
  const draft =
    typed && file && samePmText(typed.text, typed.seen) && !samePmText(typed.seen, file.text) ? undefined : typed;
  const shown = draft?.text ?? (file ? normalizeNewlines(file.text) : '');
  const unsaved = file !== null && draft !== undefined && !samePmText(draft.text, file.text);
  const clash = unsaved && !samePmText(draft.seen, file.text);
  const over = shown.length - PM_TEXT_MAX;
  const locked = file === null || file.problem !== undefined;
  // with both texts to choose from on screen, "this is what it says now" is not true of the box
  const words = said === 'changed' && clash ? null : said;

  const type = (text: string): void => {
    if (!file) return;
    setSaid(null);
    const seen = draft?.seen ?? file.text;
    setDraft(text === normalizeNewlines(seen) ? undefined : { seen, text });
  };

  const write = async (call: () => Promise<PmTextSave | null> | undefined, done: 'saved' | 'reset'): Promise<void> => {
    setBusy(true);
    const got = await ask(call);
    setBusy(false);
    if (got) props.onFile(got.text);
    if (!got?.saved) {
      setSaid(got?.changed ? 'changed' : 'failed');
      return;
    }
    // typed on while it was being written: still unsaved, but from the new text
    const now = drafts.get(k);
    setDraft(now && now.text !== draft?.text ? { seen: got.text.text, text: now.text } : undefined);
    setSaid(done);
  };
  const save = (seen: string): void => {
    if (draft) void write(() => pmApi()?.setText?.(k, draft.text, seen), 'saved');
  };
  const reset = (): void => {
    if (!file || !nativeConfirm(t('pmSettings.text.confirmReset', { name: label }))) return;
    void write(() => pmApi()?.resetText?.(k, file.text), 'reset');
  };
  const open = async (where: PmTextOpenIn): Promise<void> => {
    const got = await ask(() => pmApi()?.openText?.(k, where));
    setSaid(got === 'opened' ? null : got === 'no-editor' ? 'no-editor' : 'no-file');
  };

  const state = file === null ? null : unsaved ? 'unsaved' : file.builtIn ? 'builtIn' : 'changed';
  return (
    <SettingItem item={`pm-${k}`} label={label} unlabelled>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span data-select="none" style={{ fontSize: 12, fontWeight: 600 }}>{label}</span>
        {state && (
          <span
            data-pm-text-state={state}
            style={{
              fontSize: 10.5,
              border: `1px solid ${state === 'builtIn' ? 'var(--border)' : 'var(--link)'}`,
              color: state === 'builtIn' ? 'var(--muted)' : 'var(--link)',
              borderRadius: 10,
              padding: '0 7px',
            }}
          >
            {t(`pmSettings.text.state.${state}`)}
          </span>
        )}
      </div>
      <span style={pmNoteStyle}>{props.blurb}</span>
      <textarea
        data-pm-text={k}
        aria-label={label}
        value={shown}
        readOnly={locked}
        rows={14}
        spellCheck={false}
        onChange={(e) => type(e.currentTarget.value)}
        style={{
          background: 'var(--panel2)',
          color: 'var(--text)',
          border: '1px solid var(--control-edge)',
          borderRadius: 4,
          padding: '6px 8px',
          fontSize: 12,
          lineHeight: 1.45,
          fontFamily: 'var(--font-mono)',
          resize: 'vertical',
          minInlineSize: 0,
        }}
      />
      {file?.problem && (
        <span role="alert" data-pm-text-problem={file.problem} style={pmProblemStyle}>
          {t(`pmSettings.text.problem.${file.problem}`, { max: PM_TEXT_MAX })}
        </span>
      )}
      {over > 0 && (
        <span role="alert" data-pm-text-over style={pmProblemStyle}>
          {t('pmSettings.text.over', { count: over, max: PM_TEXT_MAX })}
        </span>
      )}
      {clash && (
        <div
          role="alert"
          data-pm-text-clash
          style={{ display: 'grid', gap: 6, border: '1px solid var(--status-crashed-ink)', borderRadius: 6, padding: '8px 10px' }}
        >
          <span style={{ fontSize: 11.5 }}>{t('pmSettings.text.clash')}</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <SettingsButton disabled={busy || locked || over > 0} onClick={() => save(file.text)}>
              {t('pmSettings.text.keepMine')}
            </SettingsButton>
            <SettingsButton
              disabled={busy}
              onClick={() => {
                setDraft(undefined);
                setSaid(null);
              }}
            >
              {t('pmSettings.text.useFile')}
            </SettingsButton>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <SettingsButton
          label={t('pmSettings.text.saveOf', { name: label })}
          disabled={!unsaved || clash || locked || busy || over > 0}
          onClick={() => save(draft?.seen ?? '')}
        >
          {t('pmSettings.text.save')}
        </SettingsButton>
        <SettingsButton
          label={t('pmSettings.resetOne', { reset: t('pmSettings.text.reset'), name: label })}
          disabled={file === null || busy || file.problem === 'unreadable' || (file.builtIn && !unsaved && !file.problem)}
          onClick={reset}
        >
          {t('pmSettings.text.reset')}
        </SettingsButton>
        <SettingsButton label={t('pmSettings.text.openOf', { name: label })} disabled={file === null} onClick={() => void open('editor')}>
          {t('pmSettings.text.open')}
        </SettingsButton>
        <SettingsButton label={t('pmSettings.text.folderOf', { name: label })} disabled={file === null} onClick={() => void open('folder')}>
          {t('pmSettings.text.folder')}
        </SettingsButton>
        <span role="status" data-pm-text-said={words ?? ''} style={{ fontSize: 11, color: 'var(--muted)' }}>
          {words ? t(`pmSettings.text.said.${words}`) : ''}
        </span>
      </div>
      {file && (
        <span data-pm-text-path style={{ ...pmNoteStyle, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>
          {file.path}
        </span>
      )}
    </SettingItem>
  );
}
