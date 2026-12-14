// "Open this link in another app?" (#1658).
//
// Shown the FIRST time a link of a kind the user has not allowed is clicked in
// a reply: `vscode://…`, `obsidian://…`. Three answers — Open (this once,
// remembers nothing), Always open <kind> links (remembered; Settings ▸ General
// lists it and can take it back), Cancel. Escape and a click outside are
// Cancel. The keyboard starts on Cancel, so an Enter that was meant for
// something else opens nothing.
//
// THE LINK SHOWN IS THE LINK OPENED: the exact string main is handed, in full,
// never shortened. It wraps anywhere and scrolls inside its own box, so a very
// long link cannot push the buttons off the window or hide its own tail, and
// it is ordinary selectable text so it can be copied.
//
// Drawn into the document the link was clicked in (a popped-out card is a
// second document), through `AppLinkPromptHost`, which reads the question from
// `lib/app-link-prompt`.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ContributionBoundary } from '../extensibility/boundary';
import { useModalLayer } from '../lib/modal-layer';
import {
  answerAppLinkAsk,
  getAppLinkAsk,
  subscribeAppLinkAsk,
  type AppLinkPromptAnswer,
} from '../lib/app-link-prompt';

/**
 * How long Open and Always stay unpressable after the prompt appears. The
 * prompt arrives one round trip after the click, so the SECOND click of a
 * double-click could otherwise land on Open before the link was read —
 * browsers hold their own permission prompts back the same way. Cancel is
 * never held back.
 */
export const APP_LINK_ARM_MS = 400;

export interface AppLinkPromptProps {
  url: string;
  scheme: string;
  onAnswer: (answer: AppLinkPromptAnswer) => void;
}

const button: React.CSSProperties = {
  background: 'var(--chip)',
  color: 'var(--text)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-chip)',
  padding: '4px 12px',
  cursor: 'pointer',
  fontFamily: 'var(--font-ui)',
  fontSize: 11.5,
};

export function AppLinkPrompt(props: AppLinkPromptProps): React.JSX.Element {
  const { t } = useTranslation();
  const dialog = React.useRef<HTMLDivElement | null>(null);
  const cancelButton = React.useRef<HTMLButtonElement | null>(null);
  const { top, lift } = useModalLayer(true, dialog);
  const returnFocusTo = React.useRef<HTMLElement | null>(null);
  const [armed, setArmed] = React.useState(false);

  React.useEffect(() => {
    const view = dialog.current?.ownerDocument.defaultView ?? window;
    const timer = view.setTimeout(() => setArmed(true), APP_LINK_ARM_MS);
    return () => view.clearTimeout(timer);
  }, []);

  React.useLayoutEffect(() => {
    const doc = dialog.current?.ownerDocument ?? document;
    returnFocusTo.current = doc.activeElement as HTMLElement | null;
    cancelButton.current?.focus();
  }, []);

  const answer = (a: AppLinkPromptAnswer): void => {
    const view = dialog.current?.ownerDocument.defaultView ?? window;
    props.onAnswer(a);
    const el = returnFocusTo.current;
    view.requestAnimationFrame(() => el?.focus?.());
  };

  return (
    <div
      onMouseDown={() => answer('cancel')}
      data-no-maximize
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 51 + lift,
        background: 'var(--scrim)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingBlockStart: '10vh',
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal={top ? 'true' : undefined}
        inert={!top}
        aria-label={t('appLinks.title')}
        data-testid="app-link-prompt"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            answer('cancel');
          }
        }}
        style={{
          inlineSize: 'min(560px, 94vw)',
          // the whole dialog fits the window; the LINK box is what scrolls
          maxBlockSize: '80vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          borderRadius: 10,
          boxShadow: 'var(--tab-lift)',
          fontFamily: 'var(--font-ui)',
          color: 'var(--text)',
          outline: 'none',
        }}
      >
        <div
          style={{
            padding: '11px 14px',
            borderBlockEnd: '1px solid var(--border)',
            background: 'var(--panel2)',
            fontSize: 13,
            fontWeight: 600,
            flex: '0 0 auto',
          }}
        >
          {t('appLinks.title')}
        </div>
        <div
          style={{
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            flex: '1 1 auto',
            minBlockSize: 0,
          }}
        >
          <div style={{ fontSize: 12, color: 'var(--muted)', flex: '0 0 auto' }}>
            {t('appLinks.explain', { kind: props.scheme })}
          </div>
          <div
            data-app-link-url
            style={{
              flex: '0 1 auto',
              minBlockSize: '1.6em',
              overflow: 'auto',
              background: 'var(--panel2)',
              border: '1px solid var(--control-edge)',
              borderRadius: 6,
              padding: '6px 8px',
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              wordBreak: 'break-all',
              userSelect: 'text',
              cursor: 'text',
            }}
          >
            {props.url}
          </div>
        </div>
        <div
          style={{
            padding: '10px 14px',
            borderBlockStart: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
            gap: 8,
            flex: '0 0 auto',
          }}
        >
          <button
            ref={cancelButton}
            type="button"
            data-app-link-cancel
            onClick={() => answer('cancel')}
            style={button}
          >
            {t('appLinks.cancel')}
          </button>
          <button
            type="button"
            data-app-link-always
            disabled={!armed}
            onClick={() => answer('always')}
            style={{ ...button, cursor: armed ? 'pointer' : 'default' }}
          >
            {t('appLinks.always', { kind: props.scheme })}
          </button>
          <button
            type="button"
            data-app-link-open
            disabled={!armed}
            onClick={() => answer('once')}
            style={{ ...button, fontWeight: 600, padding: '4px 14px', cursor: armed ? 'pointer' : 'default' }}
          >
            {t('appLinks.open')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A document's body, or null for a window that has closed. */
function bodyOf(doc: Document): HTMLElement | null {
  try {
    return doc.defaultView?.closed ? null : (doc.body ?? null);
  } catch {
    return null;
  }
}

/**
 * The prompt, when there is a question, in the window that asked it. Mounted
 * once at the root of the app; keyed by the question, so a replaced question
 * is a fresh dialog with fresh focus. In a boundary that draws nothing, like
 * `PopoutSurfaces`: it draws into windows that can close under it, at the
 * root, and a throw here must not blank every session.
 */
export function AppLinkPromptHost(): React.JSX.Element {
  return (
    <ContributionBoundary id="app-link-prompt">
      <Host />
    </ContributionBoundary>
  );
}

function Host(): React.JSX.Element | null {
  const ask = React.useSyncExternalStore(subscribeAppLinkAsk, getAppLinkAsk, () => null);
  React.useEffect(() => {
    // a popout that closes with the question open: nothing to draw into, so
    // the answer is Cancel rather than a promise that never settles — both
    // when it is already gone and when it goes while the question is shown
    if (!ask) return;
    if (!bodyOf(ask.doc)) {
      answerAppLinkAsk(ask.id, 'cancel');
      return;
    }
    const view = ask.doc.defaultView;
    const gone = (): void => answerAppLinkAsk(ask.id, 'cancel');
    view?.addEventListener('pagehide', gone);
    return () => view?.removeEventListener('pagehide', gone);
  }, [ask]);
  if (!ask) return null;
  const body = bodyOf(ask.doc);
  if (!body) return null;
  return createPortal(
    <AppLinkPrompt
      key={ask.id}
      url={ask.url}
      scheme={ask.scheme}
      onAnswer={(a) => answerAppLinkAsk(ask.id, a)}
    />,
    body
  );
}
