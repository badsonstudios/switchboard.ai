// On the panel of a session that has ended (issue 2155): the messages that
// were still waiting and were never sent. They are in its conversation too,
// marked as not sent, but this panel covers that, and a Restart starts a new
// conversation view without them.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { answered } from '../../../shared/ipc/refusal';
import type { FeedBlockDto } from '../lib/feed';
import { promptsOf, type PromptEntry } from '../lib/prompt-history';
import { copyText } from '../lib/session-menu';

export function NotSentByEndedSession({ sessionId }: { sessionId: string | undefined }): React.JSX.Element | null {
  const { t } = useTranslation();
  const [unsent, setUnsent] = React.useState<PromptEntry[]>([]);
  const [copied, setCopied] = React.useState<number>();
  React.useEffect(() => {
    setUnsent([]);
    if (!sessionId) return;
    let gone = false;
    // read once: main puts them in the conversation before it says the session ended
    void window.switchboard.transcripts
      .blocks?.(sessionId)
      .then((raw) => {
        const all = answered(raw);
        if (gone || !Array.isArray(all)) return;
        const mine = (all as FeedBlockDto[]).filter((b) => b.kind === 'user' && !b.sidechain);
        // since the last one that did go out: an older one was stopped, and the user went on from there
        const from = mine.findLastIndex((b) => !b.notSent) + 1;
        setUnsent(promptsOf(mine.slice(from)).reverse());
      })
      .catch(() => {
        /* fail-open: they are still in the conversation behind this panel */
      });
    return () => void (gone = true);
  }, [sessionId]);
  if (unsent.length === 0) return null;
  return (
    <div data-testid="card-not-sent" style={{ marginBlockStart: 12, maxInlineSize: 340, marginInline: 'auto', display: 'grid', gap: 6 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)' }}>{t('grid.notSent', { count: unsent.length })}</div>
      {unsent.map((p) => (
        <div
          key={p.seq}
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            background: 'var(--panel)',
            padding: '6px 10px',
            display: 'grid',
            gap: 6,
            justifyItems: 'end',
          }}
        >
          <div
            data-select="text"
            style={{
              justifySelf: 'stretch',
              textAlign: 'start',
              fontSize: 11.5,
              color: 'var(--text)',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              maxBlockSize: 120,
              overflowY: 'auto',
            }}
          >
            {p.text}
          </div>
          <button
            onClick={(e) => {
              copyText(e.currentTarget.ownerDocument.defaultView ?? window, p.recall);
              setCopied(p.seq);
            }}
            style={{
              background: 'transparent',
              border: '1px solid var(--control-edge)',
              borderRadius: 6,
              color: 'var(--text)',
              cursor: 'pointer',
              fontSize: 11,
              padding: '2px 10px',
            }}
          >
            {t(copied === p.seq ? 'grid.notSentCopied' : 'grid.notSentCopy')}
          </button>
        </div>
      ))}
    </div>
  );
}
