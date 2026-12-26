// What is wrong with a project's rules, in words (issue 2145). Project settings
// and the job form both say it, and must say the same.
import {
  COMMAND_MAX,
  ITEM_SLOT,
  MERGE_WORDS,
  QA_WORDS,
  RULES_FILE_MAX,
  RULES_TEXT_MAX,
  type PmRulesFile,
  type PmRulesSave,
  type ProjectRules,
  type RulesLock,
  type RulesProblem,
} from '../../../shared/pm-rules';
import { QA_ROUNDS_MAX, type PmTextOpenIn, type PmTextOpened } from '../../../shared/pm';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** The part of `window.switchboard.pm` that is about rules; any of it may be missing. */
export interface PmRulesApi {
  getRules?: (projectId: string) => Promise<PmRulesFile | null>;
  setRules?: (projectId: string, rules: ProjectRules, seen: string) => Promise<PmRulesSave | null>;
  openRules?: (projectId: string, where: PmTextOpenIn) => Promise<PmTextOpened>;
}

export function rulesApi(): PmRulesApi | undefined {
  return (globalThis as { window?: { switchboard?: { pm?: PmRulesApi } } }).window?.switchboard?.pm;
}

/** What the file takes on a line that has a few choices, as it is written there. */
const quoted = (all: Readonly<Record<string, string>>): string => Object.values(all).map((w) => `“${w}”`).join(', ');

/** One line of the file, or one field, that is not used. */
export function rulesProblemWords(t: Translate, p: RulesProblem): string {
  const what = t(`pmRules.problem.${p.what}`, {
    field: p.field ? t(`pmRules.field.${p.field}`) : '',
    said: p.said ?? '',
    slot: ITEM_SLOT,
    commandMax: COMMAND_MAX,
    textMax: RULES_TEXT_MAX,
    merges: quoted(MERGE_WORDS),
    checkers: quoted(QA_WORDS),
    roundsMax: QA_ROUNDS_MAX,
  });
  return p.line === undefined ? what : t('pmRules.atLine', { line: p.line, what });
}

/** Why nothing in the file is used. */
export function rulesLockWords(t: Translate, lock: RulesLock): string {
  return t(`pmRules.lock.${lock}`, { max: RULES_FILE_MAX });
}
