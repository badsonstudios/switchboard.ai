// "Read all of it": one held request, whole (issues 2203 and 2216).
//
// The bars an approval is answered from are bands. They cut a long command, and
// a short pane squeezes what is left. This window has the room they lack, and it
// cuts nothing: every field of the request, the ones no bar has a layout for too.
//
// It is drawn into the document of the card it was opened from, which is another
// one when the card is in a window of its own.
import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ContributionBoundary } from '../extensibility/boundary';
import { useArmed } from '../lib/rearm';
import { requestFields } from '../lib/request-fields';
import { dialogButton, primaryButton, ProjectDialogFrame } from './ProjectDialogFrame';

export interface ApprovalReaderProps {
  /** the document of the card it was opened from */
  doc: Document;
  /** which question it shows: an answer is taken only once that was up for a moment */
  id: string;
  /** the question, as the card asks it */
  title: string;
  input: Record<string, unknown>;
  reason?: string;
  onClose: () => void;
  /** absent: it is answered on the card, where all who ask are listed */
  onAnswer?: (decision: 'allow' | 'deny') => void;
}

export function ApprovalReader(props: ApprovalReaderProps): React.JSX.Element | null {
  const { doc, onClose } = props;
  // the window it was opened in goes: so does this, and the card can open it again
  React.useEffect(() => {
    const view = doc.defaultView;
    view?.addEventListener('pagehide', onClose);
    return () => view?.removeEventListener('pagehide', onClose);
  }, [doc, onClose]);
  return createPortal(
    // React hands a press in here to the card's own handlers too, and none of them is meant
    <div style={{ display: 'contents' }} onClick={(e) => e.stopPropagation()}>
      <ContributionBoundary id="approval-reader">
        <Reader {...props} />
      </ContributionBoundary>
    </div>,
    doc.body
  );
}

function Reader({ doc, id, title, input, reason, onClose, onAnswer }: ApprovalReaderProps): React.JSX.Element {
  const { t } = useTranslation();
  // Read in the first render: the frame takes the focus as soon as it is drawn.
  // Given back however this closes, also when the request ends under it.
  const [opener] = React.useState(() => doc.activeElement as HTMLElement | null);
  const open = React.useRef(true);
  React.useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      doc.defaultView?.requestAnimationFrame(() => {
        // not after the trial run StrictMode gives every effect
        if (!open.current && opener?.isConnected) opener.focus();
      });
    };
  }, [doc, opener]);
  const fields = React.useMemo(() => requestFields(input), [input]);
  // the second click of a double click on "Read all of it" is no answer
  const armed = useArmed(id);
  const end = React.useRef<HTMLDivElement | null>(null);
  const [below, setBelow] = React.useState(false);
  React.useEffect(() => {
    // of the window it is drawn in; without one there is only the scroll bar
    const Observer = doc.defaultView?.IntersectionObserver;
    if (!Observer || !end.current) return;
    const seen = new Observer((entries) => setBelow(!entries[entries.length - 1].isIntersecting));
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [doc]);

  return (
    <ProjectDialogFrame
      testId="approval-reader"
      title={title}
      width={820}
      onCancel={onClose}
      // a scroll bar is not enough of a sign: blank lines can stand before the part that matters
      note={below ? <strong data-approval-reader-more>{t('approval.below')}</strong> : undefined}
      buttons={
        <>
          <button type="button" data-approval-reader-close onClick={onClose} style={dialogButton}>
            {t('approval.close')}
          </button>
          {onAnswer && (
            <>
              <button
                type="button"
                data-approval-reader-deny
                disabled={!armed}
                onClick={() => onAnswer('deny')}
                style={dialogButton}
              >
                {t('approval.deny')}
              </button>
              <button
                type="button"
                data-approval-reader-allow
                disabled={!armed}
                onClick={() => onAnswer('allow')}
                style={primaryButton(armed)}
              >
                {t('approval.allow')}
              </button>
            </>
          )}
        </>
      }
    >
      {/* the focus starts on the text, so that the arrow keys and Page Down scroll it */}
      <div
        data-autofocus
        data-approval-reader-text
        role="region"
        aria-label={t('approval.readerLabel')}
        tabIndex={0}
        style={{ display: 'grid', gap: 10, minInlineSize: 0 }}
      >
        {reason && <div style={{ fontSize: 12, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{reason}</div>}
        {fields.map(({ name, text }, i) => (
          <div key={i} data-approval-reader-field={name} style={{ minInlineSize: 0 }}>
            <div style={{ fontSize: 10.5, color: 'var(--muted)', marginBlockEnd: 3, overflowWrap: 'anywhere' }}>{name}</div>
            <pre
              style={{
                margin: 0,
                padding: 8,
                background: 'var(--panel2)',
                border: '1px solid var(--border)',
                borderRadius: 4,
                fontSize: 11.5,
                fontFamily: 'var(--font-mono)',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                userSelect: 'text',
              }}
            >
              {text}
            </pre>
          </div>
        ))}
        <div ref={end} style={{ blockSize: 1 }} />
      </div>
    </ProjectDialogFrame>
  );
}

/** Which question is being read, and in which document. `null`: none. */
export interface Reading {
  id: string;
  doc: Document;
}

/** The way into it, beside the words that say why. As high as the line it stands in. */
export function ReadAllButton(props: { onRead: (doc: Document) => void }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-approval-read-all
      onClick={(e) => props.onRead(e.currentTarget.ownerDocument)}
      style={{
        flexShrink: 0,
        padding: 0,
        border: 'none',
        background: 'none',
        color: 'var(--text)',
        fontFamily: 'var(--font-ui)',
        fontSize: 11,
        lineHeight: 'inherit',
        fontWeight: 600,
        textDecoration: 'underline',
        cursor: 'pointer',
      }}
    >
      {t('approval.readAll')}
    </button>
  );
}
