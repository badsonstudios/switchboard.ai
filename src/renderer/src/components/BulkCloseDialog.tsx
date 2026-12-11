// The bulk closes' question when they would leave worktrees empty (#1746):
// Close all sessions, and Close other tabs in this group.
//
// Asked ONLY when `closeWorktreeOffers` (lib/close-worktree) found at least one
// worktree the close would leave with no session; otherwise the bulk close
// keeps its plain native confirm, word for word. The question is that same
// confirm's sentence; under it, one row per worktree with the single close's
// box (#1728), "Also remove the worktree <folder> (branch <branch>)", and what
// stands in the way when removing would lose work or could not be checked.
//
// A BULK ACTION NEVER PRE-TICKS A REMOVAL: every box starts off, whatever the
// single close's box was last left at. Nothing ticked = the bulk close exactly
// as it was. The branch is always kept. The sessions can always be closed.
//
// The list scrolls by itself (and the frame caps its own height), so the
// question and the buttons stay in view however many worktrees there are.
//
// Drawn in the window that asked: the caller portals it into a popped-out
// window's own document (#1214), as it does the single close's dialog.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { removeBlock, type CloseWorktreeOffer } from '../lib/close-worktree';
import { pathKey } from '../../../shared/projects';
import type { CloseWorktreeFacts } from './CloseSessionDialog';
import { refusalWords } from './FinishWorktreeDialogs';
import { ProjectDialogFrame, dialogButton, dialogLabel, primaryButton } from './ProjectDialogFrame';

export interface BulkCloseDialogProps {
  /** the plain confirm's sentence: how many sessions this closes */
  question: string;
  /** the worktrees the close would leave empty, in the order to show them */
  offers: readonly CloseWorktreeOffer[];
  /** what one worktree's row reads; `live` answers false once the dialog has gone */
  load: (offer: CloseWorktreeOffer, live: () => boolean) => Promise<CloseWorktreeFacts>;
  /** Close was pressed: the worktrees whose box was ticked AND could be (maybe none) */
  onConfirm: (remove: CloseWorktreeOffer[]) => void;
  onCancel: () => void;
}

const reasonBox: React.CSSProperties = {
  border: '1px solid var(--status-crashed-ink)',
  background: 'color-mix(in srgb, var(--status-crashed-ink) 10%, var(--panel))',
  borderRadius: 6,
  padding: '5px 8px',
  fontSize: 11.5,
};

const facts: React.CSSProperties = { fontSize: 11.5, color: 'var(--muted)', display: 'grid', gap: 2 };

/** The folder's own name, without the path. */
function folderName(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;
}

export function BulkCloseDialog(props: BulkCloseDialogProps): React.JSX.Element {
  const { t } = useTranslation();
  // per worktree (pathKey): what was read, and whether its box is ticked
  const [got, setGot] = React.useState<Record<string, CloseWorktreeFacts>>({});
  const [ticked, setTicked] = React.useState<Record<string, boolean>>({});
  // read once, when the dialog opens: the caller remounts it for a new ask
  const first = React.useRef({ offers: props.offers, load: props.load }).current;
  React.useEffect(() => {
    let live = true;
    for (const offer of first.offers) {
      const key = pathKey(offer.folder);
      void first
        .load(offer, () => live)
        .catch(() => ({ check: null, dry: null }))
        .then((f) => {
          if (live) setGot((now) => ({ ...now, [key]: f }));
        });
    }
    return () => {
      live = false;
    };
  }, [first]);

  const rows = props.offers.map((offer) => {
    const key = pathKey(offer.folder);
    const f = got[key];
    const block = removeBlock(f?.check, f?.dry);
    return { offer, key, check: f?.check, block, canTick: block === null, on: block === null && !!ticked[key] };
  });
  const removing = rows.filter((r) => r.on);

  const confirm = (): void => props.onConfirm(removing.map((r) => r.offer));

  const reasonOf = (block: ReturnType<typeof removeBlock>): string | null => {
    if (!block || block.kind === 'checking') return null;
    if (block.kind === 'dirty') {
      const shown = block.files.slice(0, 4);
      return t('worktrees.closeOffer.dirty', {
        count: block.files.length,
        files: shown.join(', ') + (block.files.length > shown.length ? ', …' : ''),
      });
    }
    if (block.kind === 'dirty-unknown') return t('worktrees.closeOffer.dirtyUnknown');
    if (block.kind === 'failed') return t('worktrees.closeOffer.failed');
    return t('worktrees.closeOffer.refused', { reason: refusalWords(t, block.code, block.detail) });
  };

  return (
    <ProjectDialogFrame
      testId="bulk-close-dialog"
      title={t('worktrees.bulkClose.title')}
      onCancel={props.onCancel}
      onAccept={confirm}
      width={540}
      buttons={
        <>
          <button type="button" data-bulk-close-cancel onClick={props.onCancel} style={dialogButton}>
            {t('worktrees.closeOffer.cancel')}
          </button>
          <button type="button" data-autofocus data-bulk-close-confirm onClick={confirm} style={primaryButton(true)}>
            {removing.length > 0
              ? t('worktrees.bulkClose.closeAndRemove', { count: removing.length })
              : t('worktrees.closeOffer.close')}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gap: 9 }}>
        <div data-bulk-close-question style={{ fontSize: 12 }}>
          {props.question}
        </div>
        <div style={dialogLabel}>{t('worktrees.bulkClose.listHeading', { count: rows.length })}</div>
        <ul
          data-bulk-close-list
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'grid',
            gap: 8,
            // a long list scrolls by itself: the question above and the
            // buttons below stay where they are
            maxBlockSize: '45vh',
            overflowY: 'auto',
          }}
        >
          {rows.map(({ offer, key, check, block, canTick, on }) => {
            const folder = folderName(offer.folder);
            const reason = reasonOf(block);
            return (
              <li
                key={key}
                data-bulk-close-worktree={folder}
                data-bulk-close-state={block === null ? 'ready' : block.kind}
                style={{ display: 'grid', gap: 4 }}
              >
                <label
                  style={{
                    display: 'flex',
                    gap: 7,
                    alignItems: 'flex-start',
                    fontSize: 12,
                    color: canTick ? 'var(--text)' : 'var(--muted)',
                  }}
                  title={offer.folder}
                >
                  <input
                    type="checkbox"
                    data-bulk-close-remove
                    checked={on}
                    disabled={!canTick}
                    onChange={(e) => setTicked((now) => ({ ...now, [key]: e.target.checked }))}
                  />
                  <span>
                    {offer.branch
                      ? t('worktrees.closeOffer.remove', { folder, branch: offer.branch })
                      : t('worktrees.closeOffer.removeNoBranch', { folder })}
                  </span>
                </label>
                <div style={{ paddingInlineStart: 21, display: 'grid', gap: 3 }}>
                  {block?.kind === 'checking' && (
                    <div data-bulk-close-checking style={dialogLabel}>
                      {t('worktrees.finish.remove.checking')}
                    </div>
                  )}
                  {reason && (
                    <div role="note" data-bulk-close-reason style={reasonBox}>
                      {reason}
                    </div>
                  )}
                  {check && (
                    <div style={facts}>
                      {(check.unmerged ?? 0) > 0 && check.mergedPr !== true && (
                        <span data-bulk-close-unmerged>
                          {t('worktrees.finish.remove.unmerged', { count: check.unmerged, base: check.base ?? 'main' })}
                        </span>
                      )}
                      {check.branch && (
                        <span data-bulk-close-branch>{t('worktrees.closeOffer.branchKept', { branch: check.branch })}</span>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </ProjectDialogFrame>
  );
}
