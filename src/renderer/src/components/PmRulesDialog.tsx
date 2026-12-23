// "Edit PM rules…" on a project's menu (issue 2145): the project's own additions
// for its PM sessions, kept in a file in the repository.
//
// THE FILE IS THE TRUTH and can change at any time, with a pull or in an
// editor. So this follows the rule of the playbook's editor (`PmTextEditor`):
// main is told what the user had been shown with every write, writes nothing
// when the file says something else by then, and this asks which to keep. What
// was not saved is kept while the app runs.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { pmDefaults, samePmText, type PmSettings, type PmTextOpenIn } from '../../../shared/pm';
import {
  ITEM_SLOT,
  START_TEMPLATE,
  rulesProblems,
  type CommandField,
  type PmRulesFile,
  type ProjectRules,
} from '../../../shared/pm-rules';
import { announce } from '../lib/live-region';
import { ask, pmApi } from '../lib/pm-settings';
import { rulesApi, rulesLockWords, rulesProblemWords } from '../lib/pm-rules';
import { ProjectDialogFrame, dialogButton, dialogField, dialogLabel, primaryButton } from './ProjectDialogFrame';
import { FileClash, longTextStyle } from './settings/pm/text-file';

interface Draft {
  /** the file's text when the typing started */
  seen: string;
  rules: ProjectRules;
}
const drafts = new Map<string, Draft>();

/** Tests only: a module variable outlives the test that set it. */
export function resetRulesDraftsForTests(): void {
  drafts.clear();
}

const same = (a: ProjectRules, b: ProjectRules): boolean => JSON.stringify(a) === JSON.stringify(b);
const hint: React.CSSProperties = { fontSize: 11, color: 'var(--muted)' };
const bad: React.CSSProperties = { fontSize: 11.5, color: 'var(--status-crashed-ink)' };
const column: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4, minWidth: 0 };

type Said = 'reading' | 'unread' | 'failed' | 'changed' | 'no-editor' | 'no-file';

export function PmRulesDialog(props: { projectId: string; onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const { projectId } = props;
  const [file, setFile] = React.useState<PmRulesFile | null>(null);
  const [settings, setSettings] = React.useState<PmSettings>(pmDefaults);
  const [draft, setDraftState] = React.useState<Draft | undefined>(() => drafts.get(projectId));
  const [said, setSaid] = React.useState<Said | null>('reading');
  const [busy, setBusy] = React.useState(false);
  const statusId = React.useId();
  const setDraft = (next: Draft | undefined): void => {
    if (next) drafts.set(projectId, next);
    else drafts.delete(projectId);
    setDraftState(next);
  };

  React.useEffect(() => {
    let live = true;
    void Promise.all([ask(() => rulesApi()?.getRules?.(projectId)), ask(() => pmApi()?.getSettings?.())]).then(([got, s]) => {
      if (!live) return;
      if (s) setSettings(s);
      if (got) setFile(got);
      setSaid(got ? null : 'unread');
    });
    return () => {
      live = false;
    };
  }, [projectId]);

  const locked = !file || file.lock !== undefined;
  const shown = (!locked && draft?.rules) || file?.rules;
  const unsaved = !locked && draft !== undefined && !same(draft.rules, file.rules);
  const clash = unsaved && !samePmText(draft.seen, file.text);
  // what is typed here and cannot be saved; what the FILE has wrong is `file.problems`
  const wrong = unsaved ? rulesProblems(draft.rules) : [];
  const ready = unsaved && !clash && wrong.length === 0 && !busy;

  const set = <K extends keyof ProjectRules>(key: K, value: ProjectRules[K]): void => {
    if (locked || !shown) return;
    setSaid(null);
    const rules = { ...shown, [key]: value };
    setDraft(same(rules, file.rules) ? undefined : { seen: draft?.seen ?? file.text, rules });
  };

  const save = async (seen: string): Promise<void> => {
    if (!draft || busy) return;
    setBusy(true);
    const got = await ask(() => rulesApi()?.setRules?.(projectId, draft.rules, seen));
    setBusy(false);
    if (got) setFile(got.file);
    if (!got?.saved) return setSaid(got?.changed ? 'changed' : 'failed');
    setDraft(undefined);
    announce(t('pmRules.said.saved'));
    props.onClose();
  };
  const open = async (where: PmTextOpenIn): Promise<void> => {
    const got = await ask(() => rulesApi()?.openRules?.(projectId, where));
    setSaid(got === 'opened' ? null : got === 'no-editor' ? 'no-editor' : 'no-file');
  };

  const command = (field: CommandField, hintKey: string): React.JSX.Element => (
    <label style={column}>
      <span style={dialogLabel}>{t(`pmRules.field.${field}`)}</span>
      <input
        type="text"
        data-pm-rule={field}
        {...(field === 'startCommand' ? { 'data-autofocus': true } : {})}
        spellCheck={false}
        disabled={busy}
        readOnly={locked}
        value={shown?.[field] ?? ''}
        placeholder={t(`pmRules.example.${field}`)}
        onChange={(e) => set(field, e.target.value)}
        style={{ ...dialogField, fontFamily: 'var(--font-mono)' }}
      />
      <span style={hint}>{t(hintKey, { slot: ITEM_SLOT })}</span>
    </label>
  );
  const long = (field: 'playbook' | 'workerBrief'): React.JSX.Element => (
    <label style={column}>
      <span style={dialogLabel}>{t(`pmRules.field.${field}`)}</span>
      <textarea
        data-pm-rule={field}
        rows={6}
        spellCheck={false}
        disabled={busy}
        readOnly={locked}
        value={shown?.[field] ?? ''}
        onChange={(e) => set(field, e.target.value)}
        style={longTextStyle}
      />
      <span style={hint}>{t(`pmRules.hint.${field}`)}</span>
    </label>
  );

  const names = settings.stageTemplates.map((x) => x.name);
  const template = shown?.template ?? '';
  const known = names.find((n) => n.toLowerCase() === template.toLowerCase());
  const words =
    said === 'changed' && clash ? '' : said ? t(`pmRules.said.${said}`) : unsaved && !clash ? t('pmRules.said.unsaved') : '';
  return (
    <ProjectDialogFrame
      testId="pm-rules-dialog"
      title={t('pmRules.title', { project: file?.projectName ?? '' })}
      blurb={t('pmRules.blurb')}
      width={620}
      busy={busy}
      onCancel={props.onClose}
      onAccept={() => {
        if (ready) void save(draft.seen);
      }}
      note={
        <span id={statusId} role="status" data-pm-rules-said={said ?? ''}>
          {words}
        </span>
      }
      buttons={
        <>
          <button type="button" data-pm-rules-open disabled={!file?.exists || busy} onClick={() => void open('editor')} style={dialogButton}>
            {t('pmSettings.text.open')}
          </button>
          <button type="button" data-pm-rules-close disabled={busy} onClick={props.onClose} style={dialogButton}>
            {t('pmRules.close')}
          </button>
          <button
            type="button"
            data-pm-rules-save
            disabled={!ready}
            aria-describedby={statusId}
            onClick={() => draft && void save(draft.seen)}
            style={primaryButton(ready)}
          >
            {t('pmRules.save')}
          </button>
        </>
      }
    >
      {file && (
        <span data-pm-rules-path style={{ ...hint, fontFamily: 'var(--font-mono)', overflowWrap: 'anywhere' }}>
          {file.exists ? file.path : t('pmRules.notYet', { path: file.path })}
        </span>
      )}
      {file?.lock && (
        <div role="alert" data-pm-rules-lock={file.lock} style={bad}>
          {rulesLockWords(t, file.lock)}
        </div>
      )}
      {file && file.problems.length > 0 && (
        <div role="alert" data-pm-rules-problems style={bad}>
          {t('pmRules.notUsed')}
          <ul style={{ margin: '2px 0 0', paddingInlineStart: 18 }}>
            {file.problems.slice(0, 10).map((p, i) => (
              <li key={i}>{rulesProblemWords(t, p)}</li>
            ))}
          </ul>
        </div>
      )}
      {clash && (
        <FileClash
          keepDisabled={busy || wrong.length > 0}
          useDisabled={busy}
          onKeep={() => void save(file.text)}
          onUse={() => {
            setDraft(undefined);
            setSaid(null);
          }}
        />
      )}
      {command('startCommand', 'pmRules.hint.startCommand')}
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12 }}>
        <input
          type="checkbox"
          data-pm-rule="ownBranch"
          disabled={busy || locked}
          checked={shown?.ownBranch ?? false}
          onChange={(e) => set('ownBranch', e.target.checked)}
        />
        <span style={column}>
          {t('pmRules.field.ownBranch')}
          <span style={hint}>{t('pmRules.hint.ownBranch')}</span>
        </span>
      </label>
      <label style={column}>
        <span style={dialogLabel}>{t('pmRules.field.template')}</span>
        <select
          data-pm-rule="template"
          disabled={busy || locked}
          value={known ?? template}
          onChange={(e) => set('template', e.target.value)}
          style={dialogField}
        >
          <option value="">{t('pmRules.templateDefault', { name: START_TEMPLATE })}</option>
          {template !== '' && !known && <option value={template}>{t('pmRules.templateGone', { name: template })}</option>}
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {command('finishCommand', 'pmRules.hint.finishCommand')}
      {command('wrapUpCommand', 'pmRules.hint.wrapUpCommand')}
      {long('playbook')}
      {long('workerBrief')}
      {wrong.length > 0 && (
        <ul role="alert" data-pm-rules-wrong style={{ ...bad, margin: 0, paddingInlineStart: 18 }}>
          {wrong.map((p, i) => (
            <li key={i}>{rulesProblemWords(t, p)}</li>
          ))}
        </ul>
      )}
    </ProjectDialogFrame>
  );
}
