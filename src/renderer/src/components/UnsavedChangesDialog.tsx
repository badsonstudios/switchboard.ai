// Closing an editor with unsaved text (E43 step 5, §5.37): Save, Don't save, or
// Cancel. Escape and a click outside are Cancel. A file that cannot be saved
// keeps the question open, with the reason beside its name, so choosing Save can
// never close a tab over text that was not saved.
//
// Quitting the app asks from main (`main/unsaved-files.ts`), which is the only
// one that can hold a window open.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { baseName } from '../lib/document-kind';
import { bufferOf, saveBuffers } from '../lib/edit-buffer';
import { endUnsavedAsk, subscribeUnsavedAsk, unsavedAsk, type UnsavedAsk } from '../lib/unsaved-ask';
import { ProjectDialogFrame, dialogButton, primaryButton } from './ProjectDialogFrame';
import { problemText } from '../lib/save-problem';

function UnsavedChangesDialog(props: { ask: UnsavedAsk }): React.JSX.Element {
  const { t } = useTranslation();
  const { ask } = props;
  const [saving, setSaving] = React.useState(false);
  /** what is still unsaved, once Save has been tried */
  const [left, setLeft] = React.useState<readonly string[]>(ask.panelIds);
  const [tried, setTried] = React.useState(false);

  const finish = (): void => {
    endUnsavedAsk();
    ask.go();
  };
  const save = (): void => {
    if (saving) return;
    setSaving(true);
    void saveBuffers(left).then((still) => {
      // cancelled, or replaced, while it saved: nothing is closed
      if (unsavedAsk() !== ask) return;
      setSaving(false);
      setTried(true);
      setLeft(still);
      if (still.length === 0) finish();
    });
  };

  const files = left.map((id) => {
    const buffer = bufferOf(id);
    return {
      id,
      path: buffer?.loaded.path ?? '',
      problem: tried ? (buffer?.getState().problem ?? null) : null,
    };
  });
  const title =
    files.length === 1
      ? t('document.unsaved.titleOne', { name: baseName(files[0].path) })
      : t('document.unsaved.titleMany', { count: files.length });

  return (
    <ProjectDialogFrame
      testId="unsaved-dialog"
      title={title}
      onCancel={endUnsavedAsk}
      onAccept={save}
      width={460}
      buttons={
        <>
          <button type="button" data-testid="unsaved-cancel" onClick={endUnsavedAsk} style={dialogButton}>
            {t('document.unsaved.cancel')}
          </button>
          <button type="button" data-testid="unsaved-discard" onClick={finish} disabled={saving} style={dialogButton}>
            {t('document.unsaved.discard')}
          </button>
          <button
            type="button"
            data-autofocus
            data-testid="unsaved-save"
            onClick={save}
            aria-disabled={saving || undefined}
            style={primaryButton(!saving)}
          >
            {t('document.unsaved.save')}
          </button>
        </>
      }
    >
      <div style={{ fontSize: 12 }}>{t('document.unsaved.body')}</div>
      {files.length > 1 || files.some((f) => f.problem) ? (
        <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: 12, display: 'grid', gap: 4 }}>
          {files.map((f) => (
            <li key={f.id} title={f.path}>
              {baseName(f.path)}
              {f.problem ? (
                <div role="alert" data-testid="unsaved-problem" style={{ color: 'var(--status-crashed-ink)' }}>
                  {problemText(t, f.problem)}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </ProjectDialogFrame>
  );
}

/** Draws the question when there is one, in the window it was asked in. Mounted once. */
export function UnsavedChangesHost(): React.JSX.Element | null {
  const ask = React.useSyncExternalStore(subscribeUnsavedAsk, unsavedAsk);
  if (!ask) return null;
  // a new question is a new dialog, whatever the last one had got to
  const dialog = <UnsavedChangesDialog key={ask.seq} ask={ask} />;
  return ask.doc && ask.doc !== document && ask.doc.body ? createPortal(dialog, ask.doc.body) : dialog;
}
