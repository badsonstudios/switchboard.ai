// "Hand to which PM?" (issue 2352): the PMs of the project, by name, each with how
// its work stands. Drawn into the window the menu was opened in, as the question
// about app links is.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ContributionBoundary } from '../extensibility/boundary';
import { answerWhichPm, getPmQuestion, subscribePmQuestion, type PmQuestion } from '../lib/pm-picker';
import { sessionStore } from '../store/session-store';
import { PmSummary } from './PmRow';
import { ProjectDialogFrame, dialogButton } from './ProjectDialogFrame';

function PmPicker(props: { ask: PmQuestion }): React.JSX.Element {
  const { t } = useTranslation();
  const { id, pms } = props.ask;
  const sessions = React.useSyncExternalStore(
    (l) => sessionStore.subscribe(l),
    () => sessionStore.getState().sessions
  );
  const cancel = (): void => answerWhichPm(id, undefined);
  return (
    <ProjectDialogFrame
      testId="pm-picker"
      title={t('pm.pick.title')}
      blurb={t('pm.pick.blurb')}
      width={420}
      onCancel={cancel}
      buttons={
        <button type="button" onClick={cancel} style={dialogButton}>
          {t('pm.pick.cancel')}
        </button>
      }
    >
      {pms
        .flatMap((cardId) => sessions.find((s) => s.id === cardId) ?? [])
        .map((s, i) => (
          <button
            key={s.id}
            type="button"
            data-pick-pm={s.id}
            data-autofocus={i === 0 ? '' : undefined}
            onClick={() => answerWhichPm(id, s.id)}
            style={{ ...dialogButton, display: 'grid', gap: 3, textAlign: 'start', padding: '8px 10px' }}
          >
            <span style={{ fontWeight: 600, fontSize: 12 }}>{s.title}</span>
            <PmSummary cardId={s.id} />
          </button>
        ))}
    </ProjectDialogFrame>
  );
}

function bodyOf(doc: Document): HTMLElement | null {
  try {
    return doc.defaultView?.closed ? null : (doc.body ?? null);
  } catch {
    return null;
  }
}

function Host(): React.JSX.Element | null {
  const ask = React.useSyncExternalStore(subscribePmQuestion, getPmQuestion, () => null);
  React.useEffect(() => {
    if (!ask) return;
    // a window that goes takes its question with it
    const gone = (): void => answerWhichPm(ask.id, undefined);
    if (!bodyOf(ask.doc)) return gone();
    const view = ask.doc.defaultView;
    view?.addEventListener('pagehide', gone);
    return () => view?.removeEventListener('pagehide', gone);
  }, [ask]);
  const body = ask && bodyOf(ask.doc);
  return ask && body ? createPortal(<PmPicker key={ask.id} ask={ask} />, body) : null;
}

/** Mounted once at the root; draws nothing while there is no question. */
export function PmPickerHost(): React.JSX.Element {
  return (
    <ContributionBoundary id="pm-picker">
      <Host />
    </ContributionBoundary>
  );
}
