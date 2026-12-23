// What is wrong with a project's PM rules, in words (issue 2145). The rules
// dialog and the job form both say it, and must say the same.
import {
  COMMAND_MAX,
  ITEM_SLOT,
  RULES_FILE_MAX,
  RULES_TEXT_MAX,
  type PmRulesFile,
  type PmRulesSave,
  type ProjectRules,
  type RulesLock,
  type RulesProblem,
} from '../../../shared/pm-rules';
import type { PmTextOpenIn, PmTextOpened } from '../../../shared/pm';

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

/** One line of the file, or one field, that is not used. */
export function rulesProblemWords(t: Translate, p: RulesProblem): string {
  const what = t(`pmRules.problem.${p.what}`, {
    field: p.field ? t(`pmRules.field.${p.field}`) : '',
    said: p.said ?? '',
    slot: ITEM_SLOT,
    commandMax: COMMAND_MAX,
    textMax: RULES_TEXT_MAX,
  });
  return p.line === undefined ? what : t('pmRules.atLine', { line: p.line, what });
}

/** Why nothing in the file is used. */
export function rulesLockWords(t: Translate, lock: RulesLock): string {
  return t(`pmRules.lock.${lock}`, { max: RULES_FILE_MAX });
}
