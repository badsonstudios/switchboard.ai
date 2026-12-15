// The Feed's reply folds (issue 1609): the folded set, its persistence, and
// what the Feed draws from it. The rules are `reply-folds.ts`; the row is
// `components/ReplyFoldRow.tsx`.
//
// A HOOK OF ITS OWN so the Feed takes a handful of lines: the list it hands to
// the burst folds, and one call per block to draw the row.
import React from 'react';
import type { FeedBlockDto } from './feed';
import { earlierReplyKeys, findReplies, isPrompt, layoutReplies, type ReplyFold, type ReplyOptions } from './reply-folds';
import { isDurableReplyKey, loadReplyFolds, saveReplyFolds } from './reply-fold-store';
import { TAIL_SLACK } from './feed-pin';
import { ReplyFoldRow } from '../components/ReplyFoldRow';

export interface ReplyFoldsInput {
  /** the card's durable id: where the folds are kept across a relaunch */
  cardId?: string;
  /** the live session: a new one drops the folds kept by seq */
  sessionId: string;
  /** the whole list, for the counts */
  blocks: readonly FeedBlockDto[];
  /** the list the verbosity filter left, which the folds are applied to */
  visible: readonly FeedBlockDto[];
  /** seqs find has revealed: a reply holding one is drawn open */
  revealed: ReadonlySet<number>;
  /** how paths compare, for "files changed" */
  opts: ReplyOptions;
  /** the Feed's following-the-tail state: see `useReplyFoldPin` */
  pin: ReplyFoldPin;
}

/** What the Feed hands over of its stick-to-the-tail rule (`feed-pin.ts`). */
export interface ReplyFoldPin {
  pinned: React.MutableRefObject<boolean>;
  scroller: React.RefObject<HTMLDivElement | null>;
  lastTop: React.MutableRefObject<number>;
  knownTop: React.MutableRefObject<number>;
  noteUnpin: (cause: string, delta: number, away: number) => void;
  syncOffTail: () => void;
}

export interface ReplyFolds {
  /** what the burst folds and the groups are built from */
  rendered: FeedBlockDto[];
  /** the folded keys: changes when a reply folds or unfolds */
  folded: ReadonlySet<string>;
  /** the row under a prompt, or null for any other block */
  row: (b: FeedBlockDto) => React.ReactNode;
}

export function useReplyFolds(input: ReplyFoldsInput): ReplyFolds {
  const { cardId } = input;
  const [folded, setFolded] = React.useState<ReadonlySet<string>>(() => new Set(loadReplyFolds(cardId)));
  // the callbacks below must keep one identity, or every row re-renders
  const byHeadRef = React.useRef<ReadonlyMap<number, ReplyFold>>(new Map());
  const earlierRef = React.useRef<string[]>([]);
  const pinRef = React.useRef(input.pin);
  pinRef.current = input.pin;
  /**
   * A reply SHOWN by hand unpins, exactly as opening a burst fold does
   * (`toggleFold` in FeedView, whose docblock has the whole argument): a reply
   * opened at the bottom of a conversation that is following its tail would
   * otherwise be carried up out of the window by the pin, the row you clicked
   * with it. And it records where you are reading, for the same reason.
   */
  const onShow = React.useCallback((): void => {
    const pin = pinRef.current;
    if (!pin.pinned.current) return;
    pin.noteUnpin('reply-fold', 0, 0);
    pin.pinned.current = false;
    const el = pin.scroller.current;
    if (el) pin.lastTop.current = pin.knownTop.current = el.scrollTop;
  }, []);

  const update = React.useCallback(
    (next: (prev: ReadonlySet<string>) => ReadonlySet<string>): void => {
      setFolded((prev) => {
        const out = next(prev);
        if (out !== prev) saveReplyFolds(cardId, out);
        return out;
      });
    },
    [cardId]
  );

  // A different session in the card: a fold kept by seq named a block of the
  // conversation that was here before. The durable ones stay, and match the
  // new conversation's prompts only if they are the same prompts (a resume).
  React.useEffect(() => {
    setFolded((prev) => {
      const kept = [...prev].filter(isDurableReplyKey);
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }, [input.sessionId]);

  const replies = React.useMemo(() => findReplies(input.blocks, input.opts), [input.blocks, input.opts]);
  const layout = layoutReplies(replies, input.visible, { folded, revealed: input.revealed });
  byHeadRef.current = layout.byHead;
  earlierRef.current = earlierReplyKeys(replies);

  const toggle = React.useCallback(
    (head: number): void => {
      const reply = byHeadRef.current.get(head);
      if (!reply) return;
      if (reply.folded) onShow();
      update((prev) => {
        const next = new Set(prev);
        if (reply.folded) next.delete(reply.key);
        else if (reply.canFold) next.add(reply.key);
        return next;
      });
    },
    [update, onShow]
  );
  const foldAll = React.useCallback((): void => {
    const keys = earlierRef.current;
    update((prev) => {
      if (keys.every((k) => prev.has(k))) return prev;
      const next = new Set(prev);
      for (const k of keys) next.add(k);
      return next;
    });
  }, [update]);
  const unfoldAll = React.useCallback((): void => {
    onShow();
    update((prev) => (prev.size === 0 ? prev : new Set<string>()));
  }, [update, onShow]);
  /**
   * After a reply has folded or unfolded: are we back on the tail? The burst
   * folds' own check (FeedView, after `toggleFold`), asked for this state: a
   * fold changes the content's height with no scroll event, so shutting a
   * reply you had opened at the tail would leave the view on the newest
   * message with following switched off.
   */
  React.useLayoutEffect(() => {
    const pin = pinRef.current;
    const el = pin.scroller.current;
    if (el && !pin.pinned.current && el.scrollHeight - el.scrollTop - el.clientHeight <= TAIL_SLACK) {
      pin.pinned.current = true;
    }
    pin.syncOffTail();
  }, [folded]);

  const canFoldAll = earlierRef.current.length > 0;
  const row = (b: FeedBlockDto): React.ReactNode => {
    if (!isPrompt(b)) return null;
    const r = layout.byHead.get(b.seq);
    if (!r) return null;
    return (
      <ReplyFoldRow
        head={r.head}
        folded={r.folded}
        canFold={r.canFold}
        steps={r.steps}
        files={r.files}
        failed={r.failed}
        size={r.size}
        canFoldAll={canFoldAll}
        onToggle={toggle}
        onFoldAll={foldAll}
        onUnfoldAll={unfoldAll}
      />
    );
  };
  return { rendered: layout.rendered, folded, row };
}
