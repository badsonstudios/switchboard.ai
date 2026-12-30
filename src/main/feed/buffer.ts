// The per-session Feed block buffer (P2-E18-10).
//
// Extracted from `TranscriptWatcher` alongside `blocks.ts`, and for the same
// reason: the transcript watcher and `StreamFeed` must not each grow their own
// answer to "what seq is this", "when does a thinking block learn its
// duration", "how many blocks do we keep". Those are properties of the FEED,
// not of a transport.
//
// Emission is a callback rather than a listener set: a buffer belongs to
// exactly one session and its owner already has the fan-out. Both new blocks
// and UPDATES to an existing block go out the same way, carrying the same
// `seq` — the renderer's `upsertBlock` is keyed on it (see `lib/feed.ts`), so
// re-emitting a block with a new field is how OUT sections, thinking durations
// and streamed text all reach the view.
import { BLOCK_CAP, BlockOrigin, DerivedBlock, FeedBlock, isHostLine, originOf, stamp } from './blocks';
import type { PictureData } from './picture-data';
import { feedPictures, type FeedPictureStore } from './pictures';
import { sentFiles, sentName, sentPaths, type SentFileStore } from './sent-files';
import { MAX_SENT_FILES_PER_CALL, type SendCall } from '../../shared/sent-file';
import { compactionSummaries, type CompactionSummaryStore } from './compaction-summaries';

/**
 * The longest gap between two blocks that can still be read as "how long it
 * thought for" (#395).
 *
 * A thinking block learns its duration from the NEXT block's timestamp, which
 * is only a measurement while the two belong to the same turn. Across a SEAM
 * they do not: history replayed off a transcript carries yesterday's timestamps
 * and the first live block carries now, so a conversation that happened to end
 * mid-thought renders "Thought for 50400s" the morning after — a number the
 * user is being shown as fact. The same arithmetic sits behind the transcript
 * watcher's own resume replay, which is why the bound lives here rather than in
 * either source.
 *
 * Ten minutes is chosen to be far longer than any extended-thinking block the
 * CLI produces and far shorter than the gaps a seam invents. Past it the block
 * simply keeps no duration and renders as plain "Thinking" — no claim beats a
 * wrong one.
 */
export const MAX_THINKING_GAP_MS = 10 * 60_000;

/**
 * How long a block that is taking tokens may wait before it is re-emitted
 * (#1013).
 *
 * Every `content_block_delta` used to re-emit its block at once, and a re-emit
 * carries the WHOLE accumulated text — so a turn cost one IPC message and one
 * feed render per token, and bytes quadratic in its length. MEASURED
 * (`spike/probes/1013`): a 16,000-character reply was 4,001 messages and 32 MB
 * on the wire. Holding the re-emit for 50ms makes that 3x fewer messages and
 * 3x fewer bytes at 60 tokens/sec, and 20 updates a second still reads as
 * streaming.
 *
 * Only the token path waits (`updateSoon`). Everything that says a block has
 * CHANGED STATE — it opened, it stopped, a result attached, the message
 * superseded it — still goes out at once.
 */
export const STREAM_COALESCE_MS = 50;

export class FeedBuffer {
  private readonly items: FeedBlock[] = [];
  private seq = 0;
  /** seq -> the block owed a re-emit by `updateSoon`, and the timer that pays it */
  private readonly owed = new Map<number, FeedBlock>();
  private owedTimer: ReturnType<typeof setTimeout> | undefined;
  /** tool_use id -> the block awaiting its result (bounded, see `remember`) */
  private readonly awaitingResult = new Map<string, FeedBlock>();
  /** tool_use id -> the files that call asked to send (issue 2358). Leaves with `awaitingResult`. */
  private readonly awaitingSends = new Map<string, SendCall>();
  /** see `silently` */
  private muted = false;
  /**
   * The compaction divider just pushed, still owed the CLI's summary (#1374,
   * `attachCompactionSummary`). Any later push clears it.
   */
  private awaitingSummary: FeedBlock | undefined;

  constructor(
    private readonly emit: (b: FeedBlock) => void,
    private readonly cap = BLOCK_CAP,
    /** where a message's pictures are kept (#1240); the app's one store */
    private readonly pictures: FeedPictureStore = feedPictures,
    /** where compaction summaries are kept (#1374); the app's one store */
    private readonly summaries: CompactionSummaryStore = compactionSummaries,
    /** where the paths of sent files are kept (issue 2358); the app's one store */
    private readonly sent: SentFileStore = sentFiles
  ) {}

  /**
   * Fill the buffer with `fn`'s blocks WITHOUT telling anybody (#395).
   *
   * For the one caller that provably has no audience: replaying a resumed
   * conversation happens inside `sessions:create`, before its own response has
   * told the renderer which live id this session even is — so every push would
   * cross the IPC boundary keyed to a session no panel is subscribed to, and be
   * dropped on arrival. A long conversation makes thousands of those, on the
   * boot path. The panel reads the backlog when it mounts (`transcripts:blocks`)
   * and misses nothing.
   *
   * Suppresses UPDATES too, not just pushes: a replayed tool result attaching to
   * a replayed call is the same wasted round trip.
   */
  silently<T>(fn: () => T): T {
    this.muted = true;
    try {
      return fn();
    } finally {
      this.muted = false;
    }
  }

  private fire(b: FeedBlock): void {
    // Whatever was owed for this seq is paid by this emit, which is at least as
    // new. Dropping it here is also what stops a STALE object going out late:
    // `replace` swaps in a new block under the same seq, and a held re-emit of
    // the old one would overwrite the authoritative message with the deltas.
    this.owed.delete(b.seq);
    if (!this.muted) this.emit(b);
  }

  /**
   * Re-emit a block that is taking tokens — within `STREAM_COALESCE_MS`, not now.
   *
   * The block is mutated in place by its owner, so whenever this is paid it
   * carries everything that arrived in between; nothing is lost by waiting,
   * only the intermediate copies.
   */
  updateSoon(block: FeedBlock): void {
    this.owed.set(block.seq, block);
    if (this.owedTimer !== undefined) return;
    this.owedTimer = setTimeout(() => this.flush(), STREAM_COALESCE_MS);
    // a held re-emit must never be what keeps the process alive at quit
    this.owedTimer.unref?.();
  }

  /** Pay every held re-emit now. */
  flush(): void {
    if (this.owedTimer !== undefined) clearTimeout(this.owedTimer);
    this.owedTimer = undefined;
    for (const b of [...this.owed.values()]) this.fire(b);
  }

  /** Forget every held re-emit without paying it — the blocks are going away. */
  private disown(): void {
    if (this.owedTimer !== undefined) clearTimeout(this.owedTimer);
    this.owedTimer = undefined;
    this.owed.clear();
  }

  /**
   * Add a block, assign it a seq, and emit it.
   *
   * `pictures` are the ones the message carried for this block (#1240). They
   * are KEPT here, in main, and the block is given one handle each: the block
   * is what crosses to the page, and the bytes must not.
   */
  push(b: DerivedBlock, origin: BlockOrigin, pictures?: readonly PictureData[]): FeedBlock {
    // a thinking block's duration becomes known when the NEXT block lands —
    // unless the two are separated by a seam rather than by thought
    // (MAX_THINKING_GAP_MS)
    //
    // ⚠️ **AND UNLESS THE NEXT BLOCK IS SOMEBODY ELSE'S** (#788 review). `prev`
    // is the previous block in the MERGED buffer, and the premise of this whole
    // item is that the buffer interleaves N subagent files with no ordering
    // relation between them. So agent A thinks at `T`, the next poll drains
    // agent B's file and pushes a line stamped `T+42s`, and A's block renders
    // "Thought for 42s" — a number about A produced entirely by B's clock. The
    // same thing happens at every subagent→main-conversation boundary.
    //
    // This predates #788; `BlockOrigin` is what makes it FIXABLE, because until
    // now the buffer had no way to ask whether two adjacent blocks came from
    // the same place. Both sides are `undefined` on the main conversation, so
    // the ordinary path is untouched. #395's rule in this file is "no claim
    // beats a wrong one", and a duration measured across two agents is a wrong
    // one presented as a fact.
    const prev = this.items[this.items.length - 1];
    if (prev?.agentId === origin.agentId && prev?.kind === 'thinking' && !prev.durationMs && prev.ts && b.ts) {
      const ms = Date.parse(b.ts) - Date.parse(prev.ts);
      if (Number.isFinite(ms) && ms > 0 && ms <= MAX_THINKING_GAP_MS) {
        prev.durationMs = ms;
        this.update(prev);
      }
    }
    const block = stamp(b, ++this.seq, origin);
    if (pictures && pictures.length > 0) block.pictures = this.pictures.keep(this, pictures);
    this.items.push(block);
    // A host line (#1616, #1507, issue 1706) landing between a compaction and
    // its summary must not break the pair: it is not a transcript line.
    if (block.kind === 'compaction') this.awaitingSummary = block;
    else if (!isHostLine(block)) this.awaitingSummary = undefined;
    if (this.items.length > this.cap) {
      // A block past the cap takes its pictures with it (#1240). Nothing can
      // show them again, and left in the store they would be NEWER than
      // another session's visible ones, which would then be let go first.
      for (const gone of this.items.splice(0, this.items.length - this.cap)) {
        if (gone.pictures) this.pictures.drop(gone.pictures);
        if (gone.tool?.pictures) this.pictures.drop(gone.tool.pictures);
        if (gone.tool?.sent) this.sent.drop(gone.tool.sent.files.map((f) => f.id));
        if (gone.compaction?.summaryId) this.summaries.drop(gone.compaction.summaryId);
      }
    }
    this.fire(block);
    return block;
  }

  /** Re-emit a block that was mutated in place — same seq, new contents. */
  update(block: FeedBlock): void {
    this.fire(block);
  }

  /**
   * Swap a block's whole contents, keeping its `seq` and its place in the list.
   *
   * This is how a block that was assembled from token deltas is superseded by
   * the authoritative message (P2-E18-10): the renderer upserts on seq, so the
   * bubble the user has been watching fill in is the one that finalises.
   *
   * A wholesale swap rather than a field-by-field merge, deliberately. The
   * message is authoritative about EVERYTHING, including the block's kind — a
   * streamed `tool_use` placeholder becomes a `todos` checklist, and a merge
   * would leave the tool fields behind on it. Same defect shape as the
   * field-by-field persisted-session copy that silently dropped `transport`
   * (#153): what you forget to overwrite survives, invisibly.
   */
  replace(block: FeedBlock, next: DerivedBlock): FeedBlock {
    // The ORIGIN survives the swap, and it is spread as one group rather than
    // field-by-field (#788). The message is authoritative about everything the
    // line says; it is authoritative about nothing the line CANNOT say — which
    // file this came out of, and therefore which subagent. Listing the fields
    // individually here is how the next one gets forgotten: `DerivedBlock`
    // makes `next` structurally incapable of carrying them, so there is exactly
    // one place they can come from and it is the block being replaced.
    const merged = stamp(next, block.seq, originOf(block));
    const i = this.items.indexOf(block);
    if (i >= 0) this.items[i] = merged;
    // any tool_result still waiting on the old object would attach to a block
    // that is no longer in the list
    for (const [id, held] of this.awaitingResult) {
      if (held === block) this.awaitingResult.set(id, merged);
    }
    this.fire(merged);
    return merged;
  }

  /**
   * Remember that `toolUseId`'s result should attach to `block`.
   *
   * Bounded: past 200 calls in flight the oldest mapping is forgotten. A tool
   * whose result never arrives would otherwise pin its block for the life of
   * the session, and a long session makes many of them.
   *
   * `sends`: the files the call asked to send (issue 2358), held until the
   * result says whether they went.
   */
  remember(toolUseId: string, block: FeedBlock, sends?: SendCall): void {
    this.awaitingResult.set(toolUseId, block);
    if (sends) this.awaitingSends.set(toolUseId, sends);
    if (this.awaitingResult.size > 200) {
      const first = this.awaitingResult.keys().next().value;
      if (first !== undefined) {
        this.awaitingResult.delete(first);
        this.awaitingSends.delete(first);
      }
    }
  }

  /**
   * Attach tool output to the block that asked for it. Returns true if it landed.
   *
   * The result's pictures (#1240) are kept only when it DID land: a result
   * with no block to sit on has nowhere to show them.
   *
   * So are the files a `SendUserFile` sent (issue 2358), and only when the
   * result is not an error: a call that failed or was refused sent nothing, so
   * no path of it is ever written down. `attached` is the CLI's list of where
   * those files are, read only for a call that asked to send some.
   */
  attachResult(
    toolUseId: string,
    out: string,
    failed = false,
    pictures?: readonly PictureData[],
    attached?: readonly string[],
    files?: readonly string[]
  ): boolean {
    const target = this.awaitingResult.get(toolUseId);
    if (!target?.tool || target.tool.out !== undefined) return false;
    target.tool.out = out;
    if (files) target.tool.files = [...files];
    if (failed) target.tool.failed = true;
    if (pictures && pictures.length > 0) target.tool.pictures = this.pictures.keep(this, pictures);
    const sends = this.awaitingSends.get(toolUseId);
    if (sends && !failed) {
      const shown = sentPaths(sends, attached).slice(0, MAX_SENT_FILES_PER_CALL);
      const ids = this.sent.keep(this, shown);
      const more = sends.files.length - shown.length;
      target.tool.sent = {
        files: ids.map((id, i) => ({ id, name: sentName(sends.files[i]) })),
        ...(more > 0 ? { more } : {}),
      };
    }
    this.awaitingResult.delete(toolUseId);
    this.awaitingSends.delete(toolUseId);
    this.update(target);
    return true;
  }

  /**
   * Give the compaction divider just pushed the CLI's summary of everything
   * above it (#1374). Returns true if it landed.
   *
   * KEYED BY POSITION, because that is what the CLI's frames give us. Measured
   * (`spike/findings/1026-not-for-the-live-view.md` §3, and a census of every
   * transcript on this machine for #1374): the summary is the next message
   * after its `compact_boundary` — directly after it on the stream, and after
   * only `attachment` lines in a transcript, none of which become a block. So
   * the rule is "the divider this buffer pushed LAST, if it has no summary
   * yet". Anything pushed in between breaks the pairing, and a summary that
   * finds no divider waiting attaches to nothing: no button is a smaller wrong
   * than another compaction's summary under this one.
   *
   * AND FROM THE SAME PLACE. `origin` is where the summary's line came from,
   * as for `push`: a subagent's summary never lands on the session's divider
   * (or another subagent's), even where one buffer interleaves their files.
   *
   * The TEXT stays in main (`compaction-summaries.ts`); the divider is re-emitted
   * with a handle, which is what puts "Show summary" on it.
   */
  attachCompactionSummary(text: string, origin: BlockOrigin = { sidechain: false }): boolean {
    const target = this.awaitingSummary;
    // somebody else's summary leaves the divider waiting for its own
    if (target && (target.sidechain !== origin.sidechain || target.agentId !== origin.agentId)) return false;
    this.awaitingSummary = undefined;
    if (!target?.compaction || target.compaction.summaryId !== undefined || text === '') return false;
    const summaryId = this.summaries.keep(this, text);
    if (summaryId === undefined) return false;
    target.compaction = { ...target.compaction, summaryId };
    this.update(target);
    return true;
  }

  /** Everything currently held, for a panel that is mounting (backlog replay). */
  list(): FeedBlock[] {
    return [...this.items];
  }

  get size(): number {
    return this.items.length;
  }

  /**
   * Start again from seq 1 — a corrected mis-bind, or a `/clear` that minted a
   * fresh conversation. The renderer drops its blocks on the matching reset
   * push, so the two stay in step.
   */
  reset(): void {
    // a re-emit held across the reset would land AFTER the renderer dropped its
    // blocks, and put one bubble of the old conversation back
    this.disown();
    this.items.length = 0;
    this.seq = 0;
    this.awaitingResult.clear();
    this.awaitingSends.clear();
    this.awaitingSummary = undefined;
    // the old conversation's pictures go with its blocks (#1240), and its
    // compaction summaries (#1374)
    this.pictures.dropOwner(this);
    this.sent.dropOwner(this);
    this.summaries.dropOwner(this);
  }

  /**
   * The session is gone: let go of what was kept for it (#1240). The blocks
   * are left as they are, because the owner is about to drop the buffer whole.
   */
  dispose(): void {
    this.disown();
    this.pictures.dropOwner(this);
    this.sent.dropOwner(this);
    this.summaries.dropOwner(this);
  }
}
