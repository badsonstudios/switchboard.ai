// Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651).
//
// A few `claude` options of the person's own, one per line, that Switchboard
// adds when it starts a Claude Code session. Empty by default, so nothing
// changes until somebody reaches for it.
//
// MAIN'S VALUE, like Remote Control's switch: main is what starts a session,
// so main holds the setting and checks it again at every door
// (`shared/claude-extra-args.ts` says which and why). This box checks as you
// type, with the same checker, so a refused line says why before Save; and
// main's answer to Save is what the box then shows.
//
// `ClaudeExtraArgsField` is the box and its messages, shared with the
// new-session dialog's "options for this session".
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  checkExtraArgs,
  extraArgLinesOf,
  type ClaudeExtraArgsSave,
  type ExtraArgProblem,
  type ExtraArgReason,
} from '../../../../shared/claude-extra-args';
import { SettingItem, SettingsButton } from './controls';

interface ClaudeExtraArgsApi {
  getClaudeExtraArgs?: () => Promise<string[]>;
  setClaudeExtraArgs?: (lines: string[]) => Promise<ClaudeExtraArgsSave>;
}

function api(): ClaudeExtraArgsApi | undefined {
  return (globalThis as { window?: { switchboard?: { settings?: ClaudeExtraArgsApi } } }).window?.switchboard
    ?.settings;
}

/** The saved options, from main; [] when there is no bridge or it fails. */
export async function readClaudeExtraArgs(): Promise<string[]> {
  const read = api()?.getClaudeExtraArgs;
  if (typeof read !== 'function') return [];
  try {
    const v = await read();
    return Array.isArray(v) ? v.filter((l): l is string => typeof l === 'string') : [];
  } catch {
    return [];
  }
}

/** i18n key for each reason (`claudeExtraArgs.reason.*`). */
const REASON_KEY: Record<ExtraArgReason, string> = {
  'not-an-option': 'notAnOption',
  'bare-dashes': 'bareDashes',
  'short-with-value': 'shortWithValue',
  'combined-short': 'combinedShort',
  'bad-name': 'badName',
  characters: 'characters',
  'too-long': 'tooLong',
  'too-many': 'tooMany',
  transport: 'transport',
  conversation: 'conversation',
  elsewhere: 'elsewhere',
  exits: 'exits',
  permissions: 'permissions',
  wiring: 'wiring',
  setting: 'setting',
};

/** The problems a box's text has, by the shared checker. */
export function problemsOf(text: string): ExtraArgProblem[] {
  return checkExtraArgs(extraArgLinesOf(text)).problems;
}

/**
 * The box and what is wrong with it: one option per line, each refused line
 * listed under it with its reason. Controlled: the owner holds the text.
 */
export function ClaudeExtraArgsField(props: {
  text: string;
  onChange: (text: string) => void;
  /** the accessible name; the visible label is the owner's */
  label: string;
  /** `data-settings-field`, the test handle */
  field: string;
  /** problems the owner already has (main's answer); else checked here */
  problems?: ExtraArgProblem[];
  disabled?: boolean;
  rows?: number;
}): React.JSX.Element {
  const { t } = useTranslation();
  const problems = props.problems ?? problemsOf(props.text);
  const listId = React.useId();
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <textarea
        data-settings-field={props.field}
        aria-label={props.label}
        aria-invalid={problems.length > 0 ? 'true' : undefined}
        aria-describedby={problems.length > 0 ? listId : undefined}
        value={props.text}
        disabled={props.disabled}
        rows={props.rows ?? 4}
        spellCheck={false}
        placeholder={t('claudeExtraArgs.placeholder')}
        onChange={(e) => props.onChange(e.currentTarget.value)}
        style={{
          background: 'var(--panel2)',
          color: 'var(--text)',
          border: `1px solid ${problems.length > 0 ? 'var(--status-crashed-ink)' : 'var(--control-edge)'}`,
          borderRadius: 4,
          padding: '5px 7px',
          fontSize: 12,
          fontFamily: 'var(--font-mono)',
          resize: 'vertical',
          maxInlineSize: '46em',
        }}
      />
      {problems.length > 0 && (
        <ul
          id={listId}
          data-claude-extra-args-problems
          style={{ margin: 0, paddingInlineStart: 18, fontSize: 11, color: 'var(--status-crashed-ink)' }}
        >
          {problems.map((p, i) => (
            <li key={`${i}|${p.line}`} data-refused-line={p.line} data-refused-reason={p.reason}>
              {t('claudeExtraArgs.refusedLine', { line: p.line, reason: t(`claudeExtraArgs.reason.${REASON_KEY[p.reason]}`) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ClaudeExtraArgsSection(): React.JSX.Element {
  const { t } = useTranslation();
  // null until main has answered: disabled rather than a guess a Save acts on
  const [saved, setSaved] = React.useState<string[] | null>(null);
  const [text, setText] = React.useState('');
  const [answer, setAnswer] = React.useState<'saved' | 'refused' | null>(null);
  const [mainProblems, setMainProblems] = React.useState<ExtraArgProblem[] | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    void readClaudeExtraArgs().then((lines) => {
      if (!alive) return;
      setSaved(lines);
      setText(lines.join('\n'));
    });
    return () => {
      alive = false;
    };
  }, []);
  const lines = extraArgLinesOf(text);
  const problems = mainProblems ?? problemsOf(text);
  const changed = saved !== null && lines.join('\n') !== saved.join('\n');
  const save = (): void => {
    const write = api()?.setClaudeExtraArgs;
    if (typeof write !== 'function') return;
    void write(lines)
      .then((r) => {
        if (r?.ok) {
          setSaved(r.lines);
          setText(r.lines.join('\n'));
          setMainProblems(undefined);
          setAnswer('saved');
        } else {
          setMainProblems(r?.problems?.length ? r.problems : undefined);
          setAnswer('refused');
        }
      })
      .catch(() => setAnswer('refused'));
  };
  return (
    <SettingItem item="claude-extra-args" label={t('claudeExtraArgs.title')} blurb={t('claudeExtraArgs.blurb')}>
      <ClaudeExtraArgsField
        field="claudeExtraArgs"
        label={t('claudeExtraArgs.label')}
        text={text}
        disabled={saved === null}
        {...(mainProblems ? { problems: mainProblems } : {})}
        onChange={(next) => {
          setText(next);
          setMainProblems(undefined);
          setAnswer(null);
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <SettingsButton onClick={save} disabled={!changed || problems.length > 0}>
          {t('claudeExtraArgs.save')}
        </SettingsButton>
        <span role="status" data-claude-extra-args-status={answer ?? (changed ? 'unsaved' : '')} style={{ fontSize: 11, color: 'var(--muted)' }}>
          {answer === 'saved'
            ? saved && saved.length > 0
              ? t('claudeExtraArgs.saved')
              : t('claudeExtraArgs.savedNone')
            : answer === 'refused'
              ? t('claudeExtraArgs.refused')
              : changed
                ? t('claudeExtraArgs.unsaved')
                : ''}
        </span>
      </div>
    </SettingItem>
  );
}
