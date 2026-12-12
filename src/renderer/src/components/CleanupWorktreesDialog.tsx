// Clean up finished worktrees… (#1666): a project's worktrees in one list,
// the finished ones ticked, the rest greyed with why they were left alone.
//
// FINISHED is `cleanupVerdict` (shared/projects): no session open in it,
// nothing uncommitted, and its work is on the base (a merged pull request, or
// no commit the base lacks). Anything git or GitHub could not say is not
// finished. Only a finished worktree has a box that can be ticked.
//
// NOTHING IS FORCED and nothing runs by itself: the list is read when the
// dialog opens, the user sees exactly what will go, and Remove hands the
// ticked ones to the same steps Remove worktree… runs (lib/worktree-remove),
// where main checks every one again. A worktree that changed in between is
// refused there and said afterwards.
//
// The list scrolls by itself, so the buttons stay in view however many
// worktrees there are.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { cleanupVerdict, pathKey, type CleanupList, type CleanupWorktree } from '../../../shared/projects';
import { relativeTime } from '../lib/git-log-dto';
import { ProjectDialogFrame, dialogButton, dialogLabel, primaryButton } from './ProjectDialogFrame';

export interface CleanupRemoval {
  folder: string;
  keepBranch: boolean;
  /** the commit the list saw it on: main refuses the removal if it has moved */
  head: string | null;
}

export interface CleanupWorktreesDialogProps {
  projectName: string;
  load: () => Promise<CleanupList | null>;
  /** how many sessions are open in that worktree, now */
  openSessions: (folder: string) => number;
  /** Remove was pressed, with at least one worktree ticked */
  onConfirm: (remove: CleanupRemoval[]) => void;
  onCancel: () => void;
  /** the clock, for "last changed"; tests pass their own */
  now?: () => number;
}

/** The folder's own name, without the path. */
function folderName(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;
}

export function CleanupWorktreesDialog(props: CleanupWorktreesDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [list, setList] = React.useState<CleanupList | null | undefined>(undefined);
  // per worktree (pathKey): unticked by hand. Finished worktrees start ticked.
  const [off, setOff] = React.useState<Record<string, boolean>>({});
  const [deleteBranches, setDeleteBranches] = React.useState(true);
  // read once, when the dialog opens: it is keyed by its project
  const load = React.useRef(props.load).current;
  React.useEffect(() => {
    let live = true;
    void load()
      .catch(() => null)
      .then((l) => {
        if (live) setList(l);
      });
    return () => {
      live = false;
    };
  }, [load]);

  const now = (props.now ?? Date.now)();
  const rows = (list?.worktrees ?? []).map((w) => {
    const key = pathKey(w.path);
    const verdict = cleanupVerdict(w, props.openSessions(w.path));
    return { w, key, verdict, on: verdict.finished && !off[key] };
  });
  // the ones that can go first, then the ones left alone, each in git's order
  const shown = [...rows.filter((r) => r.verdict.finished), ...rows.filter((r) => !r.verdict.finished)];
  const removing = rows.filter((r) => r.on);
  const anyBranch = removing.some((r) => !!r.w.branch && r.w.branch !== r.w.base);

  const confirm = (): void => {
    if (removing.length === 0) return;
    props.onConfirm(
      removing.map((r) => ({
        folder: r.w.path,
        // the base branch itself, checked out in a worktree, is never deleted
        keepBranch: !deleteBranches || !r.w.branch || r.w.branch === r.w.base,
        head: r.w.head,
      }))
    );
  };

  const whyOf = (w: CleanupWorktree, why: string): string => {
    if (why === 'merged-pr')
      return w.mergedPrNumber
        ? t('worktrees.cleanup.why.mergedPrNumber', { number: w.mergedPrNumber })
        : t('worktrees.cleanup.why.mergedPr');
    if (why === 'on-base') return t('worktrees.cleanup.why.onBase', { base: w.base ?? 'main' });
    if (why === 'sessions') return t('worktrees.cleanup.why.sessions', { count: props.openSessions(w.path) });
    if (why === 'dirty') return t('worktrees.cleanup.why.dirty', { count: w.dirty?.length ?? 0 });
    if (why === 'unmerged')
      return t('worktrees.cleanup.why.unmerged', { count: w.unmerged ?? 0, base: w.base ?? 'main' });
    if (why === 'locked') return t('worktrees.cleanup.why.locked');
    if (why === 'unreadable') return t('worktrees.cleanup.why.unreadable');
    return t('worktrees.cleanup.why.unknown');
  };

  return (
    <ProjectDialogFrame
      testId="cleanup-worktrees-dialog"
      title={t('worktrees.cleanup.title', { project: props.projectName })}
      onCancel={props.onCancel}
      onAccept={confirm}
      width={560}
      note={t('worktrees.cleanup.note')}
      buttons={
        <>
          <button type="button" data-autofocus data-cleanup-cancel onClick={props.onCancel} style={dialogButton}>
            {t('worktrees.cleanup.cancel')}
          </button>
          <button
            type="button"
            data-cleanup-confirm
            disabled={removing.length === 0}
            onClick={confirm}
            style={{
              ...primaryButton(removing.length > 0),
              color: removing.length > 0 ? 'var(--status-crashed-ink, var(--text))' : 'var(--muted)',
            }}
          >
            {t('worktrees.cleanup.remove', { count: removing.length })}
          </button>
        </>
      }
    >
      {list === undefined && (
        <div data-cleanup-checking style={dialogLabel}>
          {t('worktrees.cleanup.checking')}
        </div>
      )}
      {list === null && <div role="alert">{t('worktrees.cleanup.failed')}</div>}
      {list && rows.length === 0 && <div data-cleanup-none>{t('worktrees.cleanup.none')}</div>}
      {list && rows.length > 0 && (
        <div style={{ display: 'grid', gap: 9 }}>
          <div data-cleanup-summary style={{ fontSize: 12 }}>
            {t('worktrees.cleanup.summary', {
              count: rows.filter((r) => r.verdict.finished).length,
              total: rows.length,
            })}
          </div>
          <ul
            data-cleanup-list
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              display: 'grid',
              gap: 7,
              maxBlockSize: '45vh',
              overflowY: 'auto',
            }}
          >
            {shown.map(({ w, key, verdict, on }) => {
              const folder = folderName(w.path);
              return (
                <li
                  key={key}
                  data-cleanup-worktree={folder}
                  data-cleanup-state={verdict.finished ? 'finished' : verdict.why}
                >
                  <label
                    style={{
                      display: 'flex',
                      gap: 7,
                      alignItems: 'flex-start',
                      fontSize: 12,
                      color: verdict.finished ? 'var(--text)' : 'var(--muted)',
                    }}
                    title={w.path}
                  >
                    <input
                      type="checkbox"
                      data-cleanup-tick
                      checked={on}
                      disabled={!verdict.finished}
                      onChange={(e) => setOff((was) => ({ ...was, [key]: !e.target.checked }))}
                    />
                    <span style={{ display: 'grid', gap: 2 }}>
                      <span>
                        {w.branch
                          ? t('worktrees.cleanup.row', { folder, branch: w.branch })
                          : t('worktrees.cleanup.rowDetached', { folder })}
                      </span>
                      <small data-cleanup-why style={{ color: 'var(--muted)' }}>
                        {whyOf(w, verdict.why)}
                        {w.lastTouched !== null &&
                          ` · ${t('worktrees.cleanup.touched', { when: relativeTime(Math.floor(w.lastTouched / 1000), now) })}`}
                      </small>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {anyBranch && (
            <label style={{ display: 'flex', gap: 7, alignItems: 'flex-start', fontSize: 12 }}>
              <input
                type="checkbox"
                data-cleanup-delete-branches
                checked={deleteBranches}
                onChange={(e) => setDeleteBranches(e.target.checked)}
              />
              <span>{t('worktrees.cleanup.deleteBranches')}</span>
            </label>
          )}
        </div>
      )}
    </ProjectDialogFrame>
  );
}
