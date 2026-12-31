// + PM… on a project (issue 2352): what the new PM is called, and where it works:
// the main folder, a worktree that is there, or a new one for a branch (issue 2355).
// Which AI it runs on is chosen on its card, before its first message (`PmAiPick`).
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { NewWorktreeRequest, ProjectBranches } from '../../../shared/projects';
import type { RailProject } from '../model/types';
import { PM_NAME_MAX, freePmTitle, type NewPm } from '../../../shared/project-pms';
import { branchPlan, branchesToOffer, worktreeForPm } from '../lib/pm-worktree';
import { ProjectDialogFrame, dialogButton, dialogField, dialogLabel, primaryButton } from './ProjectDialogFrame';
import { worktreeName } from './WorktreeRow';

/** No folder is called this: `:` is in no Windows name but a drive's, and git's paths are absolute. */
const NEW_TREE = ':new';

/** What the window opens with, when a PM could not be added in the worktree made for it. */
export interface NewPmStart {
  name: string;
  branch: string;
  said: string;
}

export interface NewPmDialogProps {
  project: RailProject;
  /** what the sessions are called now, so the suggested name is a free one */
  names: readonly string[];
  start?: NewPmStart;
  loadBranches: () => Promise<ProjectBranches | null>;
  /** what stood in the way, in words; null = it was added */
  onAdd: (ask: NewPm) => Promise<string | null>;
  /** the worktree is made first, and the PM added when it is ready; null = it is being made */
  onMake: (req: Omit<NewWorktreeRequest, 'projectId'>) => Promise<string | null>;
  onCancel: () => void;
}

const NO_BRANCHES: ProjectBranches = { local: [], remote: [], defaultBase: null };

export function NewPmDialog(props: NewPmDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const { project, start } = props;
  const all = project.worktrees ?? [];
  const trees = all.filter((w) => !w.primary && !w.bare && !w.prunable);
  const [name, setName] = React.useState(() => start?.name ?? freePmTitle(project.name, props.names));
  const [folder, setFolder] = React.useState(() => (start && trees.find((w) => w.branch === start.branch)?.path) ?? '');
  const [branch, setBranch] = React.useState('');
  const [base, setBase] = React.useState('');
  // whether a branch exists decides what is made, so nothing is until git has said
  const [branches, setBranches] = React.useState<ProjectBranches | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [said, setSaid] = React.useState<string | null>(start?.said ?? null);
  const listId = React.useId();

  const newTree = folder === NEW_TREE;
  React.useEffect(() => {
    if (!newTree || branches) return;
    let live = true;
    void props
      .loadBranches()
      .catch(() => null)
      .then((b) => {
        if (!live) return;
        setBranches(b ?? NO_BRANCHES);
        setBase((cur) => cur || b?.projectBase || b?.defaultBase || '');
      });
    return () => {
      live = false;
    };
    // read once, when it is first asked for
  }, [newTree]);

  const plan = branches ? branchPlan(branch, base, branches, all) : undefined;
  const tree = plan && worktreeForPm(plan, name.trim());
  const ready = name.trim() !== '' && !adding && (!newTree || tree !== undefined);

  const add = async (): Promise<void> => {
    if (!ready) return;
    setAdding(true);
    setSaid(null);
    const wrong = await (newTree ? props.onMake(tree!) : props.onAdd({ name: name.trim(), ...(folder ? { folder } : {}) }));
    // added: the window goes with it
    if (wrong === null) return;
    setAdding(false);
    setSaid(wrong);
  };
  const onEnter = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add();
  };

  const planWords = (): string | null => {
    if (!plan) return t('worktrees.new.reading');
    if (plan.kind === 'empty') return null;
    if (plan.kind === 'chars') return t('worktrees.new.badBranch');
    if (plan.kind === 'remote') return t('pm.add.tree.remote', { branch: plan.branch, ref: plan.base });
    if (plan.kind === 'fresh') return t('pm.add.tree.fresh', { branch: plan.branch, base: plan.base || t('worktrees.new.head') });
    return t(`pm.add.tree.${plan.kind}`, { branch: plan.branch });
  };

  return (
    <ProjectDialogFrame
      testId="new-pm"
      title={t('pm.add.title', { project: project.name })}
      blurb={t('pm.add.blurb')}
      width={440}
      busy={adding}
      onCancel={props.onCancel}
      onAccept={() => void add()}
      buttons={
        <>
          <button type="button" disabled={adding} onClick={props.onCancel} style={dialogButton}>
            {t('pm.add.cancel')}
          </button>
          <button type="button" data-new-pm-add disabled={!ready} onClick={() => void add()} style={primaryButton(ready)}>
            {t(adding ? 'pm.add.adding' : newTree ? 'pm.add.make' : 'pm.add.add')}
          </button>
        </>
      }
    >
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={dialogLabel}>{t('pm.add.name')}</span>
        <input
          data-autofocus
          data-new-pm-name
          value={name}
          maxLength={PM_NAME_MAX}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={onEnter}
          style={dialogField}
        />
      </label>
      <label style={{ display: 'grid', gap: 4 }}>
        <span style={dialogLabel}>{t('pm.add.folder')}</span>
        <select data-new-pm-folder value={folder} onChange={(e) => setFolder(e.target.value)} style={dialogField}>
          <option value="">{t('pm.add.main')}</option>
          {trees.map((w) => (
            <option key={w.path} value={w.path} title={w.path}>
              {worktreeName(t, w)}
            </option>
          ))}
          <option value={NEW_TREE}>{t('pm.add.newTree')}</option>
        </select>
        <span style={dialogLabel}>{t('pm.add.note')}</span>
      </label>
      {newTree && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={dialogLabel}>{t('pm.add.branch')}</span>
              <input
                data-new-pm-branch
                value={branch}
                list={`${listId}-branches`}
                spellCheck={false}
                maxLength={200}
                onChange={(e) => setBranch(e.target.value)}
                onKeyDown={onEnter}
                style={{ ...dialogField, fontFamily: 'var(--font-mono)' }}
              />
              <datalist id={`${listId}-branches`}>
                {branchesToOffer(branches ?? NO_BRANCHES, all).map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
            <label style={{ display: 'grid', gap: 4 }}>
              <span style={dialogLabel}>{t('pm.add.from')}</span>
              <input
                data-new-pm-base
                value={plan?.kind === 'local' || plan?.kind === 'remote' ? '' : base}
                disabled={plan?.kind === 'local' || plan?.kind === 'remote'}
                placeholder={plan?.kind === 'local' || plan?.kind === 'remote' ? t('worktrees.new.baseExisting') : undefined}
                list={`${listId}-bases`}
                spellCheck={false}
                maxLength={200}
                onChange={(e) => setBase(e.target.value)}
                onKeyDown={onEnter}
                style={{ ...dialogField, fontFamily: 'var(--font-mono)' }}
              />
              <datalist id={`${listId}-bases`}>
                {[...new Set([...(branches?.remote ?? []), ...(branches?.local ?? [])])].map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
          </div>
          <div role="status" data-new-pm-plan style={{ ...dialogLabel, minBlockSize: 14, overflowWrap: 'anywhere' }}>
            {planWords()}
          </div>
          {project.setupCommand && (
            <div data-new-pm-setup style={{ ...dialogLabel, overflowWrap: 'anywhere' }}>
              {t('pm.add.tree.setup', { command: project.setupCommand })}
            </div>
          )}
        </>
      )}
      {said !== null && (
        <div role="alert" data-new-pm-refused style={{ fontSize: 11.5, color: 'var(--status-crashed-ink, var(--text))' }}>
          {said}
        </div>
      )}
    </ProjectDialogFrame>
  );
}
