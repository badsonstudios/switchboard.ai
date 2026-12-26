// The job form (issue 2143, part B): what + PM and "Make this a PM session"
// open. What the job is, how its items are staged and how many run at once;
// everything else follows the project's rules, then Settings, unless it is
// chosen here, in a part that starts folded so the short form stays short.
//
// The same form shows a job that runs (`edit`, issue 2194; `PmJobEdit` has what
// is different about that): its text and its stages are there to read, and what
// can be changed is open.
//
// It draws and collects. `PmJobHost` owns when it is open, keeps the draft and
// talks to main.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CliModel } from '../../../shared/models';
import {
  AFTER_ENDING,
  AT_ONCE_MAX,
  AT_ONCE_MIN,
  JOB_TEXT_MAX,
  MERGE_POLICIES,
  QA_MODES,
  QA_ROUNDS_MAX,
  type AfterEnding,
  type JobOverrides,
  type MergePolicy,
  type ModelChoice,
  type PmSettings,
  type QaMode,
  type StageTemplate,
  type WorkerMode,
} from '../../../shared/pm';
import { COMMAND_MAX, projectChoices, type CommandField, type PmRulesFile } from '../../../shared/pm-rules';
import {
  draftAtOnce,
  draftCommand,
  draftTemplate,
  endingProblem,
  jobProblem,
  missingTemplate,
  withOverride,
  withCommand,
  type JobDraft,
} from '../lib/pm-job-draft';
import type { RuleDiffers } from '../lib/pm-job-edit';
import { modelLabel, unlistedModelLabel } from '../lib/model-choices';
import { rulesLockWords, rulesProblemWords } from '../lib/pm-rules';
import { NEW_SESSION_MODES } from '../lib/new-session-mode';
import { ProjectDialogFrame, dialogButton, dialogField, dialogLabel, primaryButton } from './ProjectDialogFrame';

/** What the form is for. */
export type PmJobTarget =
  /** `only`: the name of the one project it is for, which is then not a choice */
  | { kind: 'new'; only?: string }
  /** `make`: the session is not a PM session yet */
  | { kind: 'session'; title: string; make: boolean; running: boolean }
  /** a job that runs or is paused */
  | {
      kind: 'edit';
      title: string;
      /** the PM session is there to be told */
      running: boolean;
      template: StageTemplate;
      /** the job ended, or the PM role is off, while the form was open */
      over: boolean;
      /** the start command makes its own branch and worktree */
      ownBranch: boolean;
      onOwnBranch: (own: boolean) => void;
      /** where the project's rules have another command than the form */
      differs: readonly RuleDiffers[];
      onUseRule: (field: CommandField) => void;
      /** commands of the job that cannot be read any more, each with what is stored for it, as text */
      unread: Partial<Record<CommandField, string>>;
      onNone: (field: CommandField) => void;
    };

export interface PmJobFolder {
  path: string;
  name: string;
}

export interface PmJobDialogProps {
  target: PmJobTarget;
  /** where a new PM session can work: the projects, and a folder picked by hand */
  folders: readonly PmJobFolder[];
  onPickFolder: () => void;
  settings: PmSettings;
  /** what a running Claude session says it can run on; empty = nobody to ask */
  models: readonly CliModel[];
  /** the rules of the project it works in; absent = none, or not read yet */
  rules?: PmRulesFile;
  draft: JobDraft;
  onDraft: (next: JobDraft) => void;
  /** the text a new job starts with, for a user who has nothing to say yet */
  waitText: string;
  /** why the form came up with words already in it */
  note?: string;
  /** why the last try did not start */
  error?: string;
  busy: boolean;
  onStart: () => void;
  onCancel: () => void;
}

/** not '': that is a model or effort left at its own default */
const FROM_SETTINGS = ':settings';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const hint: React.CSSProperties = { fontSize: 11, color: 'var(--muted)' };
// `minmax(0, …)`: a select is as wide as its longest option, and a grid track
// left to itself grows to fit it, which pushed the form off its own side
const column: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 4,
  minWidth: 0,
  alignContent: 'start',
};
const pair = 'minmax(0, 1fr) minmax(0, 1fr)';

export function PmJobDialog(props: PmJobDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const { target, settings, draft, onDraft } = props;
  const isNew = target.kind === 'new';
  const only = target.kind === 'new' ? target.only : undefined;
  const edit = target.kind === 'edit' ? target : undefined;
  const o = draft.overrides;
  // open when there is something in it to see: a choice made earlier must not
  // be sent from behind a fold
  const [more, setMore] = React.useState(
    Object.keys(o).length > 0 || draft.finishCommand !== undefined || draft.wrapUpCommand !== undefined
  );
  const moreId = React.useId();
  const statusId = React.useId();
  const jobBox = React.useRef<HTMLTextAreaElement | null>(null);
  React.useLayoutEffect(() => {
    // the text it came with: typing replaces it, and leaving it alone is fine too
    if (isNew && draft.text === props.waitText) jobBox.current?.select();
  }, []);

  // a job that runs has its commands: what the rules say now is offered beside
  // them, and never stands in for one
  const rules = edit ? undefined : props.rules?.rules;
  const ownBranch = edit ? edit.ownBranch : rules?.ownBranch === true;
  const command = draftCommand(draft, rules);
  // what the job does when nothing is chosen here (issue 2248)
  const chosen = projectChoices(rules, settings, command !== '');
  const held = { ...settings, ...chosen };
  const rounds = (rules?.qaRounds ?? 0) || settings.qa.maxRounds;
  const template = edit ? edit.template : draftTemplate(draft, settings, rules);
  // its text is only shown, so nothing about it can be wrong here
  const problem = jobProblem(edit ? { ...draft, text: '-' } : draft, settings, isNew, rules);
  const ready = problem === null && !props.busy && !edit?.over;
  const start = (): void => {
    if (ready) props.onStart();
  };
  const set = <K extends keyof JobOverrides>(key: K, value: JobOverrides[K]): void =>
    onDraft(withOverride(draft, key, value));
  const fromSettings = (value: string): string => t('pmJob.fromSettings', { value });
  const fromProject = (value: string): string => t('pmJob.fromProject', { value });
  const noTemplate = edit ? undefined : missingTemplate(draft, settings, rules);

  // a blank job is not a mistake yet, so it is not said; the button is dimmed
  const said =
    props.error ??
    (problem === 'no-text' || problem === null
      ? undefined
      : problem === 'ending-command'
        ? rulesProblemWords(t, endingProblem(draft, rules)!)
        : t(`pmJob.problem.${problem}`, { min: AT_ONCE_MIN, max: AT_ONCE_MAX, limit: JOB_TEXT_MAX, commandMax: COMMAND_MAX }));

  /** A choice this job can make for itself, or leave to Settings. */
  const choice = <V extends string>(p: {
    name: string;
    label: string;
    value: V | undefined;
    held: string;
    options: readonly V[];
    word: (v: V) => string;
    onPick: (v: V | undefined) => void;
    /** there is nothing to choose: the first option says who decides */
    fixed?: boolean;
  }): React.JSX.Element => (
    <label style={column}>
      <span style={dialogLabel}>{p.label}</span>
      <select
        data-pm-job-choice={p.name}
        disabled={props.busy || p.fixed}
        value={p.fixed ? FROM_SETTINGS : (p.value ?? FROM_SETTINGS)}
        onChange={(e) => p.onPick(p.options.find((v) => v === e.target.value))}
        style={dialogField}
      >
        <option value={FROM_SETTINGS}>{p.held}</option>
        {p.options.map((v) => (
          <option key={v} value={v}>
            {p.word(v)}
          </option>
        ))}
      </select>
    </label>
  );

  /** The project's rules have another command than this job, which can take it. */
  const differs = (field: CommandField): React.JSX.Element | null => {
    const d = edit?.differs.find((x) => x.field === field);
    if (!d) return null;
    const words = d.onlyOwnBranch ? (ownBranch ? 'notOwn' : 'own') : 'other';
    return (
      <div data-pm-job-differs={field} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{t(`pmJob.edit.differs.${words}`, { command: d.command })}</span>
        <button
          type="button"
          data-pm-job-use-rule={field}
          disabled={props.busy}
          aria-label={t('pmJob.edit.useOf', { field: t(`pmRules.field.${field}`) })}
          onClick={() => edit?.onUseRule(field)}
          style={{ ...dialogButton, whiteSpace: 'nowrap' }}
        >
          {t('pmJob.edit.use')}
        </button>
      </div>
    );
  };

  /** The job's own command cannot be read, which its empty box does not say. */
  const unread = (field: CommandField): React.JSX.Element | null => {
    const stored = edit?.unread[field];
    if (stored === undefined) return null;
    return (
      <div
        data-pm-job-unread={field}
        style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--status-crashed-ink)' }}
      >
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {t(stored === '' ? 'pmJob.edit.unread.gone' : 'pmJob.edit.unread.stored', { stored })}
        </span>
        <button
          type="button"
          disabled={props.busy || edit?.over}
          aria-label={t('pmJob.edit.unread.noneOf', { field: t(`pmRules.field.${field}`) })}
          onClick={(e) => {
            // the button goes with the notice: the keyboard goes to the box it was about
            e.currentTarget.parentElement?.parentElement?.querySelector<HTMLInputElement>(`[data-pm-job-box="${field}"]`)?.focus();
            edit?.onNone(field);
          }}
          style={{ ...dialogButton, whiteSpace: 'nowrap' }}
        >
          {t('pmJob.edit.unread.none')}
        </button>
      </div>
    );
  };

  /** The finish or the wrap-up command, for this job only. */
  const ending = (field: 'finishCommand' | 'wrapUpCommand'): React.JSX.Element => {
    const now = draftCommand(draft, rules, field);
    const from = draft[field] === undefined ? 'project' : 'job';
    const box = (
      <label style={column}>
        <span style={dialogLabel}>{t(`pmRules.field.${field}`)}</span>
        <input
          type="text"
          data-pm-job-ending={field}
          data-pm-job-box={field}
          data-from={from}
          spellCheck={false}
          disabled={props.busy}
          value={draft[field] ?? rules?.[field] ?? ''}
          placeholder={t(edit?.unread[field] === undefined ? 'pmJob.ending.none' : 'pmJob.edit.unread.box')}
          onChange={(e) => onDraft(withCommand(draft, field, e.target.value, rules))}
          style={{ ...dialogField, fontFamily: 'var(--font-mono)' }}
        />
        <span style={hint}>
          {[now === '' ? (from === 'job' && !edit ? t('pmJob.ending.off') : '') : t(`pmJob.ending.${from}`), t(`pmJob.ending.${field}`)]
            .filter(Boolean)
            .join(' ')}
        </span>
      </label>
    );
    // a button in a label would be pressed by a click on its words
    return edit ? (
      <div style={column}>
        {box}
        {unread(field)}
        {differs(field)}
      </div>
    ) : (
      box
    );
  };

  const merge = (v: MergePolicy): string => t(`pmJob.merge.${v}`);
  const qa = (v: QaMode): string => t(`pmJob.qa.${v}`);
  const after = (v: AfterEnding): string => t(`pmJob.after.${v}`);
  const mode = (v: WorkerMode): string => (v === 'same' ? t('pmJob.mode.same') : t(`autonomy.menu.name.${v}`));
  // What the project chose and nobody chose otherwise here, said while the fold
  // is shut: a repository's file can say that work is merged without the user.
  const unseen = more
    ? []
    : [
        ...(chosen.mergePolicy && !o.mergePolicy && command === '' ? [merge(chosen.mergePolicy)] : []),
        ...(chosen.qa && !o.qa && rules?.qaMode ? [qa(chosen.qa.mode)] : []),
        ...(chosen.qa && !o.qa && rules?.qaRounds ? [t('pmJob.qa.roundsShort', { n: rounds })] : []),
      ];
  const effortWord = (v: string): string =>
    (EFFORTS as readonly string[]).includes(v) ? t(`effort.level.${v}`) : v || t('pmJob.model.default');

  /**
   * The names on offer: what a session says this install runs, else the ones
   * Settings already uses. The one held is always among them.
   */
  const modelNames = (held: string): { value: string; label: string }[] => {
    const known = props.models.map((m) => ({ value: m.value, label: modelLabel(m) }));
    for (const v of [settings.pm.model, settings.worker.model, settings.light.model, held]) {
      if (v && !known.some((k) => k.value === v)) known.push({ value: v, label: unlistedModelLabel(v) });
    }
    return known;
  };
  const model = (key: 'worker' | 'light'): React.JSX.Element => {
    const now = o[key];
    const held = settings[key];
    // Main reads a pair, so a choice of one fixes the other at what Settings
    // says today, and both boxes then name their value. "Settings:" in either
    // hands the pair back.
    const pick = (part: Partial<ModelChoice>): void => set(key, { ...held, ...now, ...part });
    const names = modelNames(now?.model ?? held.model);
    if (held.model === '') names.unshift({ value: '', label: t('pmJob.model.default') });
    const efforts = held.effort === '' ? ['', ...EFFORTS] : EFFORTS;
    const word = (v: string): string => names.find((n) => n.value === v)?.label ?? (v ? unlistedModelLabel(v) : t('pmJob.model.default'));
    const label = t(`pmJob.model.${key}`);
    return (
      <div role="group" aria-label={label} style={column}>
        <span style={dialogLabel}>{label}</span>
        <div style={{ display: 'grid', gridTemplateColumns: pair, gap: 6 }}>
          <select
            data-pm-job-choice={`${key}-model`}
            aria-label={t('pmJob.model.modelOf', { which: label })}
            disabled={props.busy}
            value={now ? now.model : FROM_SETTINGS}
            onChange={(e) => (e.target.value === FROM_SETTINGS ? set(key, undefined) : pick({ model: e.target.value }))}
            style={dialogField}
          >
            <option value={FROM_SETTINGS}>{fromSettings(word(held.model))}</option>
            {names.map((n) => (
              <option key={n.value} value={n.value}>
                {n.label}
              </option>
            ))}
          </select>
          <select
            data-pm-job-choice={`${key}-effort`}
            aria-label={t('pmJob.model.effortOf', { which: label })}
            disabled={props.busy}
            value={now ? now.effort : FROM_SETTINGS}
            onChange={(e) => (e.target.value === FROM_SETTINGS ? set(key, undefined) : pick({ effort: e.target.value }))}
            style={dialogField}
          >
            <option value={FROM_SETTINGS}>{fromSettings(effortWord(held.effort))}</option>
            {efforts.map((v) => (
              <option key={v} value={v}>
                {effortWord(v)}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  };

  const kind = target.kind !== 'session' ? target.kind : target.make ? 'make' : 'again';
  const title = t(`pmJob.title.${kind}`, { session: target.kind === 'new' ? '' : target.title });

  return (
    <ProjectDialogFrame
      testId="pm-job-dialog"
      title={title}
      blurb={t(`pmJob.blurb.${kind}`)}
      width={560}
      busy={props.busy}
      onCancel={props.onCancel}
      onAccept={start}
      // in the footer, beside the button it is about: the form scrolls
      note={
        <span
          id={statusId}
          role="status"
          data-pm-job-status
          style={{ fontSize: 12, color: said ? 'var(--status-crashed-ink)' : 'var(--muted)' }}
        >
          {said}
        </span>
      }
      buttons={
        <>
          <button type="button" data-pm-job-cancel disabled={props.busy} onClick={props.onCancel} style={dialogButton}>
            {t('pmJob.cancel')}
          </button>
          <button
            type="button"
            {...(edit ? { 'data-pm-job-save': true } : { 'data-pm-job-start': true })}
            disabled={!ready}
            onClick={start}
            style={primaryButton(ready)}
          >
            {edit ? t(props.busy ? 'pmJob.edit.saving' : 'pmJob.edit.save') : t(props.busy ? 'pmJob.starting' : 'pmJob.start')}
            <span style={{ fontSize: 10, color: 'var(--muted)', marginInlineStart: 6 }}>{t('pmJob.startKey')}</span>
          </button>
        </>
      }
    >
      {props.note && (
        <div role="status" data-pm-job-note style={{ fontSize: 12 }}>
          {props.note}
        </div>
      )}
      {target.kind !== 'new' && !edit?.over && !target.running && (
        <div role="status" data-pm-job-asleep style={{ fontSize: 12 }}>
          {t(edit ? 'pmJob.edit.asleep' : 'pmJob.refused.notRunning')}
        </div>
      )}
      {edit?.over && (
        <div role="alert" data-pm-job-over style={{ fontSize: 12, color: 'var(--status-crashed-ink)' }}>
          {t('pmJob.edit.over')}
        </div>
      )}
      {only !== undefined && (
        <div style={column}>
          <span style={dialogLabel}>{t('pmJob.project')}</span>
          <span data-pm-job-only style={{ fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {only}
          </span>
          <span data-pm-job-path style={{ ...hint, overflowWrap: 'anywhere' }}>
            {draft.folder}
          </span>
        </div>
      )}
      {isNew && only === undefined && (
        <div style={column}>
          <label htmlFor={`${moreId}-folder`} style={dialogLabel}>
            {t('pmJob.project')}
          </label>
          <div style={{ display: 'flex', gap: 6 }}>
            <select
              // a generated id, for the label beside a button
              id={`${moreId}-folder`}
              data-pm-job-folder
              disabled={props.busy}
              value={draft.folder ?? ''}
              onChange={(e) => onDraft({ ...draft, folder: e.target.value || undefined })}
              style={{ ...dialogField, flex: 1 }}
            >
              {!draft.folder && <option value="">{t('pmJob.noProject')}</option>}
              {props.folders.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.name}
                </option>
              ))}
            </select>
            <button type="button" data-pm-job-browse disabled={props.busy} onClick={props.onPickFolder} style={{ ...dialogButton, whiteSpace: 'nowrap' }}>
              {t('pmJob.otherFolder')}
            </button>
          </div>
          <span data-pm-job-path style={{ ...hint, overflowWrap: 'anywhere' }}>
            {draft.folder}
          </span>
        </div>
      )}
      <label style={column}>
        <span style={dialogLabel}>{t('pmJob.job')}</span>
        <textarea
          ref={jobBox}
          {...(edit ? { readOnly: true } : { 'data-autofocus': true, 'aria-describedby': statusId })}
          data-pm-job-text
          rows={edit ? 3 : 6}
          value={draft.text}
          disabled={props.busy}
          placeholder={t('pmJob.jobHint')}
          onChange={(e) => onDraft({ ...draft, text: e.target.value })}
          style={{ ...dialogField, resize: 'vertical', minBlockSize: edit ? 40 : 72, lineHeight: 1.45, ...(edit ? { color: 'var(--muted)' } : {}) }}
        />
        {edit && <span style={hint}>{t('pmJob.edit.text')}</span>}
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: pair, gap: 10 }}>
        <label style={column}>
          <span style={dialogLabel}>{t('pmJob.template')}</span>
          <select
            data-pm-job-template
            disabled={props.busy || edit !== undefined}
            value={template.id}
            onChange={(e) => onDraft({ ...draft, templateId: e.target.value })}
            style={dialogField}
          >
            {(edit ? [edit.template] : settings.stageTemplates).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <span data-pm-job-stages style={hint}>
            {template.stages.join(' → ')}
          </span>
          {noTemplate !== undefined && (
            <span data-pm-job-no-template style={{ ...hint, color: 'var(--status-crashed-ink)', overflowWrap: 'anywhere' }}>
              {t('pmJob.templateGone', { name: noTemplate })}
            </span>
          )}
          {edit && <span style={hint}>{t('pmJob.edit.template')}</span>}
        </label>
        <label style={column}>
          <span style={dialogLabel}>{t('pmJob.atOnce')}</span>
          <input
            type="number"
            data-pm-job-at-once
            min={AT_ONCE_MIN}
            max={AT_ONCE_MAX}
            disabled={props.busy}
            value={draftAtOnce(draft, settings)}
            onChange={(e) => onDraft({ ...draft, atOnce: e.target.value })}
            style={dialogField}
          />
          <span style={hint}>{t('pmJob.atOnceHint')}</span>
        </label>
      </div>
      <label style={column}>
        <span style={dialogLabel}>{t('pmJob.start-command.label')}</span>
        <input
          type="text"
          data-pm-job-command
          data-pm-job-box="startCommand"
          {...(edit ? { 'data-autofocus': true, 'aria-describedby': statusId } : {})}
          spellCheck={false}
          disabled={props.busy}
          value={draft.startCommand ?? rules?.startCommand ?? ''}
          placeholder={t(edit?.unread.startCommand === undefined ? 'pmJob.start-command.none' : 'pmJob.edit.unread.box')}
          onChange={(e) => onDraft(withCommand(draft, 'startCommand', e.target.value, rules))}
          style={{ ...dialogField, fontFamily: 'var(--font-mono)' }}
        />
        <span data-pm-job-command-from={draft.startCommand === undefined ? 'project' : 'job'} style={hint}>
          {[
            command === ''
              ? t(rules?.startCommand ? 'pmJob.start-command.off' : 'pmJob.start-command.hint')
              : t(draft.startCommand === undefined ? 'pmJob.start-command.project' : 'pmJob.start-command.job'),
            command !== '' && ownBranch ? t('pmJob.start-command.ownBranch') : '',
          ]
            .filter(Boolean)
            .join(' ')}
        </span>
      </label>
      {edit && command !== '' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
          <input
            type="checkbox"
            data-pm-job-own-branch
            disabled={props.busy}
            checked={ownBranch}
            onChange={(e) => edit.onOwnBranch(e.target.checked)}
          />
          {t('pmRules.field.ownBranch')}
        </label>
      )}
      {unread('startCommand')}
      {differs('startCommand')}
      {props.rules && (props.rules.lock || props.rules.problems.length > 0) && (
        <div role="alert" data-pm-job-rules-problem style={{ fontSize: 11.5, color: 'var(--status-crashed-ink)' }}>
          {t('pmJob.rulesProblem')}
          <ul style={{ margin: '2px 0 0', paddingInlineStart: 18 }}>
            {props.rules.lock ? (
              <li>{rulesLockWords(t, props.rules.lock)}</li>
            ) : (
              props.rules.problems.slice(0, 5).map((p, i) => <li key={i}>{rulesProblemWords(t, p)}</li>)
            )}
          </ul>
        </div>
      )}
      <div>
        <button
          type="button"
          data-pm-job-more
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => setMore(!more)}
          style={{ ...dialogButton, background: 'transparent', border: 'none', padding: '2px 0', color: 'var(--muted)' }}
        >
          <span aria-hidden style={{ display: 'inline-block', inlineSize: 14 }}>
            {more ? '▾' : '▸'}
          </span>
          {t('pmJob.more')}
        </button>
        {unseen.length > 0 && (
          <div data-pm-job-project-chose style={{ ...hint, paddingInlineStart: 14 }}>
            {t('pmJob.projectChose', { list: unseen.join(' · ') })}
          </div>
        )}
        <div id={moreId} hidden={!more}>
          {more && (
            <div
              data-pm-job-choices
              style={{ display: 'grid', gridTemplateColumns: pair, gap: 10, marginBlockStart: 8 }}
            >
              {choice<MergePolicy>({
                name: 'merge',
                label: t('pmJob.merge.label'),
                value: o.mergePolicy,
                held:
                  command !== ''
                    ? t('pmJob.merge.start-command')
                    : (chosen.mergePolicy ? fromProject : fromSettings)(merge(held.mergePolicy)),
                fixed: command !== '',
                options: MERGE_POLICIES,
                word: merge,
                onPick: (v) => set('mergePolicy', v),
              })}
              <div style={column}>
                {choice<QaMode>({
                  name: 'qa',
                  label: t('pmJob.qa.label'),
                  value: o.qa?.mode,
                  // the project's own choice holds with a start command too, as one made here does
                  held: rules?.qaMode
                    ? fromProject(qa(held.qa.mode))
                    : command === ''
                      ? fromSettings(qa(held.qa.mode))
                      : t('pmJob.merge.start-command'),
                  options: QA_MODES,
                  word: qa,
                  onPick: (v) =>
                    set('qa', v && { mode: v, maxRounds: o.qa?.maxRounds ?? rounds }),
                })}
                {!o.qa && chosen.qa && rules?.qaRounds ? (
                  <span data-pm-job-rounds-from="project" style={hint}>
                    {t('pmJob.qa.projectRounds', { n: rounds })}
                  </span>
                ) : null}
                {o.qa && (
                  <label style={{ ...hint, display: 'flex', alignItems: 'center', gap: 6 }}>
                    {t('pmJob.qa.rounds')}
                    <select
                      data-pm-job-choice="rounds"
                      disabled={props.busy}
                      value={o.qa.maxRounds}
                      onChange={(e) => set('qa', { mode: o.qa!.mode, maxRounds: Number(e.target.value) })}
                      style={{ ...dialogField, padding: '2px 4px' }}
                    >
                      {Array.from({ length: QA_ROUNDS_MAX }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {choice<AfterEnding>({
                name: 'done',
                label: t('pmJob.after.done'),
                value: o.whenDone,
                held: fromSettings(after(settings.whenDone)),
                options: AFTER_ENDING,
                word: after,
                onPick: (v) => set('whenDone', v),
              })}
              {choice<AfterEnding>({
                name: 'failed',
                label: t('pmJob.after.failed'),
                value: o.whenFailed,
                held: fromSettings(after(settings.whenFailed)),
                options: AFTER_ENDING,
                word: after,
                onPick: (v) => set('whenFailed', v),
              })}
              {model('worker')}
              {model('light')}
              {choice<WorkerMode>({
                name: 'mode',
                label: t('pmJob.mode.label'),
                value: o.workerMode,
                held: fromSettings(mode(settings.workerMode)),
                // full-auto is not offered, as for new sessions: a worker
                // session never gets a looser mode than its PM session, so
                // "same" already covers the one case where it could apply
                options: ['same', ...NEW_SESSION_MODES],
                word: mode,
                onPick: (v) => set('workerMode', v),
              })}
              <span style={{ ...hint, alignSelf: 'end' }}>{t(edit ? 'pmJob.moreHint' : 'pmJob.moreHintNew')}</span>
              {ending('finishCommand')}
              {ending('wrapUpCommand')}
            </div>
          )}
        </div>
      </div>
    </ProjectDialogFrame>
  );
}
