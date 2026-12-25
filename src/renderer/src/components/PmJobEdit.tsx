// "Edit the job…" (issue 2194): the job form over a job that runs. `PmJobHost`
// opens it and says where; the changes, the Save and what stops it are here.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import type { CliModel } from '../../../shared/models';
import type { Job, PmSettings } from '../../../shared/pm';
import type { PmRulesFile } from '../../../shared/pm-rules';
import { announce } from '../lib/live-region';
import { changesFrom, jobEditOf, noChanges, rulesDiffer, shownDraft, shownOwnBranch, withRule, type JobChanges } from '../lib/pm-job-edit';
import { usePmRecord } from '../lib/pm-records';
import { pmRefusalWords } from '../lib/pm-role';
import { PmJobDialog } from './PmJobDialog';

export interface PmJobEditProps {
  cardId: string;
  /** the job it was opened for; the PM session may be on another one by now */
  job: Job;
  title: string;
  running: boolean;
  settings: PmSettings;
  models: readonly CliModel[];
  rules?: PmRulesFile;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  /** `saved`: it did what it was opened for */
  onClose: (saved?: true) => void;
}

export function PmJobEdit(props: PmJobEditProps): React.JSX.Element {
  const { t } = useTranslation();
  const record = usePmRecord(props.cardId);
  const last = React.useRef(props.job);
  const live = record?.job?.id === props.job.id ? record.job : undefined;
  if (live) last.current = live;
  const job = last.current;
  const over = !live || live.state === 'finished';
  const [changes, setChanges] = React.useState<JobChanges>(noChanges);
  const [error, setError] = React.useState<string | undefined>();
  const change = (next: JobChanges): void => {
    setError(undefined);
    setChanges(next);
  };
  const draft = shownDraft(job, changes);
  const ownBranch = shownOwnBranch(job, changes);
  const rules = props.rules?.rules;

  const save = async (): Promise<void> => {
    if (props.busy || over) return;
    const edit = jobEditOf(job, changes);
    if (edit) {
      props.onBusy(true);
      setError(undefined);
      const a = await Promise.resolve(window.switchboard.pm.editJob(props.cardId, job.id, edit))
        .then((raw) => answered(raw))
        .catch(() => undefined);
      props.onBusy(false);
      if (!a) return setError(t('pmJob.edit.noAnswer'));
      if (!a.ok) return setError(pmRefusalWords(t, a));
      announce(t(`pmJob.edit.saved.${a.told}`));
    } else announce(t('pmJob.edit.saved.nothing'));
    props.onClose(true);
  };

  return (
    <PmJobDialog
      target={{
        kind: 'edit',
        title: props.title,
        running: props.running,
        template: job.template,
        over,
        ownBranch,
        onOwnBranch: (own) => change({ ...changes, ownBranch: own }),
        differs: over ? [] : rulesDiffer(rules, draft, ownBranch),
        onUseRule: (field) => rules && change(withRule(job, changes, rules, field)),
      }}
      folders={[]}
      onPickFolder={() => undefined}
      waitText=""
      settings={props.settings}
      models={props.models}
      {...(props.rules ? { rules: props.rules } : {})}
      draft={draft}
      onDraft={(next) => change(changesFrom(job, changes, next))}
      {...(error === undefined ? {} : { error })}
      busy={props.busy}
      onStart={() => void save()}
      onCancel={() => props.onClose()}
    />
  );
}
