// Folding a whole reply under its prompt (issue 1609).
//
// In a long session, finding an earlier prompt means scrolling past screens of
// tool output. A REPLY is everything that came after one of your prompts, up to
// the next one: the text, the tool runs, the diffs, a subagent's work. Folded,
// it is one row under the prompt ("Reply · 14 steps · 3 files changed"), and
// "Fold all earlier replies" leaves just the prompts and the latest answer.
//
// ── HOW IT SITS BESIDE THE BURST FOLDS ─────────────────────────────────────
//
// The burst folds (`feed-folds.ts`, #1130 and #1200) fold a run of calls INSIDE
// a reply. This folds the reply itself, and runs FIRST: the members of a folded
// reply are left out of the list before the burst folds look at it, so a
// folded reply's bursts are not worked out at all, and an open one's are worked
// out exactly as before. Same rule as there: left out of the list outright, not
// hidden, because the Feed's off-screen skipping needs every block it draws to
// be a direct child of its group and none measured at zero.
//
// ── NOTHING IS HIDDEN FOR GOOD ─────────────────────────────────────────────
//
//  - A failure inside shows on the folded row, as a count in red ("1 failed").
//    Counted by the burst folds' own rule: a failed call is anything whose
//    result came back an error (a failed command, a denied edit), except a
//    miss while looking around, which is part of looking around.
//  - ONLY A FINISHED REPLY FOLDS: one with a later prompt after it. The issue
//    has a reply run "until the next prompt", and the latest one is where
//    everything still happening is. So something WAITING ON YOU (an approval
//    or a question is always about the turn in progress) and the reply still
//    streaming are never inside a folded reply, by construction rather than
//    by a rule that has to catch them. "Fold all earlier replies" also skips a
//    reply with a block still streaming, for a subagent's late tail.
//  - Find reaches inside: a reply with a revealed match in it is drawn open,
//    the same rule that opens a burst fold for a find jump.
//
// ── KEYED BY THE PROMPT, NOT BY ITS SEQ ────────────────────────────────────
//
// A fold is remembered across a relaunch, and a seq is renumbered by every
// replay. So a reply is keyed by its prompt's message id (`turnId`, the
// transcript line's uuid, which the live echo of the same send carries too).
// A prompt without one falls back to its timestamp, and one with neither to
// its seq, which is kept for this run only: see `durable`.
//
// ── DERIVED, NEVER STORED ──────────────────────────────────────────────────
//
// Like `feed-folds`: the list is upserted by seq and evicted at the cap, so the
// replies are worked out again on every render. One pass.
import type { FeedBlockDto } from './feed';
import { foldFamily } from './feed-folds';
import { toolFiles } from '../../../shared/tool-files';

/** One reply: what came after one prompt, up to the next. */
export interface Reply {
  /** the prompt's seq: the row is drawn under it */
  head: number;
  /** what the fold is remembered by: see `replyKey` */
  key: string;
  /** may the key be kept across a relaunch? (a seq may not) */
  durable: boolean;
  /** the seqs of the first and the last block in the reply */
  from: number;
  to: number;
  /** how many blocks the reply holds */
  size: number;
  /** tool calls, a subagent's included: the "steps" the row counts */
  steps: number;
  /** distinct files an edit changed (a failed or denied edit changed nothing) */
  files: number;
  /** calls that failed, by the burst folds' rule: see the header */
  failed: number;
  /** a block in it is still streaming */
  streaming: boolean;
  /** the reply to the LAST prompt: still the turn in progress, never folded */
  latest: boolean;
}

/** One of YOUR prompts: a reply starts after it. A subagent's task prompt is
 *  a `user` line too, and is part of the reply it was sent from. */
export function isPrompt(b: FeedBlockDto): boolean {
  return b.kind === 'user' && !b.sidechain;
}

/** What a prompt's reply is remembered by. */
export function replyKey(b: FeedBlockDto): { key: string; durable: boolean } {
  if (b.turnId) return { key: `id:${b.turnId}`, durable: true };
  if (b.ts) return { key: `ts:${b.ts}`, durable: true };
  return { key: `seq:${b.seq}`, durable: false };
}

/** How paths are compared for "files changed": as `feed-folds` does it. */
export interface ReplyOptions {
  caseInsensitivePaths?: boolean;
}

function pathKey(p: string, opts: ReplyOptions): string {
  const slashed = p.split(String.fromCharCode(92)).join('/');
  return opts.caseInsensitivePaths === true ? slashed.toLowerCase() : slashed;
}

/**
 * Every reply in a list, in order. `blocks` is the WHOLE list, not the one the
 * verbosity filter left: the counts say what the AI did, whatever is on show.
 * A prompt with nothing after it yet has no reply.
 */
export function findReplies(blocks: readonly FeedBlockDto[], opts: ReplyOptions = {}): Reply[] {
  const out: Reply[] = [];
  let lastPrompt = -1;
  let cur: Reply | null = null;
  let files = new Set<string>();
  const close = (): void => {
    if (cur && cur.size > 0) {
      cur.files = files.size;
      out.push(cur);
    }
    cur = null;
  };
  for (const b of blocks) {
    if (isPrompt(b)) {
      close();
      lastPrompt = b.seq;
      cur = {
        head: b.seq,
        ...replyKey(b),
        from: -1,
        to: -1,
        size: 0,
        steps: 0,
        files: 0,
        failed: 0,
        streaming: false,
        latest: false,
      };
      files = new Set();
      continue;
    }
    if (!cur) continue; // before the first prompt: nobody's reply
    const r: Reply = cur;
    if (r.size === 0) r.from = b.seq;
    r.to = b.seq;
    r.size += 1;
    if (b.streaming === true) r.streaming = true;
    if (b.kind !== 'tool' || !b.tool) continue;
    r.steps += 1;
    if (b.tool.failed === true) {
      if (foldFamily(b) !== 'explore') r.failed += 1;
      continue;
    }
    if (b.tool.category === 'edit') {
      for (const p of toolFiles(b.tool)) files.add(pathKey(p, opts));
    }
  }
  close();
  // a prompt with no reply yet is the last prompt too: the reply before it is
  // then finished, and may fold
  for (const r of out) r.latest = r.head === lastPrompt;
  return out;
}

/** A reply as the Feed draws it. */
export interface ReplyFold extends Reply {
  /** drawn folded: folded by the user, and nothing forces it open */
  folded: boolean;
  /** may the user fold it? Not the latest: see the header */
  canFold: boolean;
}

/** What the Feed draws once the reply folds are applied. */
export interface ReplyLayout<B> {
  /** the visible list, less the members of every folded reply */
  rendered: B[];
  /** prompt seq -> its reply */
  byHead: Map<number, ReplyFold>;
}

export interface ReplyLayoutInput {
  /** the keys the user has folded */
  folded: ReadonlySet<string>;
  /** seqs find has revealed: a reply holding one is drawn open */
  revealed: ReadonlySet<number>;
}

/** does the reply hold any of these seqs? */
function holdsAny(r: Reply, seqs: ReadonlySet<number>): boolean {
  for (const seq of seqs) if (seq >= r.from && seq <= r.to) return true;
  return false;
}

/**
 * Apply the reply folds to the visible list.
 *
 * `replies` from `findReplies` over the whole list; `visible` is the list the
 * verbosity filter left, in seq order. A reply's members are a seq RANGE, so a
 * block the filter hid needs no special case.
 */
export function layoutReplies<B extends FeedBlockDto>(
  replies: readonly Reply[],
  visible: readonly B[],
  input: ReplyLayoutInput
): ReplyLayout<B> {
  const byHead = new Map<number, ReplyFold>();
  const shut: Reply[] = [];
  for (const r of replies) {
    const canFold = !r.latest;
    const folded = canFold && input.folded.has(r.key) && !holdsAny(r, input.revealed);
    byHead.set(r.head, { ...r, folded, canFold });
    if (folded) shut.push(r);
  }
  if (shut.length === 0) return { rendered: visible as B[], byHead };
  const rendered: B[] = [];
  let i = 0;
  for (const b of visible) {
    while (i < shut.length && shut[i].to < b.seq) i += 1;
    if (i < shut.length && b.seq >= shut[i].from) continue;
    rendered.push(b);
  }
  return { rendered, byHead };
}

/**
 * The keys "Fold all earlier replies" folds: every reply but the latest, and
 * none with a block still streaming.
 */
export function earlierReplyKeys(replies: readonly Reply[]): string[] {
  return replies.filter((r) => !r.latest && !r.streaming).map((r) => r.key);
}
