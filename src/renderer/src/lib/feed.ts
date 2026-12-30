// Feed view visibility rules (P2-E12-07, §5.10 verbosity presets). Pure —
// the FeedView component applies these; tests pin the preset semantics.
import type { SentFiles } from '../../../shared/sent-file';
import type { SettledQuestion } from '../../../shared/ask-user-question';
import type { AiSwitchMark } from '../../../shared/ai-switch';
import type { CompactionMark } from '../../../shared/compaction';
import type { TurnStopper } from '../../../shared/sessions';
import type { CliNotice } from '../../../shared/cli-notice';

export interface FeedBlockDto {
  seq: number;
  /** `ai-switch`: the divider an AI switch draws (#1294) — see `aiSwitch`.
   *  `compaction`: where the conversation was compacted (#1259)
   *  `moved`: the agent moved into or out of a worktree (#1616)
   *  `clash`: another session uses the same port or database (#1507)
   *  `stopped`: who stopped the turn that ended here (issue 1706)
   *  `cli-notice`: a notice the engine sent about the conversation (issue 1660)
   *  `reset-continue`: the scheduled continue went when the usage limit reset (issue 1607) */
  kind:
    | 'user'
    | 'assistant'
    | 'thinking'
    | 'tool'
    | 'todos'
    | 'notice'
    | 'ai-switch'
    | 'compaction'
    | 'moved'
    | 'clash'
    | 'stopped'
    | 'cli-notice'
    | 'reset-continue';
  /** `stopped`: who stopped the turn (issue 1706). Main's twin is `main/feed/blocks.ts`. */
  stopped?: { by: TurnStopper };
  /** `cli-notice`: what the engine said about the conversation (issue 1660). Main's twin is `main/feed/blocks.ts`. */
  cliNotice?: CliNotice;
  /** `reset-continue`: when the scheduled continue went (issue 1607). Main's twin is `main/feed/blocks.ts`. */
  resetContinue?: { at: string };
  /** `clash`: what two sessions would fight over (#1507). Main's twin is `main/feed/blocks.ts`. */
  clash?: {
    resource: 'port' | 'database';
    cause: 'in-use' | 'started' | 'config';
    value: string;
    setting?: string;
    file?: string;
    other: string;
    otherFolder: string;
  };
  /** `moved`: where the agent went (#1616). Main's twin is `main/feed/blocks.ts`. */
  moved?: { to: 'worktree' | 'folder'; folder: string };
  text?: string;
  /** `ai-switch`: the card's persisted mark (#1294). Main's twin is `main/feed/blocks.ts`. */
  aiSwitch?: AiSwitchMark;
  /** `compaction`: who asked and the counts, when the CLI said (#1259) */
  compaction?: CompactionMark;
  tool?: {
    name: string;
    /** presentation class stamped by the watcher — dispatch on THIS, never
     *  the raw name (PowerShell renders like Bash; review P1 #9) */
    category?: 'shell' | 'edit' | 'read' | 'other';
    summary: string;
    detail?: string;
    description?: string;
    filePath?: string;
    oldString?: string;
    newString?: string;
    out?: string;
    /** the result came back marked an error (#1200) */
    failed?: boolean;
    /** AskUserQuestion: the questions of the call, structured (#1201) */
    questions?: SettledQuestion[];
    /** the file an edit changes, whole: what same-file edits fold on (#1271) */
    editPath?: string;
    /** every file the call names, when `filePath` does not say it all (issue 2347):
     *  read it with `toolFiles` (`shared/tool-files.ts`) */
    files?: string[];
    /** an MCP call: which server, which of its tools (#1271) */
    mcp?: { server: string; tool: string };
    /** a web search or fetch: the query, or the site (#1271) */
    web?: { kind: 'search'; query: string } | { kind: 'page'; host: string };
    /** the pictures the result carried (#1240): one handle each. The bytes
     *  stay in main; `shared/feed-picture.ts` turns a handle into a URL. */
    pictures?: string[];
    /** the files a `SendUserFile` call sent (issue 2358): a handle and a name
     *  each, and only once the CLI said they went. Main holds the paths. */
    sent?: SentFiles;
    /** `SendUserFile`: the caption of the call */
    caption?: string;
  };
  /** user: the pictures attached to this prompt (#1240), one handle each */
  pictures?: string[];
  todos?: Array<{ content: string; status: string }>;
  /**
   * notice: a turn the HARNESS injected, summarised (#704) — a background task
   * reporting an event or an ending. Nobody typed it, which is why it is not a
   * `user` block: it used to be one, and so it arrived with a NEW PROMPT
   * divider over raw XML. `raw` is the whole payload, and the expander's job.
   * The main-side shape and the recognition rule are `main/feed/injected.ts`.
   */
  notice?: {
    source: 'task-notification';
    summary: string;
    status?: string;
    raw: string;
    taskId?: string;
    outputFile?: string;
  };
  /**
   * user: what rode with this prompt (#491), counted off the message that was
   * actually sent. Absent — never `{images: 0, documents: 0}` — for a prompt
   * that carried nothing, which is what keeps the ordinary block unchanged.
   * The main-side shape and the reasoning are `main/feed/blocks.ts`.
   */
  attachments?: { images: number; documents: number };
  /** user: this prompt waited and was never sent (issue 2155). Main's twin is `main/feed/blocks.ts`. */
  notSent?: true;
  /**
   * user: the stretches of `text` that are context THIS APP injected at send
   * (#830) — `[start, end)` offsets, so `text` stays exactly what was sent.
   *
   * Only ever present for markers main minted for this session: a user can type
   * the marker and a pasted transcript can carry one, so the renderer must NOT
   * look for the shape itself. The guard and its known limits are
   * `main/feed/context-refs.ts`.
   */
  context?: Array<{ ref: string; name: string; start: number; end: number }>;
  durationMs?: number;
  sidechain: boolean;
  /**
   * Which subagent produced this block (#788). Absent on the main conversation
   * and on transcripts older than CLI 2.1.226. The GROUPING key — see
   * `feed-groups.ts`; two concurrent subagents can share a NAME, so the name
   * cannot do this job.
   */
  agentId?: string;
  /**
   * The subagent's name, on the blocks that carry one — sparser than `agentId`,
   * because the CLI writes it on `assistant` lines only. Read a run's name off
   * the run, never off its first block.
   */
  agentName?: string;
  ts?: string;
  /** user: the prompt's message id, what a folded reply is remembered by
   *  (issue 1609). Main's twin is `main/feed/blocks.ts`. */
  turnId?: string;
  /** tokens are still arriving into this block (P2-E18-10, stream sessions) */
  streaming?: boolean;
}

/** How many blocks the view holds; older ones are evicted. */
export const FEED_VIEW_CAP = 1000;

/** Insert-or-replace by seq: the watcher re-emits updated blocks (E10-06). */
export function upsertBlock(
  blocks: FeedBlockDto[],
  b: FeedBlockDto,
  cap = FEED_VIEW_CAP
): FeedBlockDto[] {
  const i = blocks.findIndex((x) => x.seq === b.seq);
  if (i >= 0) {
    const next = [...blocks];
    next[i] = b;
    return next;
  }
  // insert by seq, never append blindly: a re-emit of a block that was
  // already evicted from the capped window must not render as newest (it
  // lands back at the head and the cap slice drops it again)
  const next = [...blocks];
  const at = next.findIndex((x) => x.seq > b.seq);
  if (at < 0) next.push(b);
  else next.splice(at, 0, b);
  return next.length > cap ? next.slice(-cap) : next;
}

/**
 * Which blocks earn a timeline dot (#91, §5.10 "Block presentation").
 *
 * The dot marks an EVENT — something the session did or the user asked for.
 * A plain assistant reply is not an event, it is the answer, and Dan put it
 * plainly on 2026-07-26: "when you actually answer me and then are waiting for
 * my next prompt, I shouldn't need the dot". There the dot is noise that also
 * costs the prose its left margin.
 *
 * The GUTTER stays either way — the caller renders a spacer of the same size —
 * so the column never jumps between a dotted block and an undotted one.
 */
export function showsTimelineDot(kind: FeedBlockDto['kind']): boolean {
  // a divider is a rule across the conversation, not a step in it (#1294, #1259)
  return kind !== 'assistant' && kind !== 'ai-switch' && kind !== 'compaction';
}

export type Verbosity = 'quiet' | 'normal' | 'firehose';

/**
 * quiet = prose only · normal = prose + tools, no thinking · firehose = everything.
 *
 * A `notice` needs no arm of its own and that is the point (#704): it is an
 * EVENT, like a tool row, so it falls through `quiet`'s prose-only test and is
 * shown by `normal`. Somebody who turned the feed down to "just the
 * conversation" did not ask to be told a background command exited.
 */
export function blockVisible(b: FeedBlockDto, v: Verbosity): boolean {
  if (v === 'firehose') return true;
  // Shown at EVERY setting (#1294): which AI the conversation below it is with
  // is part of the conversation, not an event about it.
  if (b.kind === 'ai-switch') return true;
  // ...and a port or database clash warning (#1507): rare, and worth seeing
  if (b.kind === 'clash') return true;
  // ...and who stopped a turn (issue 1706): it is why the conversation ends
  // where it does, and one line
  if (b.kind === 'stopped') return true;
  // ...and a notice the engine sent about the conversation (issue 1660): the
  // AI working without part of its history is part of the conversation
  if (b.kind === 'cli-notice') return true;
  // ...and a continue the user scheduled going out (issue 1607): it is why the
  // prompt below it arrived when it did
  if (b.kind === 'reset-continue') return true;
  // ...and so is where it was compacted (#1259), for the reason the cleared
  // marker is: what the model still remembers is part of the conversation.
  // The MAIN conversation's, that is: a subagent compacting its own context
  // (none seen on disk yet) is subagent chatter, and must not read as the
  // session's divider. It still takes its place in the list, so a find's
  // ordinals are untouched; it is only not drawn below firehose.
  if (b.kind === 'compaction') return !b.sidechain;
  // ...and a file the session sent you (issue 2358): it is an answer, handed over
  if (b.tool?.sent && !b.sidechain) return true;
  if (b.kind === 'thinking') return false;
  if (v === 'quiet') return (b.kind === 'user' || b.kind === 'assistant') && !b.sidechain;
  return true; // normal (tools + todos + notices included)
}
