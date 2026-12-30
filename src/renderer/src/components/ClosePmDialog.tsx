// "Close this PM for now, or remove it?" (issue 2380): what goes, what stays, and
// why it cannot be removed while it has work. Drawn into the window it was asked
// in, as the question about which PM to hand to is.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ContributionBoundary } from '../extensibility/boundary';
import { answerClosePm, getClosePmQuestion, removeBlockOf, removeFactsOf, subscribeClosePm, type ClosePmQuestion, type RemoveBlock } from '../lib/close-pm';
import { usePmRecord } from '../lib/pm-records';
import { sessionStore } from '../store/session-store';
import { ProjectDialogFrame, dialogButton, primaryButton } from './ProjectDialogFrame';

const BLOCK: Record<RemoveBlock, string> = {
  'job-open': 'pm.close.jobOpen',
  'job-paused': 'pm.close.jobPaused',
  'commands-run': 'pm.close.commandsRun',
};
const line: React.CSSProperties = { margin: 0, fontSize: 12, lineHeight: 1.45 };
const head: React.CSSProperties = { display: 'block' };

function ClosePmDialog(props: { ask: ClosePmQuestion }): React.JSX.Element {
  const { t } = useTranslation();
  const { id, cardId, mode } = props.ask;
  const row = React.useSyncExternalStore(
    (l) => sessionStore.subscribe(l),
    () => sessionStore.getState().sessions.find((s) => s.id === cardId)
  );
  const record = usePmRecord(cardId);
  // gone while the question stood there
  React.useEffect(() => {
    if (!row) answerClosePm(id, undefined);
  }, [row, id]);
  const block = removeBlockOf(record);
  const facts = removeFactsOf(cardId, record);
  const name = row?.title ?? '';
  const cancel = (): void => answerClosePm(id, undefined);
  const closing = mode === 'close';
  const title = closing ? (facts.running ? 'title' : 'titleNotRunning') : block ? 'titleNotYet' : 'titleRemove';
  const { stuck, unreported } = facts;
  const lost = !!facts.unsent || facts.files.length > 0 || facts.waiting > 0 || stuck.length > 0 || unreported.length > 0;
  const quoted = (names: readonly string[]): string => names.map((n) => t('pm.close.quoted', { name: n })).join(', ');
  return (
    <ProjectDialogFrame
      testId="close-pm"
      title={t(`pm.close.${title}`, { name })}
      width={460}
      onCancel={cancel}
      buttons={
        <>
          <button type="button" data-close-pm="cancel" data-autofocus={closing ? undefined : ''} onClick={cancel} style={dialogButton}>
            {t(!closing && block ? 'pm.close.ok' : 'pm.close.cancel')}
          </button>
          {(closing || !block) && (
            <button
              type="button"
              data-close-pm="remove"
              disabled={!!block}
              aria-describedby={`close-pm-remove-${id}`}
              onClick={() => answerClosePm(id, 'remove')}
              style={closing ? { ...dialogButton, ...(block ? { color: 'var(--muted)', cursor: 'default' } : {}) } : primaryButton(true)}
            >
              {t('pm.close.remove')}
            </button>
          )}
          {closing && (
            <button type="button" data-close-pm="keep" data-autofocus="" onClick={() => answerClosePm(id, 'close')} style={primaryButton(true)}>
              {t('pm.close.keep')}
            </button>
          )}
        </>
      }
    >
      {closing && (
        <p style={line}>
          <b style={head}>{t('pm.close.keep')}</b>
          {t(facts.running ? 'pm.close.keepRunning' : 'pm.close.keepNotRunning')}
        </p>
      )}
      <div id={`close-pm-remove-${id}`} style={{ display: 'grid', gap: 8 }}>
        {block ? (
          <p style={line} data-close-pm-block={block}>
            {closing && <b style={head}>{t('pm.close.remove')}</b>}
            {t(BLOCK[block])}
          </p>
        ) : (
          <>
            <p style={line}>
              {closing && <b style={head}>{t('pm.close.remove')}</b>}
              {t(facts.running ? 'pm.close.goesRunning' : 'pm.close.goes')}
            </p>
            {lost && (
              <div data-close-pm-lost style={{ ...line, display: 'grid', gap: 4, borderInlineStart: '3px solid var(--status-crashed)', paddingInlineStart: 8 }}>
                {stuck.length > 0 && <span data-close-pm-stuck>{t('pm.close.stuck', { n: stuck.length, items: quoted(stuck) })}</span>}
                {unreported.length > 0 && <span data-close-pm-unreported>{t('pm.close.unreported', { n: unreported.length, jobs: quoted(unreported) })}</span>}
                {facts.unsent && (
                  <span>
                    {t('pm.close.unsent')}
                    {facts.unsent.text !== '' && (
                      <q style={{ display: 'block', color: 'var(--muted)', overflowWrap: 'anywhere' }}>
                        {facts.unsent.text}
                        {facts.unsent.long && '…'}
                      </q>
                    )}
                  </span>
                )}
                {facts.files.length > 0 && <span>{t('pm.close.files', { names: facts.files.join(', ') })}</span>}
                {facts.waiting > 0 && <span>{t('pm.close.waiting', { n: facts.waiting })}</span>}
              </div>
            )}
            {facts.jobs > 0 && (
              <p style={line}>
                {t('pm.close.jobs', { n: facts.jobs })}
                {/* only the reports there are */}
                {facts.jobs > unreported.length && ` ${t(unreported.length > 0 ? 'pm.close.otherReports' : 'pm.close.reports', { n: facts.jobs - unreported.length })}`}
              </p>
            )}
            {facts.workers > 0 && <p style={line}>{t('pm.close.workers', { n: facts.workers })}</p>}
            <p style={line}>{t('pm.close.stays')}</p>
          </>
        )}
      </div>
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
  const ask = React.useSyncExternalStore(subscribeClosePm, getClosePmQuestion, () => null);
  React.useEffect(() => {
    if (!ask) return;
    // a window that goes takes its question with it
    const gone = (): void => answerClosePm(ask.id, undefined);
    if (!bodyOf(ask.doc)) return gone();
    const view = ask.doc.defaultView;
    view?.addEventListener('pagehide', gone);
    return () => view?.removeEventListener('pagehide', gone);
  }, [ask]);
  const body = ask && bodyOf(ask.doc);
  return ask && body ? createPortal(<ClosePmDialog key={ask.id} ask={ask} />, body) : null;
}

/** Mounted once at the root; draws nothing while there is no question. */
export function ClosePmHost(): React.JSX.Element {
  return (
    <ContributionBoundary id="close-pm">
      <Host />
    </ContributionBoundary>
  );
}
