// The CHILD↔HOST wire contract (P2-E11-02) — the one definition both ends read.
//
// Split out of `pipe-client.ts` after review: the op name was being derived at
// the child end from the MCP tool name and compared at the host end against a
// duplicated string literal. That is two independent declarations of one
// contract, which is the drift `sessions/queries.ts` exists to prevent one
// level up — and #764 adds three more ops, so it is the moment to fix it.
//
// Node builtins only: this module is imported by the child bundle, which runs
// under ELECTRON_RUN_AS_NODE and may not touch Electron, IPC or the query core.
import { OLD_REPORT_TOOL, REPORT_TOOL } from '../../shared/started-sessions';

/**
 * Payload version, checked at the host.
 *
 * It was decorative until review pointed out that nothing read it — a stamp no
 * receiver inspects is a compatibility story, not a compatibility mechanism.
 * The host now refuses an unknown version, so widening the payload is a change
 * both ends must agree on rather than one that half-works.
 *
 * ⚠️ **STILL 1 AFTER #764, DELIBERATELY, AND THAT IS THE INTERESTING PART.**
 * That item added two ops and the note above had been read as "so bump it".
 * Bumping would have been the wrong move: a v1 child meeting a v2 host fails
 * EVERY call, including the `list_sessions` that works perfectly — whereas
 * leaving it alone costs a v1 child nothing and a v2 child one readable
 * "unknown request" from `isBusOp` if it ever met a v1 host. Adding a word to
 * the vocabulary is backwards-compatible by construction; this gate is for a
 * change to the ENVELOPE — renaming `token`, moving `op`, changing the framing
 * — where there is no graceful degradation to fall back on.
 */
export const CHANNEL_VERSION = 1;

/**
 * The operations the host answers.
 *
 * Deliberately the SAME strings as the MCP tool names — an agent-visible tool
 * and its host-side op are one concept, and giving them separate vocabularies
 * would mean a mapping table that can be wrong.
 *
 * `send_to_session` (#765) is the first op that WRITES, and it went in without
 * touching `CHANNEL_VERSION` for the reason that constant's comment gives.
 * `blackboard_remove` (#861) is the first that DESTROYS, and it went in the same
 * way and for the same reason — the gate is for envelope changes, and a new word
 * degrades to one readable "unknown request" against an older host.
 */
export const BUS_OPS = [
  'list_sessions',
  'get_session_output',
  'get_session_diff',
  'send_to_session',
  'get_session_context',
  'blackboard_publish',
  'blackboard_read',
  'blackboard_remove',
  // the caller's OWN card note (#1544): the token decides whose, never an argument
  'set_session_note',
  // the caller's own automatic WAITING note (#1544 part 4), same token rule
  'set_waiting_note',
  // a session starting a real session in its own repository (#1800)
  'start_session',
  // ...and that session's one report back, by the token rule
  REPORT_TOOL,
  OLD_REPORT_TOOL,
  // a starter closing a session it started, once it has reported or ended (#1844)
  'close_session',
  // PMs (issue 2143): a PM putting jobs on its board (issue 2254) and keeping their record...
  'start_job',
  'update_job',
  'add_items',
  'update_item',
  'merge_item',
  'end_item',
  'read_job',
  // ...and a worker session moving its own item, both by the token rule
  'set_item_stage',
  // ...and saying how the finish command went that switchboard asked it about (issue 2145)
  'command_result',
] as const;

export type BusOp = (typeof BUS_OPS)[number];

export function isBusOp(op: unknown): op is BusOp {
  return typeof op === 'string' && (BUS_OPS as readonly string[]).includes(op);
}

/** What a child sends. The token comes from a 0600 file, never from argv (S-03). */
export interface BusRequest {
  v: number;
  token: string;
  op: string;
  /** The MCP tool's own arguments, passed through. Empty for `list_sessions`. */
  args?: Record<string, unknown>;
}

/**
 * The argument name every session-addressing tool uses.
 *
 * One constant rather than the string typed into a schema, a renderer and a
 * host handler: those are three independent declarations of one contract, and
 * a rename in two of the three is a tool that silently resolves `undefined` —
 * which `SessionQueries.resolve` refuses with "session reference must be a
 * string", pointing the reader at the model rather than at us.
 */
export const SESSION_ARG = 'session';

/** `send_to_session`'s text argument — one constant for the same reason. */
export const MESSAGE_ARG = 'message';

/** `set_session_note`'s one argument: the note's text; empty clears it (#1544). */
export const NOTE_TEXT_ARG = 'text';

/**
 * `get_session_context`'s fidelity argument (#800) — one constant, same reason.
 *
 * The WORD is declared here because both ends of this channel speak it. The
 * VOCABULARY it takes is not ours to declare: it is `CONTEXT_FIDELITIES` in
 * `shared/context-drop.ts`, which the drop dialog (#799) already speaks, and
 * re-listing those three words in this file would be the second declaration
 * that this module exists to prevent. The child never validates the value —
 * `SessionQueries` does, once, and refuses with a reason naming the valid ones.
 */
export const DETAIL_ARG = 'detail_level';

/**
 * The blackboard's argument names (#796) — re-exported from `shared/blackboard.ts`
 * rather than declared twice.
 *
 * They live in `shared/` because the CAPS beside them have to: `bus-tools.ts`
 * quotes the value limit in a tool description, and the number an agent is told
 * must be the number the host enforces. Re-exported here so every other reader
 * of this channel finds its whole vocabulary in one file.
 *
 * ⚠️ **The TOOL NAMES are `blackboard_publish` / `blackboard_read`, while
 * DESIGN §5.4 writes the concept as `publish(key, value)` / `read(key)`.** A
 * deliberate deviation, recorded rather than silent: MCP tool names are what an
 * agent matches on before it ever fetches a schema (#760 §6), and a bare `read`
 * sits directly beside the CLI's own file-reading `Read`. #800 measured what
 * overlapping tools cost — the wrong pick returns a worse ANSWER rather than an
 * error, which nothing surfaces. The prefix makes the pair unmistakable and
 * keeps them adjacent in any listing.
 */
export { KEY_ARG, VALUE_ARG } from '../../shared/blackboard';
