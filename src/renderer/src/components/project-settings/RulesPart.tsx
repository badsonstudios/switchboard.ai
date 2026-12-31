// The Project rules part of Project settings (issues 2145, 2248): what this
// project does differently, kept in a file in the repository.
//
// THE FILE IS THE TRUTH and can change at any time, with a pull or in an
// editor. So this follows the rule of the playbook's editor (`PmTextEditor`):
// main is told what the user had been shown with every write, writes nothing
// when the file says something else by then, and this asks which to keep. What
// was not saved is kept while the app runs, unless the user cancels.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  MERGE_POLICIES,
  QA_MODES,
  QA_ROUNDS_MAX,
  defaultTemplateOf,
  pmDefaults,
  samePmText,
  type PmSettings,
  type PmTextOpenIn,
} from '../../../../shared/pm';
import { ITEM_SLOT, rulesProblems, type CommandField, type PmRulesFile, type ProjectRules } from '../../../../shared/pm-rules';
import { CLAUDE_AI_ID } from '../../../../shared/ais';
import { getAisState, subscribeAis } from '../../lib/ais-store';
import { workerAiNamed, workerAiNotes, workerAiOptions } from '../../lib/worker-ai-options';
import { ask, pmApi } from '../../lib/pm-settings';
import { rulesApi, rulesLockWords, rulesProblemWords } from '../../lib/pm-rules';
import { dialogButton, dialogField, dialogLabel } from '../ProjectDialogFrame';
import { FileClash, longTextStyle } from '../settings/pm/text-file';
import type { SettingsPart } from './part';

interface Draft {
  /** the file's text when the typing started */
  seen: string;
  rules: ProjectRules;
}
const drafts = new Map<string, Draft>();

/** Something was typed for this project that was not saved: the window opens where that is. */
export const hasRulesDraft = (projectId: string): boolean => drafts.has(projectId);

/** Tests only: a module variable outlives the test that set it. */
export function resetRulesDraftsForTests(): void {
  drafts.clear();
}

const same = (a: ProjectRules, b: ProjectRules): boolean => JSON.stringify(a) === JSON.stringify(b);
const hint: React.CSSProperties = { fontSize: 11, color: 'var(--muted)' };
const bad: React.CSSProperties = { fontSize: 11.5, color: 'var(--status-crashed-ink)' };
const column: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 4,
  minWidth: 0,
  alignContent: 'start',
};

type Said = 'reading' | 'unread' | 'failed' | 'changed' | 'no-editor' | 'no-file';

export interface RulesPart extends Omit<SettingsPart, 'save'> {
  /** `seen`: write over the file as it is now, which the user has been shown */
  save: (seen?: string) => Promise<boolean>;
  /** what was typed is given up */
  drop: () => void;
  openFile: React.ReactNode;
}

export function useRulesPart(props: {
  projectId: string;
  /** the template its last job had before the update (issue 2260): what counts while the rules name none */
  templateBefore?: string;
  /** the window is saving */
  busy: boolean;
  /** the user keeps their text over what the file says now */
  onKeep: (seen: string) => void;
}): RulesPart {
  const { t } = useTranslation();
  const { projectId, busy } = props;
  const [file, setFile] = React.useState<PmRulesFile | null>(null);
  const [settings, setSettings] = React.useState<PmSettings>(pmDefaults);
  const [draft, setDraftState] = React.useState<Draft | undefined>(() => drafts.get(projectId));
  const [said, setSaid] = React.useState<Said | null>('reading');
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
  // typed before, and still not in the file, also while that cannot be read or used
  const unsaved = draft !== undefined && (locked || !same(draft.rules, file.rules));
  const clash = !locked && unsaved && !samePmText(draft.seen, file.text);
  // what is typed here and cannot be saved; what the FILE has wrong is `file.problems`
  const wrong = !locked && unsaved ? rulesProblems(draft.rules) : [];

  const set = <K extends keyof ProjectRules>(key: K, value: ProjectRules[K]): void => {
    if (locked || !shown) return;
    setSaid(null);
    const rules = { ...shown, [key]: value };
    setDraft(same(rules, file.rules) ? undefined : { seen: draft?.seen ?? file.text, rules });
  };

  const save = async (seen?: string): Promise<boolean> => {
    if (!unsaved) return true;
    if (locked || wrong.length > 0 || (clash && seen === undefined)) return false;
    const got = await ask(() => rulesApi()?.setRules?.(projectId, draft.rules, seen ?? draft.seen));
    if (got) setFile(got.file);
    if (!got?.saved) {
      setSaid(got?.changed ? 'changed' : 'failed');
      return false;
    }
    setSaid(null);
    setDraft(undefined);
    return true;
  };
  const open = async (where: PmTextOpenIn): Promise<void> => {
    const got = await ask(() => rulesApi()?.openRules?.(projectId, where));
    setSaid(got === 'opened' ? null : got === 'no-editor' ? 'no-editor' : 'no-file');
  };

  const command = (field: CommandField): React.JSX.Element => (
    <label style={column}>
      <span style={dialogLabel}>{t(`pmRules.field.${field}`)}</span>
      <input
        type="text"
        data-pm-rule={field}
        spellCheck={false}
        disabled={busy}
        readOnly={locked}
        value={shown?.[field] ?? ''}
        placeholder={t(`pmRules.example.${field}`)}
        onChange={(e) => set(field, e.target.value)}
        style={{ ...dialogField, fontFamily: 'var(--font-mono)' }}
      />
      <span style={hint}>{t(`pmRules.hint.${field}`, { slot: ITEM_SLOT })}</span>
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
  /** One of a few things. The first says what counts while the project says nothing. */
  const pick = (
    field: 'template' | 'mergePolicy' | 'qaMode' | 'qaRounds' | 'workerAi',
    p: {
      value: string;
      nothing: { value: string; name: string };
      options: readonly { value: string; name: string; disabled?: boolean }[];
      onPick: (value: string) => void;
      note?: string;
    }
  ): React.JSX.Element => (
    <label style={column}>
      <span style={dialogLabel}>{t(`pmRules.field.${field}`)}</span>
      <select
        data-pm-rule={field}
        disabled={busy || locked}
        value={p.value}
        onChange={(e) => p.onPick(e.target.value)}
        style={dialogField}
      >
        <option value={p.nothing.value}>{p.nothing.name}</option>
        {p.options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.name}
          </option>
        ))}
      </select>
      {p.note && <span style={{ ...hint, whiteSpace: 'pre-line' }}>{p.note}</span>}
    </label>
  );

  const names = settings.stageTemplates.map((x) => x.name);
  const template = shown?.template ?? '';
  const known = names.find((n) => n.toLowerCase() === template.toLowerCase());
  const before = names.find((n) => n.toLowerCase() === props.templateBefore?.toLowerCase());
  const aiItems = React.useSyncExternalStore(subscribeAis, getAisState).items;
  const ais = workerAiOptions(t, aiItems);
  const ai = shown?.workerAi ?? '';
  const onAi = workerAiNamed(ais, ai);
  const aiInSettings = settings.worker.ai ?? CLAUDE_AI_ID;
  const fromSettings = (value: string): string => t('pmJob.fromSettings', { value });
  const byCommand = (shown?.startCommand.trim() ?? '') !== '';

  const body = (
    <>
      <span style={hint}>{t('pmRules.blurb')}</span>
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
          onKeep={() => props.onKeep(file.text)}
          onUse={() => {
            setDraft(undefined);
            setSaid(null);
          }}
        />
      )}
      {pick('template', {
        value: known ?? template,
        nothing: {
          value: '',
          name: before ? t('pmRules.templateBefore', { name: before }) : t('pmRules.templateDefault', { name: defaultTemplateOf(settings).name }),
        },
        options: [
          ...(template !== '' && !known ? [{ value: template, name: t('pmRules.templateGone', { name: template }) }] : []),
          ...names.map((n) => ({ value: n, name: n })),
        ],
        onPick: (v) => set('template', v),
        note: t('pmRules.hint.template'),
      })}
      {pick('mergePolicy', {
        value: shown?.mergePolicy ?? '',
        nothing: { value: '', name: fromSettings(t(`pmJob.merge.${settings.mergePolicy}`)) },
        options: [
          // an entry of its own, so that picking the one it stands for is a change, and is saved
          ...(shown?.mergePolicy === 'unread' ? [{ value: 'unread', name: t('pmRules.mergeUnread') }] : []),
          ...MERGE_POLICIES.map((v) => ({ value: v, name: t(`pmJob.merge.${v}`) })),
        ],
        onPick: (v) => set('mergePolicy', MERGE_POLICIES.find((x) => x === v) ?? ''),
        ...(byCommand ? { note: t('pmRules.hint.mergePolicy') } : {}),
      })}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
        {pick('qaMode', {
          value: shown?.qaMode ?? '',
          nothing: { value: '', name: fromSettings(t(`pmJob.qa.${settings.qa.mode}`)) },
          options: QA_MODES.map((v) => ({ value: v, name: t(`pmJob.qa.${v}`) })),
          onPick: (v) => set('qaMode', QA_MODES.find((x) => x === v) ?? ''),
          ...(byCommand ? { note: t('pmRules.hint.qaMode') } : {}),
        })}
        {pick('qaRounds', {
          value: String(shown?.qaRounds ?? 0),
          nothing: { value: '0', name: fromSettings(String(settings.qa.maxRounds)) },
          options: Array.from({ length: QA_ROUNDS_MAX }, (_, i) => ({ value: String(i + 1), name: String(i + 1) })),
          onPick: (v) => set('qaRounds', Number(v)),
        })}
      </div>
      {/* nothing to choose from, and nothing chosen: no menu (issue 2344) */}
      {(ais.length > 1 || ai !== '') &&
        pick('workerAi', {
          value: onAi?.name ?? ai,
          nothing: { value: '', name: fromSettings(ais.find((o) => o.id === aiInSettings)?.name ?? aiInSettings) },
          options: [
            ...(ai !== '' && !onAi ? [{ value: ai, name: t('workerAi.gone', { ai }) }] : []),
            ...ais.map((o) => ({ value: o.name, name: o.name, disabled: o.why !== undefined && o !== onAi })),
          ],
          onPick: (v) => set('workerAi', v),
          // what it means, and what is in the way of one that was named and is not here
          note: [
            ...(ai !== '' && !onAi && aiItems ? [t('pmRules.hint.workerAiGone', { ai })] : []),
            ...(byCommand && (onAi?.id ?? (ai || aiInSettings)) !== CLAUDE_AI_ID ? [t('pmRules.hint.workerAiCommand')] : []),
            ...workerAiNotes(t, ais),
          ].join('\n'),
        })}
      {command('startCommand')}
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
      {command('finishCommand')}
      {command('wrapUpCommand')}
      {long('playbook')}
      {long('workerBrief')}
      {wrong.length > 0 && (
        <ul role="alert" data-pm-rules-wrong style={{ ...bad, margin: 0, paddingInlineStart: 18 }}>
          {wrong.map((p, i) => (
            <li key={i}>{rulesProblemWords(t, p)}</li>
          ))}
        </ul>
      )}
    </>
  );

  const held = locked && unsaved && said !== 'reading';
  const words = [
    said && !(said === 'changed' && clash) ? t(`pmRules.said.${said}`) : '',
    held ? t('pmRules.said.held') : !said && unsaved && !clash ? t('pmRules.said.unsaved') : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    body,
    note: (
      <span role="status" data-pm-rules-said={said ?? ''}>
        {words}
      </span>
    ),
    unsaved,
    save,
    drop: () => setDraft(undefined),
    openFile: (
      <button type="button" data-pm-rules-open disabled={!file?.exists || busy} onClick={() => void open('editor')} style={dialogButton}>
        {t('pmSettings.text.open')}
      </button>
    ),
  };
}
