// ACP `session/update` -> the host's neutral session events (E40 item 06,
// #1289). The CONTENT half of the ACP engine: what the Feed should show. The
// lifecycle half (turn ends, the conversation id, permissions) is
// `acp-session.ts`, which owns the JSON-RPC correlation this needs none of.
//
// THE ONE THING ACP DOES NOT GIVE US is Claude's "authoritative message" —
// Claude streams deltas and then re-sends the whole reply, which the Feed
// reconciles at the same index (`feed/stream-feed.ts`). ACP sends chunks and
// nothing after them. So this keeps the open SEGMENT (one run of chunks of one
// kind) and, when it ends, sends the message the Feed expects: `chunk-close`,
// `message-end`, then a `message` carrying the whole text, which claims the
// block the chunks built. A segment ends when the kind changes, the message id
// changes, a tool call or plan arrives, a permission is asked, or the turn ends.
//
// Variant by variant, MEASURED where it says so (`spike/findings/e40-codex-acp.md`
// Q2; the rest from the ACP schema):
//
//   agent_message_chunk   measured (106)  -> text segment
//   agent_thought_chunk   spec            -> thinking segment
//   user_message_chunk    measured (6, only in a `session/load` replay) -> user block
//   tool_call             measured        -> a tool block (a `message`)
//   tool_call_update      measured        -> the tool's result, at completed/failed;
//                                            before that, what it printed and
//                                            the files it names are kept for it
//   plan                  spec            -> a todos block
//   available_commands_update  measured   -> `commands`
//   current_mode_update   spec            -> `mode` (via the session's map)
//   config_option_update  spec            -> `model` / `mode` (the session reads it)
//   usage_update          measured        -> no event; the context meter's source
//   session_info_update   measured        -> understood, silent
//   anything else                         -> logged once per type, skipped (P6)
import type { AppLine, BlockIntent, DerivedBlock, EmitIntent } from '../../feed/blocks';
import { notSentIntent, userPromptIntent } from '../../feed/blocks';
import type { PromptAttachment } from '../../../shared/prompt-attachments';
import type { ToolCategory } from '../../../shared/tool-taxonomy';
import type { CliCommand } from '../../../shared/slash-commands';
import type { EngineEvent } from '../../sessions/engine-events';
import { asObject } from './acp-protocol';
import { clipCodeUnits, clipOutput, clipToEnd } from '../../../shared/clip-text';
import { BUS_SERVER_NAME } from '../../bus/bus-paths';
import { begunName, shownText } from '../../bus/private-server-name';
import { withoutBrief } from './acp-brief';

type Obj = Record<string, unknown>;

/** Variants that are understood and say nothing here: another part of the
 *  session reads them (`usage_update`, the config/mode ones) or nothing does
 *  yet (`session_info_update`'s title and Codex's `threadStatus` hint). */
const UNDERSTOOD_ELSEWHERE = new Set([
  'usage_update',
  'session_info_update',
  'current_mode_update',
  'config_option_update',
]);

/** ACP's tool `kind` -> the Feed's presentation class. */
export function categoryOfKind(kind: unknown): ToolCategory {
  switch (kind) {
    case 'execute':
      return 'shell';
    case 'edit':
    case 'delete':
    case 'move':
      return 'edit';
    case 'read':
    case 'search':
    case 'fetch':
      return 'read';
    default:
      return 'other';
  }
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/**
 * The longest name a tool call gets. An ACP title can be the whole command
 * (Codex's is), and a script of 20,000 characters is no name: it would fill
 * everything the call is shown or handed over in (issue 2347).
 */
const TITLE_MAX = 80;

/** On one line, so that no part of a command can read as a line of the talk. */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : max > 0 ? `${clipCodeUnits(flat, max - 1)}…` : '';
}

/** What one tool call has said so far, for its result (issue 2347). */
export interface CallSoFar {
  /** every file it names, in the order it named them */
  files: string[];
  /** what it printed, its end when that is more than `OUTPUT_KEPT` */
  printed: string;
  /** the beginning of `printed` was dropped */
  cut: boolean;
  /** ACP's `kind`: an update need not repeat it */
  kind: unknown;
  /** an update named a file that was not there when the call was drawn */
  grew?: true;
}

/** How much of what a call prints is kept while it runs. More than any reader takes. */
const OUTPUT_KEPT = 16_000;

/**
 * The files an update names: every path in its `locations`, and every diff's.
 * Both, because neither has to have them all: Codex's adapter leaves the diff out
 * for a file that is too large for one (or that it cannot read as one patch), and
 * an agent may send a diff with no location. A SEARCH'S locations are its hits, which nobody has opened.
 */
function namedFiles(u: Obj, kind: unknown): string[] {
  const paths = (list: unknown, pick: (o: Obj) => unknown): string[] =>
    (Array.isArray(list) ? list : []).flatMap((x) => {
      const o = asObject(x);
      const p = o ? str(pick(o)) : undefined;
      return p === undefined ? [] : [p];
    });
  const located = kind === 'search' ? [] : paths(u.locations, (o) => o.path);
  return [...new Set([...located, ...paths(u.content, (o) => (o.type === 'diff' ? o.path : undefined))])];
}

/**
 * What a command printed, as Codex's adapter sends it (READ IN ITS SOURCE,
 * 2.18.0: `AcpToolCallRenderer`, `CommandReporter`): `_meta.terminal_output_delta
 * .data` on updates of the call that ran it, each piece to be ADDED to the ones
 * before (its `terminal_id` is the call's own id). The finishing update then has
 *   - nothing, when all of it was streamed;
 *   - all of it as one such piece, when none was;
 *   - all of it as text in `content`, when only a part was: that REPLACES the
 *     pieces (`toolResult`).
 * It does this for a client that offers no terminal, which is us.
 */
function printedIn(u: Obj): string {
  const data = asObject(asObject(u._meta)?.terminal_output_delta)?.data;
  return typeof data === 'string' ? data : '';
}

/** The text of a content block, when it has one (`{type:"text", text}`). */
function contentText(c: unknown): string | undefined {
  const o = asObject(c);
  return o?.type === 'text' && typeof o.text === 'string' ? o.text : undefined;
}

/**
 * A `tool_call` as a Feed tool block. `toolCallId` is both the result's
 * address (`toolUseId`) and the block's identity (`srcId`), as a Claude
 * `tool_use.id` is.
 *
 * ⚠️ A SHELL CALL CARRIES `{type:"terminal", terminalId}` CONTENT EVEN THOUGH WE
 * DECLARED `terminal:false` (measured). That content is ignored: we never
 * offered to carry a terminal, so we never wait for one. The command comes from
 * `rawInput.command`; what it printed and its exit code from the updates'
 * `_meta` (`printedIn`, `toolResult`).
 *
 * ONE CALL CAN CHANGE MANY FILES (Codex sends a whole patch as one). The card
 * shows the first diff, `files` names them all, and so does `summary`.
 */
export function toolBlock(u: Obj, caps: { detail: number; summary: number; edit: number }): EmitIntent | null {
  const id = str(u.toolCallId);
  if (!id) return null;
  const input = asObject(u.rawInput) ?? {};
  const name = oneLine(str(u.title) ?? str(u.kind) ?? 'tool', TITLE_MAX) || 'tool';
  const files = namedFiles(u, u.kind);
  const location = asObject(Array.isArray(u.locations) ? u.locations[0] : undefined);
  const command = Array.isArray(input.command)
    ? input.command.filter((p) => typeof p === 'string').join(' ')
    : input.command;
  const primary = command ?? location?.path ?? input.path ?? input.file_path ?? u.title;
  const tool: NonNullable<DerivedBlock['tool']> = {
    name,
    category: categoryOfKind(u.kind),
    summary: typeof primary === 'string' ? oneLine(primary, caps.summary) : '',
  };
  if (files.length > 1 && command === undefined) {
    const more = ` and ${files.length - 1} more file${files.length === 2 ? '' : 's'}`;
    tool.summary = `${oneLine(files[0], caps.summary - more.length)}${more}`;
  }
  if (caps.detail !== 0 && Object.keys(input).length > 0) {
    try {
      const json = JSON.stringify(input, null, 2);
      tool.detail = json === undefined ? undefined : clipCodeUnits(json, caps.detail);
    } catch {
      /* an input that cannot be serialised shows no detail */
    }
  }
  // An edit's diff, when the agent sent one (`{type:"diff", path, oldText, newText}`).
  for (const c of Array.isArray(u.content) ? u.content : []) {
    const d = asObject(c);
    if (d?.type !== 'diff' || typeof d.path !== 'string') continue;
    tool.filePath = d.path;
    tool.editPath = d.path;
    if (typeof d.oldText === 'string') tool.oldString = clipCodeUnits(d.oldText, caps.edit);
    if (typeof d.newText === 'string') tool.newString = clipCodeUnits(d.newText, caps.edit);
    break;
  }
  if (files.length > 1 || (files.length === 1 && files[0] !== tool.filePath)) tool.files = files;
  return {
    t: 'block',
    block: { kind: 'tool', tool, srcId: `tool:${id}` },
    index: 0,
    toolUseId: id,
  };
}

/**
 * A finished tool call's output, or `null` while it is still running.
 *
 * What it says, in order: the text the content carried, or else what the call
 * printed (`printedIn`); a line per file it changed; the exit code, from
 * `_meta.terminal_exit` (measured) or, for a command with no terminal, from
 * `rawOutput.exit_code`; failing all of those, `rawOutput` (an MCP call's
 * result). `failed` is the status's word, not a reading of the text, and a
 * change that failed is not said to have been made.
 */
export function toolResult(u: Obj, detailCap: number, call?: CallSoFar): BlockIntent | null {
  const id = str(u.toolCallId);
  if (!id || (u.status !== 'completed' && u.status !== 'failed')) return null;
  const parts: string[] = [];
  const edited = new Set<string>();
  for (const c of Array.isArray(u.content) ? u.content : []) {
    const o = asObject(c);
    if (o?.type === 'content') {
      // no blank line between an output and what is said after it
      const t = contentText(o.content)?.trimEnd();
      if (t) parts.push(t);
    } else if (o?.type === 'diff' && typeof o.path === 'string') {
      edited.add(o.path);
    }
  }
  const printed = parts.length === 0 && call ? call.printed.trimEnd() : '';
  if (printed) parts.push(printed);
  // one file is what the call is about already, and its card says it
  if (call && categoryOfKind(call.kind) === 'edit' && call.files.length > 1) call.files.forEach((f) => edited.add(f));
  if (u.status === 'completed') parts.push(...[...edited].map((f) => `Edited ${f}`));
  const raw = asObject(u.rawOutput);
  const exit = asObject(asObject(u._meta)?.terminal_exit)?.exit_code ?? raw?.exit_code;
  if (typeof exit === 'number') parts.push(`Exit code ${exit}`);
  const onlyExit = raw !== undefined && 'exit_code' in raw && Object.keys(raw).length === 1;
  if (parts.length === 0 && !onlyExit && u.rawOutput !== undefined && u.rawOutput !== null) {
    const raw = u.rawOutput;
    const result = asObject(asObject(raw)?.result);
    const fromMcp = Array.isArray(result?.content)
      ? result.content
          .map(contentText)
          .filter((t): t is string => !!t)
          .join('\n')
      : '';
    if (typeof raw === 'string') parts.push(raw);
    else if (fromMcp) parts.push(fromMcp);
    else {
      try {
        parts.push(JSON.stringify(raw, null, 2) ?? '');
      } catch {
        /* nothing readable */
      }
    }
  }
  return {
    t: 'tool-result',
    toolUseId: id,
    out: clipOutput(parts.join('\n'), detailCap, printed !== '' && call?.cut === true),
    ...(u.status === 'failed' ? { failed: true as const } : {}),
    ...(call?.grew ? { files: call.files } : {}),
  };
}

/** `available_commands_update` as a `commands` event (a REPLACEMENT list). */
export function commandsEvent(u: Obj): EngineEvent | null {
  if (!Array.isArray(u.availableCommands)) return null;
  const commands: CliCommand[] = [];
  for (const c of u.availableCommands) {
    const o = asObject(c);
    const name = str(o?.name)?.replace(/^\//, '');
    if (!name) continue;
    commands.push({
      name,
      ...(typeof o?.description === 'string' ? { description: o.description } : {}),
    });
  }
  return {
    type: 'commands',
    commands,
    dropped: u.availableCommands.length - commands.length,
  };
}

type SegmentKind = 'text' | 'thinking' | 'user';

interface Segment {
  kind: SegmentKind;
  text: string;
  messageId?: string;
}

/**
 * One session's content translation. Stateful (the open segment, the tool
 * calls already shown), so one per session.
 */
export class AcpContent {
  private segment: Segment | undefined;
  /** tool calls already drawn, so a re-sent `tool_call` does not draw twice; a finished one keeps nothing */
  private readonly tools = new Map<string, CallSoFar | undefined>();
  /** results already attached, so a second terminal update does not re-attach */
  private readonly finished = new Set<string>();
  /** the end of the open segment that may be the first half of a private name of our server (issue 2430) */
  private half = '';
  /** ...and the part of it that has not been shown: only what is not in the name to show, too */
  private held = '';

  /**
   * One `session/update`'s `update` object. `null` for a variant this does not
   * know (the caller reports it once); `[]` for one it knows and has nothing
   * to say about.
   */
  update(u: Obj): EngineEvent[] | null {
    const variant = typeof u.sessionUpdate === 'string' ? u.sessionUpdate : '';
    switch (variant) {
      case 'agent_message_chunk':
        return this.chunk('text', u);
      case 'agent_thought_chunk':
        return this.chunk('thinking', u);
      case 'user_message_chunk':
        return this.chunk('user', u);
      case 'tool_call':
        return this.toolCall(u);
      case 'tool_call_update':
        return this.toolCallUpdate(u);
      case 'plan':
        return [...this.flush(), ...this.plan(u)];
      case 'available_commands_update': {
        const ev = commandsEvent(u);
        return ev ? [ev] : [];
      }
      default:
        return UNDERSTOOD_ELSEWHERE.has(variant) ? [] : null;
    }
  }

  /** The user's own prompt (ACP does not echo it back), after whatever was open. */
  userPrompt(text: string): EngineEvent[] {
    const ts = new Date().toISOString();
    return [
      ...this.flush(),
      {
        type: 'message',
        role: 'user',
        unstreamed: false,
        derive: (caps, ctx) => {
          const intent = userPromptIntent(text, ts, caps, ctx);
          return intent ? [intent] : [];
        },
      },
    ];
  }

  /** A prompt the agent will never get (`AcpSession.dropQueued`): the user's words, marked as not sent. */
  notSent(text: string, attachments: readonly PromptAttachment[]): EngineEvent[] {
    const ts = new Date().toISOString();
    return [
      ...this.flush(),
      {
        type: 'message',
        role: 'user',
        unstreamed: false,
        derive: (caps, ctx) => [notSentIntent(text, attachments, ts, caps, ctx)],
      },
    ];
  }

  /**
   * A visible line for something that went wrong — a failed prompt, a session
   * that could not be opened. Drawn as the AI's reply, because it IS what came
   * back, and marked `fromApp`, because the AI did not say it: whoever takes
   * this session's work over must not read it as the AI's words (issue 2347).
   * `turn-failed` when it says why a turn was not done: that is passed on.
   */
  notice(text: string, about: AppLine = 'note'): EngineEvent[] {
    const ts = new Date().toISOString();
    return [
      ...this.flush(),
      { type: 'message-start' },
      {
        type: 'message',
        role: 'assistant',
        unstreamed: true,
        derive: (caps) => [
          {
            t: 'block',
            block: { kind: 'assistant', text: clipCodeUnits(text, caps.text), ts, fromApp: about },
          },
        ],
      },
    ];
  }

  /** Close whatever segment is open (see the header). */
  flush(): EngineEvent[] {
    const seg = this.segment;
    this.segment = undefined;
    if (!seg) return [];
    // it was not that name after all
    const rest = this.held;
    this.held = '';
    this.half = '';
    seg.text += rest;
    const ts = new Date().toISOString();
    if (seg.kind === 'user') {
      // a replay brings back what the app put in front of the user's words, too
      const text = withoutBrief(seg.text);
      return [
        {
          type: 'message',
          role: 'user',
          unstreamed: false,
          derive: (caps, ctx) => {
            const intent = userPromptIntent(text, ts, caps, ctx);
            return intent ? [intent] : [];
          },
        },
      ];
    }
    const kind = seg.kind === 'thinking' ? 'thinking' : 'assistant';
    const srcId = seg.messageId !== undefined ? { srcId: `msg:${seg.messageId}` } : {};
    const text = seg.text;
    return [
      ...(rest ? [{ type: 'chunk', index: 0, kind: seg.kind, text: rest } as EngineEvent] : []),
      { type: 'chunk-close', index: 0 },
      { type: 'message-end' },
      {
        type: 'message',
        role: 'assistant',
        unstreamed: false,
        derive: (caps) =>
          text.trim()
            ? [
                {
                  t: 'block',
                  block: { kind, text: clipCodeUnits(text, caps.text), ts, ...srcId },
                  index: 0,
                },
              ]
            : [],
      },
    ];
  }

  private chunk(kind: SegmentKind, u: Obj): EngineEvent[] {
    const piece = contentText(u.content);
    // an image or a resource link: nothing the Feed can draw as prose
    if (piece === undefined || piece === '') return [];
    const messageId = str(u.messageId);
    const out: EngineEvent[] = [];
    const open = this.segment;
    if (
      open &&
      (open.kind !== kind || (messageId !== undefined && open.messageId !== undefined && open.messageId !== messageId))
    ) {
      out.push(...this.flush());
    }
    if (!this.segment) {
      this.segment = {
        kind,
        text: '',
        ...(messageId !== undefined ? { messageId } : {}),
      };
      if (kind !== 'user') out.push({ type: 'message-start' }, { type: 'chunk-open', index: 0, kind });
    }
    const shown = this.shown(piece);
    this.segment.text += shown;
    if (kind !== 'user' && shown) out.push({ type: 'chunk', index: 0, kind, text: shown });
    return out;
  }

  /**
   * The next piece of the open segment with our server's name put right, also when it
   * was cut in two. The private name BEGINS with the one that is shown, so that much
   * goes out at once: nearly every reply ends in some letter of it, and what is held
   * to the end of a turn comes too late for whoever reads the reply at "done".
   */
  private shown(piece: string): string {
    const out = Math.min(this.half.length, BUS_SERVER_NAME.length);
    const text = shownText(this.half + piece);
    this.half = text.slice(text.length - begunName(text));
    this.held = this.half.slice(BUS_SERVER_NAME.length);
    return text.slice(out, text.length - this.held.length);
  }

  private toolCall(u: Obj): EngineEvent[] {
    const id = str(u.toolCallId);
    if (!id) return [];
    // A tool_call for an id already drawn is an update in all but name.
    if (this.tools.has(id)) return this.toolCallUpdate(u);
    this.tools.set(id, { files: namedFiles(u, u.kind), printed: '', cut: false, kind: u.kind });
    this.keep(id, u);
    const out = [...this.flush(), { type: 'message-start' } as EngineEvent];
    out.push({
      type: 'message',
      role: 'assistant',
      unstreamed: false,
      derive: (caps) => {
        const intent = toolBlock(u, caps);
        return intent
          ? [
              {
                ...intent,
                block: { ...intent.block, ts: new Date().toISOString() },
              },
            ]
          : [];
      },
    });
    // a tool call can arrive already finished (a replay does this)
    const done = this.result(u);
    return done ? [...out, done] : out;
  }

  private toolCallUpdate(u: Obj): EngineEvent[] {
    const id = str(u.toolCallId);
    if (id !== undefined) this.keep(id, u);
    const done = this.result(u);
    return done ? [...this.flush(), done] : [];
  }

  /** Keep what this update adds to its call. */
  private keep(id: string, u: Obj): void {
    const call = this.tools.get(id);
    if (!call) return;
    call.kind = u.kind ?? call.kind;
    const printed = printedIn(u);
    if (printed) {
      call.printed += printed;
      // not at every piece: a long build sends thousands
      if (call.printed.length > 2 * OUTPUT_KEPT) {
        call.printed = clipToEnd(call.printed, OUTPUT_KEPT);
        call.cut = true;
      }
    }
    const fresh = namedFiles(u, call.kind).filter((f) => !call.files.includes(f));
    if (fresh.length === 0) return;
    call.files.push(...fresh);
    call.grew = true;
  }

  private result(u: Obj): EngineEvent | null {
    const id = str(u.toolCallId);
    if (!id || this.finished.has(id) || (u.status !== 'completed' && u.status !== 'failed')) return null;
    this.finished.add(id);
    const call = this.tools.get(id);
    if (call) {
      this.tools.set(id, undefined);
      // it came in pieces, so the name could be cut in two
      call.printed = shownText(call.printed);
    }
    return {
      type: 'message',
      role: 'user',
      unstreamed: false,
      derive: (caps) => {
        const r = toolResult(u, caps.detail, call);
        return r ? [r] : [];
      },
    };
  }

  private plan(u: Obj): EngineEvent[] {
    if (!Array.isArray(u.entries)) return [];
    const entries = u.entries;
    const ts = new Date().toISOString();
    return [
      { type: 'message-start' },
      {
        type: 'message',
        role: 'assistant',
        unstreamed: false,
        derive: (caps) => [
          {
            t: 'block',
            block: {
              kind: 'todos',
              ts,
              todos: entries.slice(0, caps.todos).map((e) => {
                const o = asObject(e) ?? {};
                return {
                  content: typeof o.content === 'string' ? o.content : '',
                  status: typeof o.status === 'string' ? o.status : 'pending',
                };
              }),
            },
          },
        ],
      },
    ];
  }
}
