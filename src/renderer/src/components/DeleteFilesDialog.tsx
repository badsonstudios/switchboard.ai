// "Delete this?" (E43 step 8, §5.37). It names what goes: one by its name, several
// by how many, a folder with everything in it, and any of them whose text is not
// saved. They go to the Recycle Bin and nowhere else; what cannot go there is left
// where it is, and the question stays open with the reason.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { FileTrashOne } from '../../../shared/ipc/file-ops';
import { unsavedFiles } from '../lib/edit-buffer';
import { binName, refusedText, trashEntries } from '../lib/file-actions';
import { anyOf } from '../lib/file-changes';
import { announce } from '../lib/live-region';
import { nameOf, type TreeItem } from '../lib/tree-selection';
import { ProjectDialogFrame, dialogButton, primaryButton } from './ProjectDialogFrame';

/** how many are listed by name before "and more" */
const LISTED = 8;

type Refused = Extract<FileTrashOne, { ok: false }>;

export function DeleteFilesDialog(props: {
  root: string;
  items: readonly TreeItem[];
  /** closed: everything went, or the user said no */
  onClose: (went: boolean) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [left, setLeft] = React.useState(props.items);
  const [refused, setRefused] = React.useState<readonly Refused[]>([]);
  const [busy, setBusy] = React.useState(false);
  const bin = binName(t);

  const unsaved = React.useMemo(
    () => unsavedFiles().filter(anyOf(left.map((i) => i.path))),
    [left]
  );
  const folders = left.filter((i) => i.kind === 'dir').length;
  const links = left.filter((i) => i.kind === 'link').length;

  const remove = (): void => {
    if (busy) return;
    setBusy(true);
    void trashEntries({ root: props.root, paths: left.map((i) => i.path) }).then((results) => {
      const no = results.filter((r): r is Refused => !r.ok);
      const went = left.length - no.length;
      if (went > 0) announce(t('explorer.deletedSaid', { count: went, bin }));
      if (no.length === 0) {
        props.onClose(true);
        return;
      }
      setBusy(false);
      setRefused(no);
      setLeft(left.filter((i) => no.some((r) => r.path === i.path)));
    });
  };
  const cancel = (): void => {
    // what was asked of the system cannot be taken back, and its answer is owed
    if (!busy) props.onClose(false);
  };

  const title =
    left.length === 1
      ? t('explorer.deleteOne', { name: left[0].name })
      : t('explorer.deleteMany', { count: left.length });

  return (
    <ProjectDialogFrame
      testId="delete-files-dialog"
      title={title}
      onCancel={cancel}
      onAccept={remove}
      busy={busy}
      width={440}
      note={busy ? <span role="status">{t('explorer.deleting')}</span> : null}
      buttons={
        <>
          <button
            type="button"
            data-testid="delete-files-cancel"
            aria-disabled={busy || undefined}
            onClick={cancel}
            style={dialogButton}
          >
            {t('explorer.deleteCancel')}
          </button>
          <button
            type="button"
            data-autofocus
            data-testid="delete-files-go"
            aria-disabled={busy || undefined}
            onClick={remove}
            style={{ ...primaryButton(!busy), ...(busy ? {} : { color: 'var(--status-crashed-ink)' }) }}
          >
            {t(refused.length > 0 ? 'explorer.deleteAgain' : 'explorer.deleteGo')}
          </button>
        </>
      }
    >
      {refused.length > 0 ? (
        <div role="alert" data-testid="delete-files-refused" style={{ display: 'grid', gap: 4, fontSize: 12 }}>
          <div>{t('explorer.notDeleted', { count: refused.length })}</div>
          <ul style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
            {refused.slice(0, LISTED).map((r) => (
              <li key={r.path} style={{ color: 'var(--status-crashed-ink)', overflowWrap: 'anywhere' }}>
                {refusedText(t, r, nameOf(r.path))}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div style={{ fontSize: 12 }}>{t('explorer.deleteBody', { count: left.length, bin })}</div>
          {left.length > 1 ? (
            <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12, overflowWrap: 'anywhere' }}>
              {left.slice(0, LISTED).map((i) => (
                <li key={i.path}>{i.name}</li>
              ))}
              {left.length > LISTED ? <li>{t('explorer.deleteMore', { count: left.length - LISTED })}</li> : null}
            </ul>
          ) : null}
          {folders > 0 ? (
            <div data-testid="delete-files-folders" style={{ fontSize: 12 }}>
              {t('explorer.deleteFolders', { count: folders })}
            </div>
          ) : null}
          {links > 0 ? <div style={{ fontSize: 12 }}>{t('explorer.deleteLinks', { count: links })}</div> : null}
        </>
      )}
      {unsaved.length > 0 ? (
        <div
          data-testid="delete-files-unsaved"
          style={{ fontSize: 12, color: 'var(--status-crashed-ink)', overflowWrap: 'anywhere' }}
        >
          {t('explorer.deleteUnsaved', {
            count: unsaved.length,
            names: unsaved.slice(0, LISTED).map(nameOf).join(', '),
          })}
        </div>
      ) : null}
    </ProjectDialogFrame>
  );
}
