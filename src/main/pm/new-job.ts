// What a new job of a project goes by (issue 2254). There is no form: the words
// are the user's message, and everything else comes from Settings and from the
// project's own rules, read once, when the job begins.
//
// Read once, because the file moves with every pull and a job must not change
// under the user. They can ask for it (`update_job`), and then it is read again.
//
// THE START COMMAND IS SOMETHING THAT GETS RUN. It comes from the project's
// rules and from nowhere else: no tool takes one as an argument.
import { errorText } from '../../shared/error-text';
import { defaultTemplateOf, type Job, type JobSettings, type PmSettings, type StageTemplate } from '../../shared/pm';
import { NO_RULES, UNREAD_RULES, projectChoices, type ProjectRules, type RulesLock } from '../../shared/pm-rules';
import type { Logger } from '../log/logger';
import type { QueryResult } from '../sessions/queries';

export interface NewJobDeps {
  settings(): PmSettings;
  hasCi(folder: string): Promise<boolean>;
  projectOf(folder: string): Promise<{ id: string; name: string } | null>;
  /** the project's own rules as its file has them now; null = none that can be used */
  rules(projectId: string): { rules: ProjectRules; lock?: RulesLock } | null;
  /** the template its last job had before every project had one PM (`ProjectRecord.template`) */
  template?(projectId: string): string | undefined;
  /** the id of an AI that a project's rules name (issue 2344) */
  aiId?(name: string): string | undefined;
  log: Logger;
}

/** What a job begins with, beside its words. */
export type JobStanding = JobSettings & Pick<Job, 'project' | 'template' | 'noCi'>;

/**
 * The project's rules, or none. A file nobody can read must not cost the user
 * their job, but its work then waits for them (`UNREAD_RULES`).
 */
export function rulesOf(deps: Pick<NewJobDeps, 'rules' | 'log'>, projectId: string | undefined): { rules: ProjectRules; lock?: RulesLock } {
  try {
    return (projectId !== undefined && deps.rules(projectId)) || { rules: NO_RULES };
  } catch (err) {
    deps.log.warn('pm: reading a project\'s rules threw', { projectId, error: errorText(err) });
    return { rules: UNREAD_RULES };
  }
}

/**
 * The project's template, by name: its rules', else the one its last job had
 * before (issue 2260). One that is not in this user's Settings is no template here.
 */
export function templateFor(
  rules: ProjectRules,
  settings: Pick<PmSettings, 'stageTemplates' | 'defaultTemplate'>,
  before = ''
): StageTemplate {
  const named = (rules.template || before).toLowerCase();
  const t = settings.stageTemplates.find((x) => x.name.toLowerCase() === named) ?? defaultTemplateOf(settings);
  return { ...t, stages: [...t.stages] };
}

/** What the update wrote down. A lookup that throws says nothing, and costs nobody their job. */
function templateBefore(deps: Pick<NewJobDeps, 'template' | 'log'>, projectId: string | undefined): string | undefined {
  try {
    return projectId === undefined ? undefined : deps.template?.(projectId);
  } catch (err) {
    deps.log.warn('pm: reading the template a project had threw', { projectId, error: errorText(err) });
    return undefined;
  }
}

export async function jobStanding(deps: NewJobDeps, folder: string): Promise<QueryResult<JobStanding>> {
  const settings = deps.settings();
  const [ci, project] = await Promise.all([
    // unreadable is "none": the job then waits for the user instead of merging
    deps.hasCi(folder).catch(() => false),
    deps.projectOf(folder).catch(() => null),
  ]);
  const { rules, lock } = rulesOf(deps, project?.id);
  // Going on without the start command would merge by the policy in Settings;
  // without the finish command it would close sessions that the project has
  // something to do in first.
  if (lock) {
    return {
      ok: false,
      reason:
        `the project's rules cannot be used as they are now (${lock}), so its commands are not known and no job is started. Tell ` +
        'the user: they are in Project settings, under Project rules',
    };
  }
  const { startCommand, finishCommand, wrapUpCommand } = rules;
  return {
    ok: true,
    value: {
      ...(project ? { project: { id: project.id, name: project.name } } : {}),
      template: templateFor(rules, settings, templateBefore(deps, project?.id)),
      atOnce: settings.atOnce,
      overrides: projectChoices(rules, settings, startCommand !== '', (name) => deps.aiId?.(name)),
      ...(startCommand === '' ? {} : { start: { command: startCommand, ...(rules.ownBranch ? { ownBranch: true as const } : {}) } }),
      ...(finishCommand === '' ? {} : { finish: finishCommand }),
      ...(wrapUpCommand === '' ? {} : { wrapUp: wrapUpCommand }),
      ...(ci ? {} : { noCi: true as const }),
    },
  };
}
