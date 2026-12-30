// Closing the last session in a worktree (#1728): "Close <session>?" with one
// checkbox, "Also remove the worktree", and what removing it would mean.
//
// Asked ONLY when `closeWorktreeOffer` (lib/close-worktree) found a worktree
// the close would leave empty; every other close keeps the plain confirm. The
// box starts as the user last left it (off until ticked once), and it is
// disabled, with the reason, whenever removing would lose work or could not be
// checked: the session can always be closed. The removal itself is not this
// dialog's: the caller runs the same `removeWorktreeNow` the project card's
// Remove worktree… runs.
//
// Drawn in the window the ✕ was pressed in: the caller portals it into a
// popped-out window's own document (#1214), and the shared frame keeps its
// modal layer, Escape and focus to that document.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { RemoveCheck, RemoveOutcome } from '../../../shared/projects';
import { closeKeepsBranch, removeBlock, type CloseWorktreeOffer } from '../lib/close-worktree';
import { refusalWords } from './FinishWorktreeDialogs';
import { ProjectDialogFrame, dialogButton, dialogLabel, primaryButton } from './ProjectDialogFrame';

/** What the dialog reads when it opens: the Remove worktree check, and a dry run. */
export interface CloseWorktreeFacts {
  check: RemoveCheck | null;
  dry: RemoveOutcome | null;
}

export interface CloseSessionDialogProps {
  /** the session's name, as the plain confirm says it */
  title: string;
  offer: CloseWorktreeOffer;
  /** what else goes with the session, as a sentence: messages it has not read (issue 2377) */
  lost?: string;
  /** `live` answers false once the dialog has gone: a reader may stop retrying then */
  load: (live: () => boolean) => Promise<CloseWorktreeFacts>;
  /** the box's last choice */
  initialRemove: boolean;
  /**
   * Close was pressed. `remove` is what to remove with, or null to leave the
   * worktree; `remember` is the box's state to keep, or null when it could not
   * be ticked (a disabled box says nothing about what the user wants next time).
   */
  onConfirm: (result: { remove: { keepBranch: boolean } | null; remember: boolean | null }) => void;
  onCancel: () => void;
}

const facts: React.CSSProperties = { fontSize: 12, color: 'var(--muted)', display: 'grid', gap: 3 };

const reasonBox: React.CSSProperties = {
  border: '1px solid var(--status-crashed-ink)',
  background: 'color-mix(in srgb, var(--status-crashed-ink) 10%, var(--panel))',
  borderRadius: 6,
  padding: '6px 9px',
  fontSize: 12,
};

/** The folder's own name, without the path. */
function folderName(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;
}

export function CloseSessionDialog(props: CloseSessionDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  const [got, setGot] = React.useState<CloseWorktreeFacts | undefined>(undefined);
  const [ticked, setTicked] = React.useState(props.initialRemove);
  // read once, when the dialog opens: it is keyed by its card, so a new ask remounts
  const load = React.useRef(props.load).current;
  React.useEffect(() => {
    let live = true;
    void load(() => live)
      .catch(() => ({ check: null, dry: null }))
      .then((f) => live && setGot(f));
    return () => {
      live = false;
    };
  }, [load]);

  const check = got?.check;
  const block = removeBlock(check, got?.dry);
  const canTick = block === null;
  const removing = canTick && ticked;
  // a remembered "remove" waits for the check: pressing Close before it is in
  // would quietly not remove what the box (about to be ticked) promises
  const waiting = ticked && block?.kind === 'checking';
  const keepBranch = check ? closeKeepsBranch(check) : true;
  const branch = props.offer.branch;
  const folder = folderName(props.offer.folder);

  const confirm = (): void => {
    if (waiting) return;
    props.onConfirm({
      remove: removing ? { keepBranch } : null,
      remember: canTick ? ticked : null,
    });
  };

  const reason = ((): string | null => {
    if (!block || block.kind === 'checking') return null;
    if (block.kind === 'dirty') {
      const shown = block.files.slice(0, 6);
      return t('worktrees.closeOffer.dirty', {
        count: block.files.length,
        files: shown.join(', ') + (block.files.length > shown.length ? ', …' : ''),
      });
    }
    if (block.kind === 'dirty-unknown') return t('worktrees.closeOffer.dirtyUnknown');
    if (block.kind === 'failed') return t('worktrees.closeOffer.failed');
    return t('worktrees.closeOffer.refused', { reason: refusalWords(t, block.code, block.detail) });
  })();

  return (
    <ProjectDialogFrame
      testId="close-session-dialog"
      title={t('worktrees.closeOffer.title', { title: props.title })}
      onCancel={props.onCancel}
      onAccept={confirm}
      width={500}
      buttons={
        <>
          <button type="button" data-close-session-cancel onClick={props.onCancel} style={dialogButton}>
            {t('worktrees.closeOffer.cancel')}
          </button>
          <button
            type="button"
            data-autofocus
            data-close-session-confirm
            // aria-disabled, not disabled: it takes the focus as the dialog
            // opens, and a disabled button cannot, which would leave Escape
            // and Enter outside the dialog until the check is in
            aria-disabled={waiting || undefined}
            onClick={confirm}
            style={primaryButton(!waiting)}
          >
            {removing ? t('worktrees.closeOffer.closeAndRemove') : t('worktrees.closeOffer.close')}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 9 }}>
        <div style={{ fontSize: 12 }}>{t('worktrees.closeOffer.body')}</div>
        {props.lost && (
          <div role="note" data-close-unread style={reasonBox}>
            {props.lost}
          </div>
        )}
        <label
          style={{
            display: 'flex',
            gap: 7,
            alignItems: 'flex-start',
            fontSize: 12,
            color: canTick ? 'var(--text)' : 'var(--muted)',
          }}
          title={props.offer.folder}
        >
          <input
            type="checkbox"
            data-close-remove-worktree
            checked={removing}
            disabled={!canTick}
            onChange={(e) => setTicked(e.target.checked)}
          />
          <span>
            {branch
              ? t('worktrees.closeOffer.remove', { folder, branch })
              : t('worktrees.closeOffer.removeNoBranch', { folder })}
          </span>
        </label>
        {block?.kind === 'checking' && (
          <div data-close-remove-checking style={dialogLabel}>
            {t('worktrees.finish.remove.checking')}
          </div>
        )}
        {reason && (
          <div role="note" data-close-remove-reason style={reasonBox}>
            {reason}
          </div>
        )}
        {check && (
          <div data-close-remove-facts style={facts}>
            {(check.unmerged ?? 0) > 0 && check.mergedPr !== true && (
              <span data-close-remove-unmerged>
                {t('worktrees.finish.remove.unmerged', { count: check.unmerged, base: check.base ?? 'main' })}
              </span>
            )}
            {check.mergedPr === true && <span>{t('worktrees.finish.remove.mergedPr')}</span>}
            {check.branch && (
              <span data-close-remove-branch={keepBranch ? 'kept' : 'deleted'}>
                {keepBranch
                  ? t('worktrees.closeOffer.branchKept', { branch: check.branch })
                  : t('worktrees.closeOffer.branchDeleted', { branch: check.branch, base: check.base ?? 'main' })}
              </span>
            )}
            {check.links.length > 0 && (
              <span>{t('worktrees.finish.remove.links', { list: check.links.join(', ') })}</span>
            )}
            <span>{t('worktrees.finish.remove.history')}</span>
          </div>
        )}
      </div>
    </ProjectDialogFrame>
  );
}
