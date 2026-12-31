// The stream-json fake's PROTOCOL, separated from its plumbing (P2-E18-04).
//
// Split out for the same reason `ndjson.ts` is split out of `stream-service.ts`:
// the interesting behaviour should be testable without spawning anything. The
// CI unit job does not run a build, so a test that spawned the compiled CLI
// could only ever skip there — and a test that silently does not run is worse
// than no test (the #107 lesson). Everything meaningful lives here and is
// exercised synchronously; `fake-stream-cli.ts` is the ~30 lines of stdin/stdout
// wiring, proven end-to-end by `npm run check:fake-stream`.
//
// Every message shape is copied from what the REAL CLI emitted during S-10
// (`spike/s10/probe-*.cjs` + the findings note), not invented.

import path from 'path';
import { deflateSync } from 'zlib';
import { errorText } from '../../shared/error-text';
import { ASK_USER_QUESTION_TOOL } from '../../shared/ask-user-question';
import { EXIT_PLAN_MODE_TOOL } from '../../shared/plan-mode';
import { asDisplayString } from '../../shared/display-string';
import { COMMAND_RESULT_TOOL_FULL } from '../../shared/pm-tools';
import { FAKE_SESSION_ID } from './fake-stream-ids';

export type OutMessage = Record<string, unknown>;

/**
 * The two questions `!ask` raises, copied from a REAL capture (#563) —
 * `spike/findings/artifacts/s11/ask-user-question-answer.json`.
 *
 * One of each arity on purpose. A fake that only ever produced `multiSelect:
 * false` would leave the panel's checkbox half — and the comma-joined answer
 * string that only multi-select can produce — with no end-to-end proof at all.
 */
/**
 * What this fake's `list_models` offers, and the only ids its `set_model`
 * accepts (#721).
 *
 * Shapes copied from the REAL `list_models` payload (CLI 2.1.245, see
 * `docs/reference-implementations.md` §1.2.2) so a consumer that reads
 * `displayName`/`description` is exercised rather than merely compiled.
 *
 * `claude-fake-1` is here on purpose: it is the model `system:init` reports
 * before anything is switched, and a list that omitted it would be a list you
 * could switch away from and never back to.
 */
/** #1115: the levels the real CLI lists for its current models (2.1.288). */
const FAKE_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export const FAKE_MODELS = [
  {
    value: 'claude-fake-1',
    resolvedModel: 'claude-fake-1',
    displayName: 'Fake (default)',
    supportsEffort: true,
    supportedEffortLevels: FAKE_LEVELS,
  },
  {
    value: 'default',
    resolvedModel: 'claude-opus-5[1m]',
    displayName: 'Default (recommended)',
    description: 'Opus 5 with 1M context · Best for everyday, complex tasks',
    supportsEffort: true,
    supportedEffortLevels: FAKE_LEVELS,
  },
  {
    value: 'sonnet',
    resolvedModel: 'claude-sonnet-5',
    displayName: 'Sonnet',
    supportsEffort: true,
    // one model with a SHORTER list, as the real 4.6 models have: a consumer
    // that offered every model the same levels would not be caught otherwise
    supportedEffortLevels: ['low', 'medium', 'high'],
  },
  // NO effort keys at all, which is the real Haiku 4.5 payload: not `false`,
  // absent.
  { value: 'haiku', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku' },
] as const;

export const FAKE_QUESTION_ONE = {
  question: 'Which colour do you prefer?',
  header: 'Colour',
  options: [
    { label: 'Red', description: 'Prefer red' },
    { label: 'Green', description: 'Prefer green' },
    { label: 'Blue', description: 'Prefer blue' },
  ],
  multiSelect: false,
};

export const FAKE_QUESTION_MANY = {
  question: 'Which of these languages do you use?',
  header: 'Languages',
  options: [
    { label: 'TypeScript', description: 'You use TypeScript' },
    { label: 'Rust', description: 'You use Rust' },
    { label: 'Go', description: 'You use Go' },
    { label: 'Python', description: 'You use Python' },
  ],
  multiSelect: true,
};

/** What the CLI writes back for `!asked`: the first answered, the second skipped. */
export const FAKE_ASKED_RESULT =
  'Your questions have been answered: "Which colour do you prefer?"="Red". You can now continue with these answers in mind.';

/** The side effects the protocol needs, injected so tests can observe them. */
/** One tool call in a turn, and what came back from it if anything did. */
export interface FakeToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** the tool's output — a `tool_result` is emitted for every call that has one */
  result?: string;
  /** the result is an error (#1200). The real CLI writes `is_error` on every
   *  result, true or false (spike/findings/1200-is-error-on-a-tool-result.md) */
  isError?: boolean;
  /**
   * Pictures the result carries (#1240). With any, the result's `content` is
   * the ARRAY form: the text item (when there is text) and then one `image`
   * item each, which is how a `Read` of a picture and an MCP screenshot both
   * come back.
   */
  pictures?: Array<{ mediaType: string; data: string }>;
  /**
   * The tool's STRUCTURED output, sent beside the result as the frame's
   * `tool_use_result` — what the real CLI does for every tool (#1616 measured
   * it for the worktree tools, `spike/probes/1616/`).
   */
  toolUseResult?: Record<string, unknown>;
}

/**
 * What `/compact` leaves in place of the conversation (#1026): the opening of
 * the real CLI's own summary, word for word, and a marker a test can find.
 */
export const FAKE_COMPACT_SUMMARY =
  'This session is being continued from a previous conversation that ran out of context. ' +
  'The summary below covers the earlier portion of the conversation.\n\nSummary:\n' +
  '1. Primary Request and Intent:\n   FAKE-COMPACT-SUMMARY';

/** A real 2x1 PNG (one red pixel, one blue), base64: what `!shot` returns. */
export const FAKE_SHOT_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==';

/**
 * A real PNG of one flat colour at this size, base64: the LARGE picture
 * `!shot` returns, so the host has something to draw small. Built rather than
 * pasted because a 1200 x 800 picture is a few hundred bytes of zeros deflated
 * and a wall of base64 otherwise.
 */
export function fakeFlatPng(width: number, height: number): string {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer): number => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB
  // every row: filter byte 0, then the same blue-grey pixel across
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([0x5b, 0x7f, 0xa6], 1 + x * 3);
  const rows = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

/**
 * A scripted answer to one prompt (#1082).
 *
 * Every other stimulus here is a `!verb`, which is right for a test and wrong
 * for a PICTURE: the manual's screenshots are taken of this fake, and a feed
 * whose first line is `!tools` followed by `STREAM_PROSE answer` teaches a
 * reader nothing about what a session looks like. A script maps an ordinary
 * sentence to an ordinary-looking turn, built from the same emitters the verbs
 * use — so the wire shapes stay the measured ones and only the words change.
 */
/**
 * What the fake's MCP control verbs answer (#1420), from the file named by
 * `SWITCHBOARD_FAKE_MCP`. OPT-IN, like `SWITCHBOARD_FAKE_SCRIPT`.
 *
 * SHAPES ARE THE REAL CLI'S, not invented: `mcp_status`'s `{ mcpServers: [{
 * name, status, scope, config }] }` was measured in #729, and
 * `mcp_authenticate`'s success `{ authUrl, requiresUserAction,
 * callbackExpected, redirectScheme, state, callbackPort? }` was read off the
 * PATH CLI 2.1.288 (quoted in `main/mcp/sign-in.ts`). The fake does not invent
 * the CONTENT either: the spec writes the answer it wants, so the claim under
 * test is only that the host does the right thing with it.
 */
export interface FakeMcpScript {
  /** the `mcpServers` array `mcp_status` answers with */
  status: Array<Record<string, unknown>>;
  /** per server name: the success `response` body `mcp_authenticate` answers.
   *  A name with no entry is refused with the CLI's own sentence. */
  authenticate?: Record<string, Record<string, unknown>>;
  /**
   * Answer `mcp_authenticate` this many milliseconds LATE (#1425) — the slow
   * authorisation server, whose answer the global ten-second control timeout
   * used to drop. Absent or not a positive number: answered at once, as before.
   * The timer is never cleared: a session that ends first leaves the fake
   * process alive until it fires, which only a spec that asks for it can see.
   */
  authenticateDelayMs?: number;
}

export interface FakeScriptedTurn {
  /** prose before anything else, as its own assistant message */
  say?: string;
  /** tool calls, in order */
  tools?: FakeToolCall[];
  /** prose after the tool calls */
  then?: string;
  /** end the turn HELD on this request instead of finishing it */
  permission?: { tool: string; input: Record<string, unknown> };
  /**
   * leave the turn RUNNING after the tool calls: no result, so the session
   * stays `working` with its last call (the one without a `result`) still
   * in progress. For a picture of a session mid-turn; `!hang` with tools.
   */
  open?: boolean;
}

export interface FakeStreamHost {
  cwd(): string;
  /**
   * The scripted turn for this exact prompt, if there is one (#1082). Optional
   * like the two below: every unit test and every spec that does not ask for a
   * script gets the verbs and `FAKE-REPLY:` exactly as before.
   */
  script?(prompt: string): FakeScriptedTurn | undefined;
  writeFile(absPath: string, content: string): void;
  /** the commands this folder has, by name (issue 2145): what `initialize` lists beside the built-in ones */
  commands?(): string[];
  /** what the launch added to the system prompt (issue 2145), for `!system-prompt` */
  systemPrompt?(): string;
  /** what this session has of the project's own settings, for `!folder` */
  folder?(): string;
  /** the user's yes to the folder, in `initialize`; true when it is saved */
  acceptFolder?(directory: string): boolean;
  /** for `!slowedit`, which runs until a test puts a file down */
  exists?(absPath: string): boolean;
  stderr(line: string): void;
  exit(code: number): void;
  /** Absolute-path join/resolve, injected so path semantics are testable. */
  resolve(cwd: string, target: string): string;
  /**
   * Append one line to this conversation's JSONL transcript (P2-E18-08b).
   *
   * The REAL CLI writes a transcript in stream mode too — S-10 confirmed it,
   * and that is exactly why the transcript stack survives the migration. The
   * fake did not, so a stream session's Session view read "Looking for this
   * session's transcript…" for ever and the Feed could never be tested against
   * it. A fake that is missing something the real thing does is a fake that
   * hides a bug.
   */
  appendTranscript?(line: Record<string, unknown>): void;
  /**
   * Fire one hook event, the way the real CLI does (#313).
   *
   * Hooks are INDEPENDENT OF THE TRANSPORT: a session started in stream mode is
   * still spawned with our `--settings` file, so the real CLI can POST a
   * `Notification` at the hook listener while its permissions ride
   * `can_use_tool`. This fake could not, which is precisely why #261 part B had
   * to be settled by reading code — the one behaviour at issue was the one the
   * fake had no way to produce, and part A's e2e had to POST the hook by hand
   * from the test process instead of from the session.
   *
   * Optional, like `appendTranscript`: a host that cannot reach the listener
   * (every unit test) simply records the call.
   */
  fireHook?(payload: Record<string, unknown>): void;
  /**
   * A scripted MCP inventory and sign-in answers (#1420), or `undefined` for
   * none — in which case `mcp_status` and `mcp_authenticate` are refused as
   * unsupported, exactly as before, and no spec that did not ask sees a change.
   * See `FakeMcpScript`.
   */
  mcp?(): FakeMcpScript | undefined;
  /**
   * Claim ANOTHER conversation id, for the one thing that mints one mid-session
   * (#752): `/clear`.
   *
   * Injected rather than derived, for the reason `fake-stream-ids.ts` exists at
   * all: the counter is the FILESYSTEM, shared across the separate child
   * processes that every fake session is, so an id invented in here could
   * collide with the one another spawn is about to claim — which is #603's bug
   * at one remove, and it takes the same shape (two cards, one conversation,
   * every native-id consumer in main confused).
   *
   * Optional like its two neighbours: a unit test's host has no home directory
   * to count in, and the fallback below is deterministic on purpose so those
   * tests can still name the id they expect.
   */
  nextSessionId?(): string;
  /**
   * Run `fn` after `ms` (#1258) — the one thing here that happens LATER.
   *
   * This class is synchronous by design, and that made it unable to do what
   * the real CLI does after it asks for something: go on producing output
   * while the request waits. Optional like its neighbours: a unit test's host
   * has no clock, and gets the one synchronous message and nothing after it.
   */
  later?(ms: number, fn: () => void): void;
}

// EVERY call carries an `id`, including the three whose results never come
// back. The real API never emits a `tool_use` without one, and a fake that
// omitted them could not stitch a result onto more than one block even if a
// test wanted it to — `claude-transcript.ts` keys `toolUseId` off exactly this field.
// A fake missing something the real thing does is a fake that hides a bug.
const DEFAULT_TOOL_CALLS: FakeToolCall[] = [
  {
    id: 'toolu_fake_bash',
    name: 'Bash',
    // two lines on purpose: a COLLAPSED section still shows its first line,
    // so only a second one can tell open from shut (feed.spec.ts's lesson)
    input: { command: 'echo STREAM_CMD\nSTREAM_CMD_LINE2', description: 'Stream check' },
    // the one call whose result comes back — the Bash box's OUT section
    result: 'STREAM_OUTPUT\nSTREAM_OUT_LINE2',
  },
  {
    id: 'toolu_fake_edit',
    name: 'Edit',
    input: { file_path: 'C:/tmp/stream.ts', old_string: 'STREAM_OLD', new_string: 'STREAM_NEW' },
  },
  { id: 'toolu_fake_read', name: 'Read', input: { file_path: 'C:/tmp/stream.md' } },
  {
    id: 'toolu_fake_todo',
    name: 'TodoWrite',
    input: { todos: [{ content: 'first stream step', status: 'completed' }] },
  },
];

export class FakeStreamProtocol {
  private readonly pending = new Map<
    string,
    { toolName: string; input: Record<string, unknown>; hang?: boolean; callId?: string }
  >();
  private requestSeq = 0;
  /** a `!slowedit` or `!askedit` that has not been answered yet */
  private openEdit: { id: string; filePath: string; content: string } | null = null;
  /**
   * What `system:init.model` reports (#721).
   *
   * A FIELD rather than a literal so `set_model` can be proved BY EFFECT, the
   * way it was proved against the real CLI: the acknowledgement is not the
   * evidence, the next turn's `system:init.model` is. A fake that acked the
   * switch and went on reporting the old model would let a consumer that never
   * actually applies anything pass its tests.
   */
  private model = 'claude-fake-1';
  /**
   * Where the agent moved itself with `!worktree` (#1616), or undefined. The
   * real CLI then reports that folder as its `cwd` on every later turn's
   * `system:init`, and so does the fake.
   */
  private workdir: string | undefined;
  private worktreeCalls = 0;
  /**
   * The effort level the flag settings ask for, or `null` for "none set"
   * (#1115). Kept apart from the model on purpose: the real CLI keeps it
   * across a model switch (set `max`, go to Haiku, come back, still `max`).
   */
  private effortFlag: string | null = null;
  /** how many effort levels this process has been asked to set (issue 1875: `!effort`) */
  private effortSets = 0;

  /**
   * How full the context window says it is, 0 to 100 (#715). A cold real
   * session is not at zero (4% of a million on Opus, measured), so neither
   * is this. `!context <n>` moves it, the way a long turn would.
   */
  private contextPercent = 4;

  /**
   * What `system:init.apiKeySource` reports (issue 1920), or `undefined` to
   * leave the field out the way an older CLI would. `none` is the real CLI's
   * answer on a subscription login, so it is the default. `!api-key <value>`
   * changes it from the NEXT turn's init on; the real CLI reads it once at
   * spawn, but a verb lets one card show both cases without a relaunch.
   */
  private apiKeySource: string | undefined = 'none';

  /**
   * What `fast_mode_state` reports on `system:init` and every `result` (issue
   * 1793), or `undefined` to leave it out the way an older CLI would. `off` is
   * the real CLI's answer with fast mode off, so it is the default.
   * `!fast-mode <value>` changes it, and that turn's own `result` already
   * carries the new value: the real CLI computes the field from its live state
   * at every turn end, which is how a mid-session `/fast` reaches the host.
   */
  private fastModeState: string | undefined = 'off';

  /**
   * The session has an MCP server that serves a skill (issue 1662). Off by
   * default, so every other spec's `init` is what it always was. `!mcp-skills`
   * turns it on from the NEXT turn's init, the same way `!api-key` works:
   * that init names the server `fake docs` in `mcp_servers` and lists its
   * skill as `fake_docs:lookup`, the `<prefix>:<skill>` spelling the PATH CLI
   * 2.1.337 gives one (`fake docs` normalised). A plugin, `fake-plugin`, comes
   * with it, offering `fake-plugin:tidy`: the same shape, and no server's.
   */
  private mcpSkills = false;

  /**
   * The host asked for suggested next prompts (#1635): `initialize` carried
   * `promptSuggestions: true`. Only then does `!suggest` send one, as only then
   * does the real CLI.
   */
  private promptSuggestions = false;

  /**
   * Remote Control (#1782), as measured on 2.1.337
   * (`spike/findings/1782-remote-control.md`): on or off, which link
   * (`bridge_epoch`, one per turn-on), and the id of a work-secret ask this
   * fake sent the host and is waiting to hear back on. `!rc-refuse` makes the
   * next turn-on fail the way the CLI's does when the bridge will not start.
   */
  private rcOn = false;
  private rcEpoch = 0;
  private rcRefuseNext = false;
  private rcSecretAsk: string | null = null;

  /** what `get_settings.applied.effort` says: `null` on a model with no
   *  levels, the model default (`medium`) with nothing set */
  private appliedEffort(): string | null {
    const entry = FAKE_MODELS.find((m) => m.value === this.model);
    const levels: readonly string[] = entry && 'supportedEffortLevels' in entry ? entry.supportedEffortLevels : [];
    if (!levels.length) return null;
    return this.effortFlag ?? 'medium';
  }

  constructor(
    private readonly host: FakeStreamHost,
    private readonly emit: (m: OutMessage) => void,
    /**
     * `--resume <id>` support (#404). The real adapter passes the flag and the
     * real CLI silently continues that conversation; nothing on the wire says
     * "resumed". The fake makes it OBSERVABLE instead — the first reply leads
     * with a `RESUMED-FROM:<id>` line — because "the relaunch actually passed
     * --resume" is exactly the claim the #404 e2e has to read off the screen,
     * and a fake that swallowed the flag would let the resume path rot the way
     * the ignored transport did in #153.
     */
    private readonly opts: { resumedFrom?: string; sessionId?: string } = {}
  ) {
    this.sessionId = opts.sessionId ?? opts.resumedFrom ?? FAKE_SESSION_ID;
  }

  /**
   * THIS session's conversation id — one per instance, not one per world (#603).
   *
   * It was a module constant, which meant every fake Direct card in an e2e run
   * announced the same `session_id` and wrote the same `<id>.jsonl`. Nothing in
   * the fake cared; everything in the MAIN process that keys on the native id
   * did — the #484 repair sweep, #539's duplicate untangle, adoption — because
   * to all of them the run's cards were one conversation. `fake-stream-cli.ts`
   * hands each spawn its own (`claimFakeSessionId`); the default keeps the id
   * every unit test and single-card spec already names.
   *
   * A RESUMED session keeps the id it was resumed with, and that rule lives
   * here rather than in the plumbing because the alternative is an instance
   * that can be constructed into a state the real CLI cannot reach: announcing
   * `RESUMED-FROM:<id>` while stamping a different id on init, on every message
   * and on the transcript. The flag names a conversation that already exists on
   * disk; the next turn belongs in that file.
   *
   * THAT IS FIDELITY, NOT A SHORTCUT. "The real CLI mints a new id on resume,
   * so the fake should too" has now been filed as a defect twice (#616, and the
   * theory #484 was originally filed under), so the evidence lives here rather
   * than being re-derived a third time. Plain `--resume <A>` RE-ADOPTS A's id
   * and APPENDS to `A.jsonl`:
   *
   *   - MEASURED 2026-08-15 against claude 2.1.226 for #484 — the note at the
   *     top of `sessions/lineage.ts`, over a 6,747-transcript corpus: 22 carry
   *     a mid-file `SessionStart:resume` line and not one BEGINS with a resume.
   *     A fresh id per resume would have started a new file every single time.
   *   - LEFT ON DISK BY OUR OWN REAL-CLI CHECK: `adapter-check.ts` plants a
   *     marker in one session and asks for it back under `--resume`, so each of
   *     its runs is exactly this question asked of the real thing. Both folders
   *     it has left in `~/.claude/projects` on this machine hold exactly ONE
   *     transcript carrying exactly ONE `sessionId` — two spawns, one
   *     conversation. Two files would have meant two ids.
   *   - THE FLAG THAT DOES FORK IS A DIFFERENT FLAG: the Agent SDK's argument
   *     builder emits `--fork-session` only for its own `forkSession` option,
   *     independently of `--resume=<id>`. We never pass it — DESIGN's context
   *     transfer Level 3 is the experimental, unbuilt feature that would.
   *
   * So a fake that minted a fresh id here would be the one inventing a state
   * the real CLI does not reach, and it would break the thing resume exists
   * FOR: the app finds a conversation by `<id>.jsonl`, so a new id means a new
   * file, the history stays behind in the old one, and every resumed session
   * turns into precisely the orphan #484 was written to prevent.
   *
   * What DOES rotate the id is a `/clear`, a fresh spawn, and a resume the app
   * declined — all three of which reach the main process as an ordinary
   * `system:init` announcing a new id, which is what `recordNativeId` handles.
   *
   * MUTABLE SINCE #752, and only for the first of those three. This class wrote
   * the sentence above and then never implemented it: the id was `readonly`, so
   * a fake `/clear` could not rotate anything, so the Feed's wipe — which is
   * keyed on exactly that rotation — had no end-to-end coverage on the Direct
   * transport at all. #748 was a bug in that uncovered path and it reached the
   * user. Nothing else may reassign this; see `onClear`.
   */
  private sessionId: string;

  /** the resume marker goes out once, on the first turn, not per turn */
  private resumeNoted = false;

  /** how many `/clear`s this session has served — see `derivedId` (#752) */
  private clears = 0;

  /** how many API messages this session has produced — see `newMessageId` */
  private messages = 0;
  /** the ids of the messages since the last `result`, which names them (issue 2145) */
  private taken: string[] = [];

  /**
   * A fresh `message.id`, shared by every content block of ONE API message.
   *
   * The real API puts an id on every `assistant` message, and the CLI passes
   * that message through to both places we read it: the JSONL line and the
   * stream (the VS Code extension's own transcript→stream converter copies
   * `message` verbatim). Session find joins the file to the view on exactly
   * that field for prose blocks (`claude-transcript.ts` → `srcId`, #458), so a fake that
   * omitted it left half that join with no end-to-end proof — the same
   * "a fake missing something the real thing does is a fake that hides a bug"
   * this file already argues for tool_use ids.
   *
   * ONE ID PER MESSAGE, not per block, because that is the shape: a message
   * that produces several content blocks is written as several lines and
   * streamed as several `assistant` messages, all carrying the one id.
   */
  private newMessageId(): string {
    this.messages += 1;
    return `msg_fake_${this.messages}`;
  }

  /** Feed one decoded inbound message. */
  handle(msg: Record<string, unknown>): void {
    if (msg.type === 'control_request') return this.onControlRequest(msg);
    if (msg.type === 'control_response') return this.onControlResponse(msg);
    if (msg.type === 'user') return this.onUser(msg);
    // Anything else is ignored, like the real CLI ignores what it does not know.
  }

  private onUser(msg: Record<string, unknown>): void {
    if (typeof msg.uuid === 'string') this.taken.push(msg.uuid);
    const text = extractText(msg.message);
    const images = extractImages(msg.message);
    const documents = extractDocuments(msg.message);
    // where the agent is working: moved by `!worktree` (#1616), else where it started
    const cwd = this.workdir ?? this.host.cwd();

    // `/clear` IS NOT A TURN, and that is why it is intercepted up here rather
    // than alongside the `!` handlers below (#752).
    //
    // Everything from `transcribe` down treats this as a prompt: it writes a
    // JSONL line and emits the `--replay-user-messages` echo. **The real CLI
    // emits NO echo for `/clear`** — measured twice for #748, with the flag on
    // — so a branch placed with its siblings would already have sent one, and
    // the fake would be teaching consumers that a local command comes back like
    // a prompt. It does not.
    //
    // BARE ONLY, and matched by the SAME rule `slash-intercept.ts` uses on the
    // way out — `/^\/clear\s*$/i`, copied deliberately rather than approximated.
    // `text.trim() === '/clear'` was the first cut and it differed from that
    // rule in both directions: stricter on case (`/CLEAR` is a command to the
    // CLI, whose matching is case-insensitive — the reason that file gives for
    // its own `i`) and looser on a leading space (` /clear`, which the CLI does
    // not treat as a command and neither does the intercept). A fake stricter
    // than reality hides the mirror image of the bug this file exists to catch.
    if (/^\/clear\s*$/i.test(text)) return this.onClear(cwd);
    // `/compact` IS NOT AN ORDINARY LOCAL COMMAND EITHER (#1026): it is not
    // echoed, and what it puts on the wire is its own measured shape.
    if (/^\/compact\s*$/i.test(text)) return this.onCompact(cwd);
    // The attachments go back out on the echo exactly as they came in
    // (P2-E10-09/10). A fake that quietly dropped them would be a fake that
    // cannot tell a working attachment path from a broken one — which is the
    // whole reason the echo exists at all (see `--replay-user-messages` below).
    const message = {
      role: 'user',
      content: [
        ...images.map((i) => ({
          type: 'image',
          source: { type: 'base64', media_type: i.mediaType, data: i.data },
        })),
        ...documents.map((d) => ({
          type: 'document',
          source:
            d.kind === 'text'
              ? { type: 'text', media_type: 'text/plain', data: d.data }
              : { type: 'base64', media_type: 'application/pdf', data: d.data },
          title: d.title,
        })),
        // omitted for an attachment-only turn, because `userMessage` omits it
        // too — a fake that always appends one is not echoing what arrived
        ...(text ? [{ type: 'text', text }] : []),
      ],
    };
    // The line keeps the uuid we were sent, as the real CLI's does (issue 2027:
    // measured on 2.1.352, the line's uuid, the echo's and the one sent were the
    // same string). Session find joins a prompt hit to its block on it.
    this.transcribe('user', message, cwd, typeof msg.uuid === 'string' ? msg.uuid : undefined);

    // ONCE PER TURN, not once per session. S-11 measured the real CLI doing
    // exactly this (4 turns -> 4 `system:init`). The fake reproduces the
    // SURPRISING behaviour rather than the intuitive one: a fake kinder than
    // the real thing hides the bug it exists to catch — a host that treats
    // `init` as a session event re-initialises every turn, and P2-E18-05/09
    // each pin that with a test they could not otherwise write.
    this.emitInit(cwd);

    // `--replay-user-messages`: the CLI echoes our own turn back, so a send is
    // OBSERVABLE rather than assumed (the flag P2-E18-06 added to the recipe).
    // Read that word carefully — this used to say "acknowledged", and #666
    // found that to be wrong: see "AN ECHO IS NOT PROOF THE TURN RAN" below.
    // The fake did not echo at all, and once the Feed reads the stream instead
    // of the transcript (P2-E18-10) that omission means a stream session shows
    // no user prompt at all — a fake missing something the real thing does is a
    // fake that hides a bug.
    //
    // THE WHOLE REPLAY BUILDER, quoted, because the next three paragraphs are
    // each about one field of it. `claude` 2.1.233 on PATH (Dan's install — the
    // extension is 2.1.226 and ships its own binary), found with
    // `grep -a -o -E '.{250}RCg\(.{150}' claude.exe`:
    //
    //   function RCg(e,t){let n=PCg(e,t)?t?.fileAttachments:void 0;
    //     return{type:"user",message:e.message,session_id:Vt(),
    //       parent_tool_use_id:null,uuid:e.uuid,timestamp:e.timestamp,
    //       isReplay:!0,isSynthetic:ROt(e),
    //       ...n&&n.length>0&&{file_attachments:n},...e.origin&&{origin:e.origin}}}
    //
    // `uuid` and `origin` ride the echo BACK when they came in (#490) —
    // CONDITIONALLY, mirroring the two spreads above, so a hand-written test
    // frame without them echoes without them exactly as the real one would. A
    // fake that dropped the id could not tell a builder that stopped minting
    // one from a wire that lost it.
    //
    // `isReplay` is UNCONDITIONAL, and the difference from those two is the
    // point of #666: `isReplay:!0` is a literal in the builder, not a spread,
    // and the CLI's own output schema makes it REQUIRED on this shape —
    // `lu0=ve(()=>jkg().extend({uuid:Bu(),session_id:F(),isReplay:kt(!0),
    // file_attachments:ht(no()).optional()}))`, where `kt` is `z.literal`. It
    // is the flag that says "you sent this, I am handing it back", and a host
    // is MEANT to key on it: the reference webview's own duplicate suppression
    // is `else if(e.type==="user"&&"isReplay"in e&&e.isReplay){if("uuid"in e&&
    // e.uuid&&t.some(r=>r.uuid===e.uuid));else{…insert…}}` (webview/index.js,
    // 2.1.226 — one hit in the file). Without the flag an echo falls through
    // that branch entirely and gets treated as a fresh turn. We omitted it, so
    // against this fake no host could tell an echo from a new message.
    //
    // AN ECHO IS NOT PROOF THE TURN RAN. Worth pinning here because the flag
    // makes it tempting to read one as an ack: when the CLI DROPS a message as
    // a duplicate it still emits the echo, same shape, same `isReplay:!0` —
    //
    //   …w(`Skipping duplicate user message: ${yt.uuid}`),p.replayUserMessages){
    //     w(`Sending acknowledgment for duplicate user message: ${yt.uuid}`);
    //     let Do=CDt(yt);X.enqueue({type:"user",message:yt.message,session_id:Pt,
    //       parent_tool_use_id:null,uuid:yt.uuid,timestamp:yt.timestamp,
    //       isReplay:!0,...Do.length>0&&{file_attachments:Do}})}
    //
    // …after which it `continue`s, never reaching `Ta("new_user_message")`. So
    // `isReplay` means "this text came from you", NOT "this text is running".
    // Nothing in our code reads the echo as an ack today (`submitPrompt` marks
    // `prompt-sent` locally), and this fake cannot reproduce the drop because
    // it does not de-duplicate at all — a future "confirmed by the echo"
    // feature needs a `result`, not this line. That is the reachable trap now
    // that #490 puts a uuid on the wire and the dedup pass actually runs.
    //
    // NOT copied from the builder, and deliberately — omitting these two IS the
    // faithful behaviour, not a shortcut:
    //
    //   `timestamp`. `RCg` reads `e.timestamp` straight off the parsed inbound
    //   message and mints nothing, and the inbound schema neither requires it
    //   nor defaults it — `timestamp:F().optional().describe("ISO timestamp
    //   when the message was created on the originating process. …")` on the
    //   base user shape `jkg`. We send no timestamp, so the real CLI would put
    //   `undefined` there and `JSON.stringify` would drop the key.
    //   (`userMessage()` could start sending one; nothing needs it yet.)
    //
    //   `isSynthetic`. `ROt(e)` is
    //   `e.isMeta||e.isVisibleInTranscriptOnly||e.isCompactSummary||void 0` —
    //   `undefined` for a typed prompt, so likewise dropped.
    // ⚠️ EXCEPT FOR A LOCAL SLASH COMMAND, WHICH IS NOT ECHOED AT ALL (#978).
    //
    // Measured on CLI 2.1.280 with `--replay-user-messages` on: a `/usage`,
    // `/cost` or `/context` turn is `system:init -> assistant -> result` and
    // there is NO `user` frame anywhere in it, while an ordinary prompt in the
    // same session gets one (`spike/findings/978-local-slash-commands-on-stream.md`).
    // The flag does not cover a command the CLI answers itself.
    //
    // This was the fourth measured difference on this turn shape and the last
    // one this fake was still smoothing over — and it is not a detail: it is
    // why the manual could claim the answer appears "under the collapsed line
    // showing the command you ran". Against the fake there WAS such a line.
    // Against the CLI there is not, and a Direct-mode user sees the answer with
    // nothing above it. `onClear` already models the no-echo shape.
    if (!isLocalCommand(text)) {
      this.emit({
        type: 'user',
        message,
        session_id: this.sessionId,
        parent_tool_use_id: null,
        ...(typeof msg.uuid === 'string' && { uuid: msg.uuid }),
        isReplay: true,
        ...(msg.origin !== undefined && { origin: msg.origin }),
      });
    }

    // WHAT THE MODEL SAW (P2-E10-09). The real CLI answers an image by talking
    // about it, which is not a thing a fake can do — so it answers by SAYING
    // what arrived, in a line an e2e can assert on. Without this, every test of
    // the image path could only prove that the composer cleared itself, which
    // is exactly the "it looked like it worked" failure #154 was.
    //
    // Only when there ARE images, so a text-only turn is byte-for-byte what it
    // has always been.
    if (images.length > 0) {
      this.emitAssistantText(
        `IMAGE-SEEN:${images.map((i) => `${i.mediaType}:${i.data.length}`).join(',')}`
      );
    }

    // The same trick for documents (P2-E10-10), and the CONTENTS are echoed for
    // a text one rather than just its length: the failure this has to be able
    // to catch is a text file arriving base64'd, which has a perfectly
    // plausible length and completely wrong bytes.
    if (documents.length > 0) {
      this.emitAssistantText(
        `DOC-SEEN:${documents
          // the first line only for text: echoing a 5 MB attachment whole
          // would put a 5 MB assistant turn in the feed, and the first line is
          // what distinguishes real contents from base64 anyway
          .map((d) => `${d.kind}:${d.title}:${d.kind === 'text' ? d.data.split('\n')[0] : d.data.length}`)
          .join('|')}`
      );
    }

    // the #404 marker — see the constructor docblock
    if (this.opts.resumedFrom && !this.resumeNoted) {
      this.resumeNoted = true;
      this.emitAssistantText(`RESUMED-FROM:${this.opts.resumedFrom}`);
    }

    // A scripted turn (#1082) — see `FakeScriptedTurn`. Before the verbs, so a
    // script can never be shadowed by one, and absent unless the host has one.
    const scripted = this.host.script?.(text);
    if (scripted) {
      if (scripted.say) this.emitAssistantText(scripted.say, true, false);
      if (scripted.permission) {
        this.askPermission(scripted.permission.tool, scripted.permission.input);
        return; // the turn continues when the answer arrives
      }
      if (scripted.tools?.length) {
        this.emitToolTurn(scripted.tools, scripted.then ?? '', !scripted.open);
        return;
      }
      this.emitResult();
      return;
    }

    if (text.startsWith('!exit ')) {
      this.host.exit(Number(text.slice(6).trim()) || 0);
      return;
    }
    if (text.startsWith('!stderr ')) {
      this.host.stderr(text.slice(8));
      this.emitAssistantText('wrote to stderr');
      this.emitResult();
      return;
    }
    // what this launch added to the system prompt (issue 2145)
    if (text === '!system-prompt') {
      this.emitAssistantText(`FAKE-SYSTEM: ${this.host.systemPrompt?.() ?? ''}`);
      this.emitResult();
      return;
    }
    if (text === '!folder') {
      this.emitAssistantText(this.host.folder?.() ?? '');
      this.emitResult();
      return;
    }
    // Fill the context window to a figure (#715): `!context 72`. An ordinary
    // turn otherwise, so the meter is seen to move at the END of a turn, which
    // is when the app asks.
    if (text.startsWith('!context ')) {
      const n = Number(text.slice(9).trim());
      if (Number.isFinite(n)) this.contextPercent = Math.max(0, Math.min(100, Math.round(n)));
      this.emitAssistantText('context set');
      this.emitResult();
      return;
    }
    // What the next init says about the billing credential (issue 1920):
    // `!api-key ANTHROPIC_API_KEY`, `!api-key none`, or `!api-key absent` to
    // leave the field out. Any other word is passed through as the CLI's own,
    // so a spec can show a value the host does not know.
    if (text.startsWith('!api-key ')) {
      const v = text.slice(9).trim();
      this.apiKeySource = v === 'absent' ? undefined : v;
      this.emitAssistantText('api key source set');
      this.emitResult();
      return;
    }
    // Fast mode turned on or off mid-session (issue 1793): `!fast-mode on`,
    // `!fast-mode cooldown`, `!fast-mode off`, or `!fast-mode absent` to leave
    // the field out. Any other word is passed through as the CLI's own.
    if (text.startsWith('!fast-mode ')) {
      const v = text.slice(11).trim();
      this.fastModeState = v === 'absent' ? undefined : v;
      this.emitAssistantText('fast mode state set');
      this.emitResult();
      return;
    }
    // The plan's usage limit (issue 2042, for issue 1607's card line):
    // `!rate-limit <status> [seconds-until-reset] [window] [used, 0 to 1]`, e.g.
    // `!rate-limit rejected 3600 five_hour` or `!rate-limit allowed`. One
    // `rate_limit_event` in the shape read off CLI 2.1.337
    // (`spike/findings/1607-rate-limit-event.md`): `resetsAt` in epoch
    // SECONDS, `resetsAt` and `rateLimitType` left out when not given, and the
    // status passed through as written, so a spec can send a word the host
    // does not know. Sent before the turn's text, as the real CLI sends it on
    // the response's headers.
    //
    // Deliberately NOT reproduced: how a turn the limit stopped ends (the
    // assistant's `error: "rate_limit"`, the 429 on `result`). Those were read
    // but never measured, and the card reads only this frame. The turn here
    // ends like any other.
    if (text.startsWith('!rate-limit ')) {
      const [status = '', secs, window, used] = text.slice(12).trim().split(/\s+/);
      const info: Record<string, unknown> = { status };
      const ahead = Number(secs);
      // absent or not a number: no reset, which the schema allows
      if (Number.isFinite(ahead)) info.resetsAt = Math.round(Date.now() / 1000 + ahead);
      if (window) info.rateLimitType = window;
      if (used) info.utilization = Number(used);
      this.emit({
        type: 'rate_limit_event',
        rate_limit_info: info,
        uuid: `fake-rate-limit-${++this.requestSeq}`,
        session_id: this.sessionId,
      });
      this.emitAssistantText('rate limit sent');
      this.emitResult();
      return;
    }
    // An MCP server that serves a skill, from the next turn's init on (issue 1662)
    if (text === '!mcp-skills') {
      this.mcpSkills = true;
      this.emitAssistantText('mcp skills on');
      this.emitResult();
      return;
    }
    // A turn the CLI follows with a suggested next prompt (#1635):
    // `!suggest <text>`. The suggestion comes AFTER the turn's `result`, as
    // measured (~1.2 s on 2.1.337, immediate here), and only if `initialize`
    // asked for suggestions. `set_prompt_suggestions_paused` changes nothing,
    // which is also what 2.1.337 measured (`spike/findings/1635-…`).
    if (text.startsWith('!suggest ')) {
      this.emitAssistantText('suggested');
      this.emitResult();
      const suggestion = text.slice(9).trim();
      if (this.promptSuggestions && suggestion) {
        this.emit({
          type: 'prompt_suggestion',
          suggestion,
          uuid: `fake-suggestion-${++this.requestSeq}`,
          session_id: this.sessionId,
        });
      }
      return;
    }
    // The effort level THIS TURN runs on, and how many sets this process has
    // been sent (issue 1875): `!effort`. What a card's restored level is
    // checked by, in a session nobody has opened: the turn records the level
    // it ran on, and a second set after the tab is opened shows up as a count.
    if (text === '!effort') {
      this.emitAssistantText(`EFFORT-IN-FORCE: ${this.appliedEffort() ?? 'none'} (sets: ${this.effortSets})`);
      this.emitResult();
      return;
    }
    // Start a turn and never finish it. The only way to hold a session in
    // `working` deliberately — which is the one state the stop button renders
    // in, and therefore the only way to test it (#154). `!perm` cannot serve:
    // it moves the session to `needs-permission`.
    if (text === '!hang') {
      this.emitAssistantText('working on it');
      return; // no result: the turn stays open until something interrupts it
    }

    // Fire a hook `Notification`, the way the real CLI does mid-turn (#313).
    //
    // `!notify <notification_type> <message…>`. THE POINT is that this arrives
    // on the hook channel and not on the stream: a Direct session is spawned
    // with our `--settings` file exactly like a Terminal one, so the CLI has
    // both channels open, and the whole of #313 is what should happen when the
    // debounced nudge on one of them contradicts the exact signal on the other.
    // Without this the fake had no hook path at all, which is why #261 part B
    // could only be settled by reading code and why its e2e had to POST the
    // hook from the test process instead of from the session.
    //
    // NOTHING ELSE IS EMITTED, and the turn is deliberately left open in the
    // shape of `!hang`: whatever the notification did to the status has to be
    // observable, and an `assistant` message straight after would walk the card
    // back to `working` and hide it. `fireHook` is synchronous for the same
    // reason — a test that saw the next stream message could otherwise still be
    // racing the POST.
    if (text.startsWith('!notify ')) {
      const rest = text.slice(8).trim();
      const sp = rest.indexOf(' ');
      const [type, message] = sp < 0 ? [rest, ''] : [rest.slice(0, sp), rest.slice(sp + 1)];
      this.host.fireHook?.({
        hook_event_name: 'Notification',
        session_id: this.sessionId,
        cwd,
        notification_type: type,
        message,
      });
      return;
    }

    // Write a file in the session's folder and say so on the hook channel, as the
    // real CLI does after every tool call that worked (E43 step 6a). The payload's
    // fields are the ones read from the 2.1.332 binary's own `PostToolUse` call.
    //
    // `!write <file> <text>`: a `Write`. `!shellwrite` is the same file written by a
    // shell command, whose hook names a command and no file.
    const write = /^!(write|shellwrite) (\S+) ([\s\S]*)$/.exec(text);
    if (write) {
      const [, verb, target, content] = write;
      const filePath = this.host.resolve(cwd, target);
      let said = `wrote ${filePath}`;
      try {
        this.host.writeFile(filePath, content);
        this.host.fireHook?.({
          hook_event_name: 'PostToolUse',
          session_id: this.sessionId,
          cwd,
          tool_name: verb === 'write' ? 'Write' : 'Bash',
          tool_input: verb === 'write' ? { file_path: filePath, content } : { command: `echo > ${target}` },
          tool_response: {},
          tool_use_id: 'toolu_fake_write',
          duration_ms: 1,
        });
      } catch (e) {
        said = `failed to write ${filePath}: ${errorText(e)}`;
      }
      this.emitAssistantText(said);
      this.emitResult();
      return;
    }

    // Switchboard asks how a finish command went (issue 2145). The fake has no
    // tools, so a test plays the answer; the turn runs until it has put
    // `<folder>.answered` down beside the session's folder.
    if (text.includes(COMMAND_RESULT_TOOL_FULL)) {
      this.emitAssistantText('FAKE-ASKED');
      this.whenAnswered(`${cwd}.answered`);
      return;
    }

    // An `Edit` that takes as long as a test needs it to (E43 step 6c): the call
    // goes out, and the file is written when `<file>.go` is there. `!askedit` asks
    // for permission first, naming the same call, as the real CLI does.
    const slow = /^!(slowedit|askedit) (\S+) ([\s\S]*)$/.exec(text);
    if (slow) {
      const [, verb, target, content] = slow;
      const filePath = this.host.resolve(cwd, target);
      const id = `toolu_fake_edit_${++this.requestSeq}`;
      this.openEdit = { id, filePath, content };
      this.emitToolTurn([{ id, name: 'Edit', input: { file_path: filePath, old_string: '', new_string: content } }], '', false);
      if (verb === 'askedit') this.askPermission('Edit', { file_path: filePath, content }, false, id);
      else this.runOpenEdit(id);
      return;
    }

    // Tokens and NOTHING ELSE (P2-E18-10): deltas, then silence. No `assistant`
    // message, no `result`, and — the point — no transcript line either.
    //
    // It is the only way to prove token-by-token rendering from the outside.
    // Every other turn ends with an assembled `assistant` message that the
    // transcript also records, so text on screen proves nothing about WHICH
    // source put it there or WHEN. Here the text can only have come from
    // partial deltas, and it must be visible while the turn is still running.
    if (text === '!partial') {
      this.emit({
        type: 'stream_event',
        event: { type: 'message_start', message: { role: 'assistant', content: [] } },
        session_id: this.sessionId,
        parent_tool_use_id: null,
      });
      this.emit({
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        session_id: this.sessionId,
        parent_tool_use_id: null,
      });
      for (const piece of ['HALF-', 'WRITTEN-', 'SENTENCE']) {
        this.emit({
          type: 'stream_event',
          event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } },
          session_id: this.sessionId,
          parent_tool_use_id: null,
        });
      }
      return;
    }

    // `!partial` with MARKDOWN in it (#635), and it is a separate verb rather
    // than a change to that one on purpose: `!partial`'s pieces are asserted
    // verbatim by `e2e/stream-feed.spec.ts`, and a shared fixture that two
    // items pull in opposite directions is how a suite starts lying.
    //
    // Same contract as `!partial` and for the same reason — deltas, then
    // SILENCE. No `assistant` message, no `result`, so no transcript line
    // either. That is what makes it proof: every other turn ends with an
    // assembled message the transcript also records, so markup on screen would
    // prove nothing about WHICH source produced it. Here the only possible
    // source is the partial deltas, and the block is necessarily still
    // streaming when the assertion runs.
    //
    // THE PIECES ARE CHOSEN SO THAT EVERY SPLIT IS MID-CONSTRUCT: the emphasis
    // opens in one delta and closes in the next, and the fence is left open at
    // the end for good. A run that renders this correctly has parsed a document
    // that was never complete.
    if (text === '!partial-md') {
      this.emit({
        type: 'stream_event',
        event: { type: 'message_start', message: { role: 'assistant', content: [] } },
        session_id: this.sessionId,
        parent_tool_use_id: null,
      });
      this.emit({
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        session_id: this.sessionId,
        parent_tool_use_id: null,
      });
      //
      // THE LAST PIECE LEAVES AN EMPHASIS OPEN FOR GOOD, and that is the one
      // that pins `completePartialMarkdown` rather than merely the fact that
      // markdown renders. Review found that without it every assertion in the
      // e2e survived neutering the fill-in to `return text`: Playwright retries
      // until the locator resolves, by which time all the deltas have landed
      // and the document is COMPLETE — closed emphasis, finished heading, and a
      // fence `marked` terminates by itself. A trailing `**NEVER-CLOSED` never
      // completes, so it can only render as emphasis if something closed it.
      for (const piece of [
        '## STREAMED-',
        'HEADING\n\nwith **BOL',
        'D-WHILE-OPEN** text\n\n```js\nconst halfWritten = ',
        '1;\n```\n\nand **NEVER-',
        'CLOSED',
      ]) {
        this.emit({
          type: 'stream_event',
          event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } },
          session_id: this.sessionId,
          parent_tool_use_id: null,
        });
      }
      return;
    }

    // The CLI's command set changing mid-session — a plugin installed, a
    // command file added. Object-shaped, unlike `init`'s bare names: the shape
    // is read out of the shipped extension bundle, which stores `e.commands`
    // and renders `.name` / `.description` off each entry.
    if (text === '!commands') {
      this.emit({
        type: 'system',
        subtype: 'commands_changed',
        commands: [
          { name: 'clear', description: 'Clear conversation history' },
          { name: 'just-installed', description: 'Arrived mid-session' },
        ],
      });
      this.emitAssistantText('commands changed');
      this.emitResult();
      return;
    }

    // A LOCAL slash command (#156, `spike/findings/s-11-local-slash-commands.md`).
    //
    // The two transports genuinely disagree about this turn, and the fake
    // reproduces the disagreement rather than the tidy version of it:
    //
    //   on the stream   — an ordinary `assistant` message carrying the output
    //   in the JSONL    — `system`/`subtype:"local_command"`, output wrapped in
    //                     <local-command-stdout>, AND NO `assistant` ENTRY
    //
    // That gap is the whole of the bug: `/usage` rendered nothing in the Session
    // view because the transcript-driven Feed had no assistant line to find. A
    // fake that transcribed an assistant entry here would make the fix look
    // like it worked without proving anything.
    //
    // NO STREAM EVENTS AT ALL, and that is measured too, not a shortcut. The
    // real CLI answers a local command with a bare `system:init -> assistant ->
    // result` — no `message_start`, no deltas — for `/usage`, `/cost`,
    // `/context`, `/model` and `/agents` alike (probe run 2026-08-02, every one
    // of them returning renderable text). It is the one turn shape where the
    // assembler has nothing streamed to reconcile against.
    //
    // ⚠️ RE-MEASURED ON 2.1.280 FOR #978, AND THE FRAME GREW THREE FIELDS. The
    // shape above still holds; what this fake was missing is how the CLI now
    // LABELS the turn — `model: "<synthetic>"`, `local_command_source` (the raw
    // `<local-command-stdout>` wrapper) and `local_command_run` ({command,
    // args}). Findings: `spike/findings/978-local-slash-commands-on-stream.md`.
    //
    // They are emitted here because `stream-feed.ts` now READS them: they are
    // what tells it this message completes no streamed block, which is what
    // stops a `/usage` overwriting an interrupted reply. A fake that kept the
    // three-key sketch would let that guard be deleted with the e2e still
    // green — the same fake-is-kinder-than-reality hole as #153/#154/#139.
    if (isLocalCommand(text)) {
      const out = `LOCAL-OUTPUT for ${text}`;
      const command = text.replace(/^\//, '').split(/\s+/)[0] ?? '';
      this.emit({
        type: 'assistant',
        message: {
          role: 'assistant',
          // no model ran — this is the CLI's own marker for that, and the
          // broader half of the guard in `stream-feed.ts`
          model: '<synthetic>',
          content: [{ type: 'text', text: out }],
        },
        session_id: this.sessionId,
        parent_tool_use_id: null,
        local_command_source: `<local-command-stdout>${out}</local-command-stdout>`,
        local_command_run: { command, args: text.slice(command.length + 1) },
      });
      this.host.appendTranscript?.({
        type: 'system',
        subtype: 'local_command',
        level: 'info',
        isMeta: false,
        isSidechain: false,
        sessionId: this.sessionId,
        cwd,
        timestamp: new Date().toISOString(),
        content: `<local-command-stdout>${out}</local-command-stdout>`,
      });
      this.emitResult();
      return;
    }

    // Ask, then DO the tool and say nothing — the state a real gated call spends
    // most of its life in (#310).
    //
    // `!perm` answers and replies in the same tick, which makes the fake kinder
    // than the real thing in the one dimension #310 is about: a real tool takes
    // SECONDS to run, and for all of them the CLI is silent. That silence is the
    // bug's whole habitat — `needs-permission` used to be left standing until
    // the next `assistant` message, so a fake that speaks instantly hides it
    // (the same "a fake missing something the real thing does" argument the
    // transcript and `--replay-user-messages` notes make above).
    //
    // Deliberately never finishes the turn, in the shape of `!hang`: the point
    // is the window between the answer and the CLI speaking again, so ending it
    // at all would just reintroduce a race about how long the window is.
    if (text.startsWith('!permhang ')) {
      const filePath = this.host.resolve(cwd, text.slice(10).trim());
      this.askPermission('Write', { file_path: filePath, content: 'echo hi\n' }, true);
      return;
    }

    // Ask, and KEEP STREAMING (#1258) — what the real CLI does and no verb here
    // did.
    //
    // MEASURED, from the owner's own log (2026-10-12 18:31:35 UTC, 0.8.121):
    //
    //     working -> needs-permission   cause: permission-held
    //     needs-permission -> working   cause: stream:stream_event   (same second)
    //     ...the request was answered 35 seconds later
    //
    // 13 of 46 held approvals in that log went this way. A real assistant
    // message can carry several tool calls, and the `can_use_tool` for the
    // first arrives while the rest of the message is still streaming. `!perm`
    // asks and then goes quiet, so every test of "a held approval is counted"
    // was green against a build that showed nothing — the fake was kinder than
    // the real thing in exactly the dimension the bug lives in (#310's argument,
    // one item over).
    //
    // `!permstream <target>` raises the same `Write` request `!perm` does;
    // `!askstream` raises the pick-one question. Both then stream on: one whole
    // assistant message at once (so the order is deterministic), then another
    // every 250 ms for as long as the request is unanswered, if the host can
    // tell the time. The answer is handled exactly as for `!perm` / `!ask1`.
    if (text.startsWith('!permstream ')) {
      const filePath = this.host.resolve(cwd, text.slice(12).trim());
      this.streamOnWhileHeld(this.askPermission('Write', { file_path: filePath, content: 'echo hi\n' }));
      return;
    }
    if (text === '!askstream') {
      this.streamOnWhileHeld(
        this.askPermission(ASK_USER_QUESTION_TOOL, { questions: [FAKE_QUESTION_ONE] })
      );
      return;
    }

    // ONE REQUEST PER TARGET, all of them raised before any answer can arrive
    // (P2-E18-14). A single target is the original behaviour, unchanged.
    //
    // Two at once is the only way to reach the card's QUEUE from the outside on
    // this transport. The protocol has always supported concurrent requests —
    // `onControlResponse` routes by id — but the only route in was two prompts,
    // and the second cannot be typed while the composer's session sits in
    // `needs-permission` with the first one's bar over it. So the fake raises
    // both from one turn, exactly as a real assistant message carrying two
    // gated `tool_use` blocks would.
    //
    // Targets are split on WHITESPACE, so a path containing a space becomes two
    // requests rather than one. Nothing asks for one — every call site is a
    // short relative name or an absolute test path — and a fake is not the
    // place to grow a quoting grammar.
    if (text.startsWith('!perm ')) {
      for (const target of text.slice(6).trim().split(/\s+/)) {
        if (!target) continue;
        const filePath = this.host.resolve(cwd, target);
        this.askPermission('Write', { file_path: filePath, content: 'echo hi\n' });
      }
      return; // the turn continues when the answers arrive
    }

    // An EDIT permission, with the old/new pair the approval bar renders as a
    // diff (#952).
    //
    // WHY A SEPARATE VERB rather than widening `!perm`: what the bar draws is a
    // property of the INPUT SHAPE, not of permissions in general. `!perm` raises a
    // `Write` — one `content` field, so its diff is entirely additions — and a test
    // that wants to assert "the new text REPLACED the old one and I saw both before
    // I approved it" needs a shape that has two sides. (Both of those now render in
    // a Monaco diff rather than in panes, #972; the reason for two verbs is the
    // shapes, which have not changed.) Approval-bar tests used to get this from a
    // hand-POSTed `PreToolUse` hook carrying whatever `tool_input` they liked;
    // with the hook path gone the fake has to be able to produce it, or the claim
    // becomes untestable and would have to be dropped rather than moved.
    //
    // `!permedit <marker…>` — the marker lands in BOTH strings, so a test can tell
    // the before from the after and tell two successive requests apart.
    // A BASH permission, carrying the command verbatim (#952).
    //
    // The third and last of the `!perm*` family, and the same argument as
    // `!permedit`: the payload shape is the subject. Two claims need a real
    // command string in a real `Bash` request — the OS toast's body must be built
    // from the request main is actually holding (§5.9's safety half: an Allow
    // pressed off-screen grants the call the user was SHOWN), and batching groups
    // two sessions by asking for the same thing. Neither survives a `Write` with
    // a canned `content`.
    //
    // `!permbash <command…>` — everything after the verb is the command.
    if (text.startsWith('!permbash ')) {
      const command = text.slice(10).trim();
      this.askPermission('Bash', { command, description: 'Build' });
      return;
    }

    // THE PLAN-MODE REQUEST (#588) — `ExitPlanMode`, which is "approve this plan".
    //
    // Measured against the real CLI (`spike/findings/588-plan-mode-permission-
    // bar.md`): it is the ONE thing a plan-mode session asks permission for, it
    // carries the plan as `input.plan` and none of the `decision_reason`
    // furniture, and an Allow takes the session OUT of plan mode — announced as a
    // `system`/`status` message whose `permissionMode` is `default`. A Deny leaves
    // it where it was. Both halves are reproduced here so an e2e can hold the bar
    // and both answers without spending a turn.
    //
    // `!permplan <marker…>` — the marker lands in the plan text.
    if (text.startsWith('!permplan')) {
      const marker = text.slice(9).trim() || 'do the thing';
      this.askPermission(EXIT_PLAN_MODE_TOOL, { plan: `# Plan\n\n1. ${marker}` });
      return;
    }

    // A MULTIEDIT permission — ONE request carrying N changes (#972).
    //
    // `!permedit a b c` raises three SEPARATE `Edit` requests, which is a different
    // shape and a different claim. The approval card's done-when is that a MultiEdit
    // renders its changes as separate hunks IN APPLY ORDER inside one diff, and
    // nothing here could drive that: no verb had ever produced an `edits` array, so
    // the richest payload the card has to review was reachable from a hand-written
    // transcript and from no stream anywhere — the same gap `!tools` was written to
    // close one surface over.
    //
    // Three changes, each distinguishable from the others, because the assertion
    // that matters is ORDER: two identical ones could be rendered backwards and
    // nothing on screen would say so.
    if (text === '!permmulti') {
      this.askPermission('MultiEdit', {
        file_path: this.host.resolve(cwd, 'multi.ts'),
        edits: [
          { old_string: 'MULTI_OLD_1', new_string: 'MULTI_NEW_1' },
          { old_string: 'MULTI_OLD_2', new_string: 'MULTI_NEW_2' },
          { old_string: 'MULTI_OLD_3', new_string: 'MULTI_NEW_3' },
        ],
      });
      return;
    }

    if (text.startsWith('!permedit ')) {
      for (const marker of text.slice(10).trim().split(/\s+/)) {
        if (!marker) continue;
        this.askPermission('Edit', {
          file_path: this.host.resolve(cwd, 'x.ts'),
          old_string: `old-${marker}`,
          new_string: `new-${marker}`,
        });
      }
      return;
    }

    // The CLI's own CHOOSER (#563) — an `AskUserQuestion` request, in the shape
    // the real CLI sends it.
    //
    // The payload is copied from a REAL capture
    // (`spike/findings/artifacts/s11/ask-user-question-answer.json`), two
    // questions in one call: one pick-one and one multi-select, because a fake
    // that only ever produced one arity would let the panel's radio/checkbox
    // split rot untested. `!ask1` raises the pick-one alone, for the tests that
    // want the simplest possible submit.
    //
    // What comes BACK is the point of the verb. The answer arrives as
    // `updatedInput.answers`, so the fake echoes that map into its reply — that
    // is how an e2e asserts what actually reached "the CLI" rather than what
    // the panel believes it sent, which is the one claim a renderer test cannot
    // make about itself.
    if (text === '!ask' || text === '!ask1') {
      this.askPermission(ASK_USER_QUESTION_TOOL, {
        questions:
          text === '!ask1'
            ? [FAKE_QUESTION_ONE]
            : [FAKE_QUESTION_ONE, FAKE_QUESTION_MANY],
      });
      return; // the turn continues when the answer arrives
    }

    // A turn made of TOOL CALLS (P2-E18-14).
    //
    // Every rich Feed block — the Bash box with its IN/OUT sections, the Edit
    // diff panes, a plain tool row, the TodoWrite checklist — existed only on
    // the transcript path at e2e level, because nothing on this transport ever
    // emitted a `tool_use`. `!perm` raises a control_request, which is a
    // question, not a rendered block. So the whole of the derivation's rich half
    // was reachable from a JSONL file and from no stream anywhere.
    if (text === '!tools') {
      this.emitToolTurn();
      return;
    }

    // The agent moving ITSELF into a worktree, and back (#1616): Claude's own
    // `EnterWorktree` / `ExitWorktree`, with the result shapes measured against
    // CLI 2.1.322 (`spike/probes/1616/`). `!worktree <path>` enters an existing
    // folder (the real tool's `path` form); `!worktree-exit` goes back. Later
    // turns report the new folder on `system:init`, as the real CLI does. The
    // fake does not move its transcript (the real CLI does; the watcher's half
    // is unit-tested).
    if (text.startsWith('!worktree ')) {
      const target = this.host.resolve(cwd, text.slice('!worktree '.length).trim());
      this.workdir = target;
      const message = `Switched to worktree at ${target}.`;
      this.emitToolTurn(
        [
          {
            id: `toolu_fake_wt_${++this.worktreeCalls}`,
            name: 'EnterWorktree',
            input: { path: target },
            result: message,
            toolUseResult: { worktreePath: target, worktreeBranch: 'worktree-fake', message },
          },
        ],
        'WORKTREE_ENTERED'
      );
      return;
    }
    if (text === '!worktree-exit') {
      const home = this.host.cwd();
      const left = this.workdir ?? home;
      this.workdir = undefined;
      const message = `Exited worktree. Session is now back in ${home}.`;
      this.emitToolTurn(
        [
          {
            id: `toolu_fake_wt_${++this.worktreeCalls}`,
            name: 'ExitWorktree',
            input: { action: 'keep' },
            result: message,
            toolUseResult: { action: 'keep', originalCwd: home, worktreePath: left, restoredCwd: home, message },
          },
        ],
        'WORKTREE_LEFT'
      );
      return;
    }

    // A question that has been ASKED AND ANSWERED, as it sits in a conversation
    // afterwards (#1201): the `tool_use` and its `tool_result`. `!ask` above is
    // the live half, a request with no block; this is what you scroll back to.
    // The result is the CLI's own sentence for "one answered, one skipped"
    // (measured: an unanswered question is simply absent from it).
    // A command that FAILED, between two that did not (#1200): the one shape
    // the fake could not produce, so "a failed command is marked, and is never
    // folded away" had no proof that started in main.
    // ── Remote Control (#1782) ───────────────────────────────────────────────
    // `!rc-drop`: the link drops the way the CLI says it does
    // (`system:bridge_state` `failed`, for the current epoch). `!rc-secret`:
    // the CLI asks the HOST for a work secret; the turn reports what the host
    // answered. `!rc-refuse`: the next turn-on is refused. `!rc-flap`: the
    // link drops but the CLI keeps it and tries again (a `failure_kind` other
    // than `terminal`); `!rc-back`: it rejoined (`connected`, `recovered`).
    if (text === '!rc-flap' || text === '!rc-back') {
      if (this.rcOn) {
        this.emit(
          text === '!rc-flap'
            ? {
                type: 'system',
                subtype: 'bridge_state',
                state: 'failed',
                detail: 'FAKE: reconnecting to claude.ai',
                failure_kind: 'auth',
                bridge_epoch: this.rcEpoch,
                session_id: this.sessionId,
              }
            : {
                type: 'system',
                subtype: 'bridge_state',
                state: 'connected',
                recovered: true,
                bridge_epoch: this.rcEpoch,
                session_id: this.sessionId,
              }
        );
      }
      this.emitAssistantText(text === '!rc-flap' ? 'RC-FLAPPED' : 'RC-BACK');
      this.emitResult();
      return;
    }
    if (text === '!rc-drop') {
      if (this.rcOn) {
        this.rcOn = false;
        this.emit({
          type: 'system',
          subtype: 'bridge_state',
          state: 'failed',
          detail: 'FAKE: the connection to claude.ai was lost',
          failure_kind: 'terminal',
          bridge_epoch: this.rcEpoch,
          session_id: this.sessionId,
        });
      }
      this.emitAssistantText(`RC-DROPPED`);
      this.emitResult();
      return;
    }
    if (text === '!rc-secret') {
      this.rcSecretAsk = `fake-rc-secret-${++this.requestSeq}`;
      this.emit({
        type: 'control_request',
        request_id: this.rcSecretAsk,
        request: { subtype: 'remote_control_work_secret', session_id: `session_fake_bridge_${this.rcEpoch}` },
      });
      return;
    }
    if (text === '!rc-refuse') {
      this.rcRefuseNext = true;
      this.emitAssistantText('RC-REFUSE-ARMED');
      this.emitResult();
      return;
    }

    if (text === '!failed') {
      const cmd = (n: number, isError: boolean): FakeToolCall => ({
        id: `toolu_fake_cmd_${n}`,
        name: 'Bash',
        input: { command: `npm run step-${n}`, description: `Step ${n}` },
        result: isError ? `Exit code 1\nSTEP_${n}_BROKE` : `STEP_${n}_OK`,
        isError,
      });
      this.emitToolTurn(
        [cmd(1, false), cmd(2, false), cmd(3, false), cmd(4, true), cmd(5, false), cmd(6, false), cmd(7, false)],
        'FAILED_PROSE after the run'
      );
      return;
    }

    // A tool that answers with PICTURES (#1240): a `Read` of a picture file
    // (one picture, no text), then a screenshot tool that says something and
    // returns two: a LARGE one, and one of a type nothing can draw.
    if (text === '!shot') {
      const png = { mediaType: 'image/png', data: FAKE_SHOT_PNG };
      const large = { mediaType: 'image/png', data: fakeFlatPng(1200, 800) };
      this.emitToolTurn(
        [
          { id: 'toolu_fake_shot_1', name: 'Read', input: { file_path: 'shot.png' }, result: '', pictures: [png] },
          {
            id: 'toolu_fake_shot_2',
            name: 'mcp__browser__screenshot',
            input: { description: 'Take a screenshot' },
            result: 'SHOT_TAKEN',
            pictures: [large, { mediaType: 'image/tiff', data: 'AAAA' }],
          },
        ],
        'SHOT_PROSE after the pictures'
      );
      return;
    }

    // FILES SENT TO THE USER (issue 2358): `!send <path>|<path>|...`, a
    // `SendUserFile` call the way the real one looks (2.1.332's source, and a
    // saved conversation of 2.1.358): the result is one line of text, and where
    // each file is stands beside it. `!sendfail <path>` is a call the CLI refused.
    const refused = text.startsWith('!sendfail ');
    if (text.startsWith('!send ') || refused) {
      const files = text.slice(refused ? 10 : 6).split('|');
      this.emitToolTurn(
        [
          {
            id: `toolu_fake_send_${++this.requestSeq}`,
            name: 'SendUserFile',
            input: { files, caption: 'FAKE_CAPTION of what was sent', status: 'normal', display: 'render' },
            result: refused
              ? `Attachment "${files[0]}" does not exist. Current working directory: ${this.host.cwd()}.`
              : `${files.length} ${files.length === 1 ? 'file' : 'files'} delivered to user.`,
            isError: refused,
            ...(refused
              ? {}
              : { toolUseResult: { attachments: files.map((f) => ({ path: path.resolve(this.host.cwd(), f), size: 1, isImage: false })) } }),
          },
        ],
        refused ? 'SENDFAIL_PROSE after the call' : 'SEND_PROSE after the files'
      );
      return;
    }

    if (text === '!asked') {
      this.emitToolTurn(
        [
          {
            id: 'toolu_fake_asked',
            name: ASK_USER_QUESTION_TOOL,
            input: { questions: [FAKE_QUESTION_ONE, FAKE_QUESTION_MANY] },
            result: FAKE_ASKED_RESULT,
          },
        ],
        'ASKED_PROSE after the answer'
      );
      return;
    }

    // N assistant MESSAGES in one turn (P2-E18-14) — enough conversation to
    // SCROLL. The tail-pin, the reading-position restore and the keyboard walk
    // all need a feed taller than the pane, and a fake that answers in one
    // paragraph can never produce one.
    //
    // Messages, not content blocks: each one is a full
    // `message_start`…`message_stop`, which is a longer conversation rather
    // than one enormous reply. That is a fixture's convenience and not a
    // measured shape — nothing here is asserting anything about turn framing,
    // only about a feed with more in it than fits.
    // A BACKGROUND TASK THAT OUTLIVES THE TURN (#1752): `!bg <seconds> <what>`.
    //
    // The shape #1752's probe measured on the real CLI for a `Bash` run with
    // `run_in_background` (`spike/probes/1752/captures/bash.json`): the task
    // is listed in `background_tasks_changed` (with `task_started` beside it),
    // the turn ends while it runs; when it finishes, `task_updated`,
    // `task_notification` and an EMPTY list, and then the CLI starts a new turn
    // by itself to report it. `<what>` is the task's `description`. Bounded:
    // a fixture must not keep a child talking for ever.
    //
    // `!bgquiet <seconds> <what>` (#1764) is the same job ending WITHOUT that
    // turn: the list empties and the session says nothing more. Not measured;
    // read from the binary, which queues some task endings as `passive`
    // notifications that start no turn. It is what the notifier's fallback is for.
    const quiet = text.startsWith('!bgquiet ');
    if (text.startsWith('!bg ') || quiet) {
      const [rawSeconds, ...rest] = text.slice(quiet ? 9 : 4).trim().split(/\s+/);
      const seconds = Math.min(Math.max(Number(rawSeconds) || 0, 0), 600);
      const description = rest.join(' ') || 'Background command';
      const task_id = `fakebg${++this.requestSeq}`;
      const task = { task_id, task_type: 'local_bash', description, start_time: Date.now() };
      this.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [task], session_id: this.sessionId });
      this.emit({
        type: 'system',
        subtype: 'task_started',
        task_id,
        description,
        is_backgrounded: true,
        task_type: 'local_bash',
        session_id: this.sessionId,
      });
      this.emitAssistantText(`BACKGROUND-STARTED: ${description}`);
      this.emitResult();
      this.host.later?.(seconds * 1000, () => {
        this.emit({
          type: 'system',
          subtype: 'task_updated',
          task_id,
          patch: { status: 'completed', end_time: Date.now() },
          session_id: this.sessionId,
        });
        this.emit({ type: 'system', subtype: 'task_notification', task_id, status: 'completed', session_id: this.sessionId });
        this.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: this.sessionId });
        if (quiet) return;
        // the turn the CLI starts on its own to report the result
        this.emitInit(cwd);
        this.emitAssistantText(`BACKGROUND-DONE: ${description}`);
        this.emitResult();
      });
      return;
    }
    // MORE WORK THAT OUTLIVES THE TURN (issue 2200), beside `!bg`:
    //
    // `!bglate <seconds> <what>`: `!bgquiet` in the other order. The turn ends
    // FIRST and the list says so a moment later. Not measured on the real CLI,
    // which lists a task when it starts; it is the order a host must survive.
    // `!monitor <seconds> <what>`: a `Monitor` (measured, 1752's findings): it
    // stays listed, each of its two ticks starts a turn that ends while it is
    // still listed, and its end empties the list and starts one more.
    // `!wakeup <seconds>`: a `ScheduleWakeup` (measured there too): NOTHING is
    // listed. Only the call's own result says when. It fires BEFORE that time,
    // as measured, says so in a `command_lifecycle`, and starts a turn.
    if (text.startsWith('!bglate ') || text.startsWith('!monitor ')) {
      const late = text.startsWith('!bglate ');
      const [rawSeconds, ...rest] = text.slice(late ? 8 : 9).trim().split(/\s+/);
      const ms = Math.min(Math.max(Number(rawSeconds) || 0, 0), 600) * 1000;
      const description = rest.join(' ') || 'Background command';
      const task = { task_id: `fakebg${++this.requestSeq}`, task_type: 'local_bash', description, start_time: Date.now() };
      const list = (tasks: unknown[]): void =>
        this.emit({ type: 'system', subtype: 'background_tasks_changed', tasks, session_id: this.sessionId });
      const turn = (said: string): void => {
        this.emitInit(cwd);
        this.emitAssistantText(said);
        this.emitResult();
      };
      if (!late) list([task]);
      this.emitAssistantText(`BACKGROUND-STARTED: ${description}`);
      this.emitResult();
      if (late) this.host.later?.(150, () => list([task]));
      else for (const n of [1, 2]) this.host.later?.((ms * n) / 3, () => turn(`MONITOR-TICK ${n}: ${description}`));
      this.host.later?.(ms, () => {
        list([]);
        if (!late) turn(`BACKGROUND-DONE: ${description}`);
      });
      return;
    }
    // `!cron` and `!cron off` (issue 2377): `CronCreate` and `CronDelete`. The shapes are
    // read from the CLI's own schemas, not captured (`claude-schedules.ts`), and
    // nothing fires here: what a host has to know is that one is set. On a line of
    // its own, so that another session's message can ask for it too.
    const cron = /^!cron( off)?$/m.exec(text);
    if (cron) {
      const set = !cron[1];
      this.emitToolTurn(
        [
          {
            id: `toolu_fake_cron_${++this.requestSeq}`,
            name: set ? 'CronCreate' : 'CronDelete',
            input: set ? { cron: '*/5 * * * *', prompt: 'look again', recurring: true } : { id: 'fakecron' },
            result: set ? 'Scheduled recurring job fakecron.' : 'Cancelled job fakecron.',
            toolUseResult: set ? { id: 'fakecron', humanSchedule: 'Every 5 minutes', recurring: true } : { id: 'fakecron' },
          },
        ],
        set ? 'CRON-SET' : 'CRON-OFF'
      );
      return;
    }
    if (text.startsWith('!wakeup ')) {
      const seconds = Math.min(Math.max(Number(text.slice(8).trim()) || 0, 0), 600);
      const scheduledFor = Date.now() + seconds * 1000 + 42_000;
      this.emitToolTurn(
        [
          {
            id: `toolu_fake_wake_${++this.requestSeq}`,
            name: 'ScheduleWakeup',
            input: { delaySeconds: seconds, reason: 'fake', prompt: 'go on' },
            result: `Next wakeup scheduled (in ${seconds}s).`,
            toolUseResult: { scheduledFor, clampedDelaySeconds: seconds, wasClamped: false },
          },
        ],
        'WAKEUP-SCHEDULED'
      );
      this.host.later?.(seconds * 1000, () => {
        this.emit({
          type: 'command_lifecycle',
          command_uuid: `fakewake${++this.requestSeq}`,
          state: 'started',
          wakeup_source: 'loop_wakeup',
          scheduled_for: scheduledFor,
          session_id: this.sessionId,
        });
        this.emitInit(cwd);
        this.emitAssistantText('WOKEN');
        this.emitResult();
      });
      return;
    }
    // AN ORCHESTRATOR'S WORKERS (#1776): `!workers <seconds> <folder> [<folder>...]`.
    //
    // One background subagent per folder, in the frames #1776's probe measured
    // on CLI 2.1.337 (`spike/findings/1776-worker-worktree.md`): the list in
    // `background_tasks_changed`, a `task_started` with `task_type:
    // "local_agent"` whose `prompt` names the folder (how
    // `.claude/skills/orchestrate` dispatches), a `task_progress`, and the turn
    // ends while they run. After `<seconds>` the FIRST completes and the
    // SECOND fails; any others complete. A folder written as `-` gives a
    // worker whose prompt names no folder. Bounded like `!bg`.
    if (text.startsWith('!workers ')) {
      const [rawSeconds, ...folders] = text.slice(9).trim().split(/\s+/);
      const seconds = Math.min(Math.max(Number(rawSeconds) || 0, 0), 600);
      const started = folders.slice(0, 8).map((folder, i) => {
        const n = ++this.requestSeq;
        const where = folder === '-' ? '' : `Work ONLY in the folder ${folder}. `;
        return {
          task_id: `fakeworker${n}`,
          tool_use_id: `toolu_fakeworker${n}`,
          description: `Worker ${i + 1}`,
          prompt: `${where}Do the ticket, then reply with the single word done.`,
        };
      });
      const listed = (from: number): Array<Record<string, unknown>> =>
        started.slice(from).map((w) => ({
          task_id: w.task_id,
          task_type: 'local_agent',
          description: w.description,
          start_time: Date.now(),
        }));
      this.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: listed(0), session_id: this.sessionId });
      for (const w of started) {
        this.emit({
          type: 'system',
          subtype: 'task_started',
          ...w,
          subagent_type: 'general-purpose',
          is_backgrounded: true,
          spawn_depth: 1,
          task_type: 'local_agent',
          session_id: this.sessionId,
        });
        this.emit({
          type: 'system',
          subtype: 'task_progress',
          task_id: w.task_id,
          tool_use_id: w.tool_use_id,
          description: `Running the tests for ${w.description}`,
          last_tool_name: 'Bash',
          session_id: this.sessionId,
        });
      }
      this.emitAssistantText(`WORKERS-STARTED: ${started.length}`);
      this.emitResult();
      this.host.later?.(seconds * 1000, () => {
        started.forEach((w, i) => {
          const status = i === 1 ? 'failed' : 'completed';
          this.emit({
            type: 'system',
            subtype: 'task_updated',
            task_id: w.task_id,
            patch: { status, end_time: Date.now() },
            session_id: this.sessionId,
          });
          this.emit({
            type: 'system',
            subtype: 'task_notification',
            task_id: w.task_id,
            tool_use_id: w.tool_use_id,
            status,
            summary: status === 'failed' ? 'could not finish' : 'done',
            session_id: this.sessionId,
          });
        });
        this.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: this.sessionId });
        this.emitInit(cwd);
        this.emitAssistantText(`WORKERS-DONE: ${started.length}`);
        this.emitResult();
      });
      return;
    }
    if (text.startsWith('!bulk ')) {
      const [rawCount, ...rest] = text.slice(6).trim().split(/\s+/);
      // Bounded: this is a test fixture, and an unbounded count is a way to
      // hang the harness by typo rather than a feature.
      const count = Math.min(Math.max(Math.trunc(Number(rawCount)) || 0, 0), 200);
      const prefix = rest.join(' ') || 'BULK_BLOCK_';
      // No thinking block: this verb is about VOLUME, and 200 signature deltas
      // buy nothing the plain-turn tests do not already pin.
      for (let i = 1; i <= count; i++) this.emitAssistantText(`${prefix}${i}`, true, false);
      this.emitResult();
      return;
    }
    this.emitAssistantText(`FAKE-REPLY: ${text}`);
    this.emitResult();
  }

  /**
   * A turn whose content is TOOL CALLS, in the shape the real CLI emits them.
   *
   * The same two measured rules `emitAssistantText`'s docblock records, because
   * they are properties of the CLI and not of text: ONE `assistant` message per
   * content block, each carrying a single-element `content` array (so every one
   * of them reports content index 0 while the stream events that built it were
   * addressed 0, 1, 2…), and each arriving MID-STREAM, before its own
   * `content_block_stop`.
   *
   * The tool INPUT is streamed as `input_json_delta` — fragments of half-written
   * JSON — and never as anything renderable. That is deliberate and it is what
   * `StreamFeed` is built against: the row opens on `content_block_start`, which
   * carries the tool's NAME whole, and stays a shell until the message fills in
   * its input. A fake that streamed the input as text would let a host render
   * half a path and call it a tool row.
   *
   * The turn ends with a `user` message carrying a `tool_result`, which is how
   * the Bash box's OUT section gets anything to show.
   *
   * ONE THING HERE IS SYNTHETIC, and is called out rather than left to look
   * measured: the PROSE COMES AFTER the tool calls. A real turn that reaches for
   * tools normally ends at them. It is arranged this way so that block ORDER is
   * observable from the outside — a builder that ignored `content_block_start`
   * and took its ordering from the `assistant` messages alone would render these
   * identically if the prose came first, so a prose-first turn could not tell
   * the two apart. Everything else about the shape is the measured one.
   */
  private emitToolTurn(
    calls: FakeToolCall[] = DEFAULT_TOOL_CALLS,
    prose = 'STREAM_PROSE answer',
    finish = true
  ): void {
    // ONE api message for the whole turn — its tool calls AND the prose below
    // share this id, which is what a message split across several lines looks
    // like (see `newMessageId`).
    const id = this.newMessageId();
    this.ev({ type: 'message_start', message: { role: 'assistant', id, content: [] } });
    let index = 0;
    for (const call of calls) {
      // the NAME arrives whole; the input does not
      this.ev({
        type: 'content_block_start',
        index,
        content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} },
      });
      // a real prefix of this call's real input, so the fragment is one a host
      // could in principle accumulate — not a constant that parses to nothing
      this.ev({
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input).slice(0, 8) },
      });
      const content = [{ type: 'tool_use', id: call.id, name: call.name, input: call.input }];
      const message = { role: 'assistant', id, content };
      this.emit({ type: 'assistant', message, session_id: this.sessionId, parent_tool_use_id: null });
      this.transcribe('assistant', message);
      this.ev({ type: 'content_block_stop', index });
      index += 1;
    }

    // prose LAST, so "the tools rendered above the answer" is a claim the test
    // can make rather than an accident of the fake sending text first
    // (a scripted turn may have none — #1082)
    if (prose) {
      this.ev({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      for (const piece of prose.match(/[\s\S]{1,8}/g) ?? []) {
        this.ev({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
      }
      const proseMessage = { role: 'assistant', id, content: [{ type: 'text', text: prose }] };
      this.emit({ type: 'assistant', message: proseMessage, session_id: this.sessionId, parent_tool_use_id: null });
      this.transcribe('assistant', proseMessage);
      this.ev({ type: 'content_block_stop', index });
    }
    this.ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' } });
    this.ev({ type: 'message_stop' });

    // The tool's OUTPUT, as the CLI emits it: a `user` message, but NOT a
    // replayed one. No `isReplay` here on purpose — the flag marks a turn the
    // host itself sent being handed back (`RCg`, applied only to inbound
    // messages; see `onUser`), and a tool result is the CLI's own output. A
    // fake that marked this too would teach a host to drop its tool results as
    // duplicates.
    for (const call of calls) {
      if (call.result === undefined) continue;
      const resultMessage = {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: call.id,
            content:
              call.pictures === undefined
                ? call.result
                : [
                    ...(call.result ? [{ type: 'text', text: call.result }] : []),
                    ...call.pictures.map((p) => ({
                      type: 'image',
                      source: { type: 'base64', media_type: p.mediaType, data: p.data },
                    })),
                  ],
            is_error: call.isError === true,
          },
        ],
      };
      this.emit({
        type: 'user',
        message: resultMessage,
        session_id: this.sessionId,
        parent_tool_use_id: null,
        ...(call.toolUseResult ? { tool_use_result: call.toolUseResult } : {}),
      });
      this.transcribe('user', resultMessage, undefined, undefined, call.toolUseResult);
    }
    if (finish) this.emitResult();
  }

  /**
   * A control request FROM the host (#154). Only `interrupt` today.
   *
   * The fake models an interrupt as "the turn ends now": it takes back any
   * request it is still holding, answers the interrupt, and closes the turn
   * with an error result, so a test can tell an interrupted turn from a
   * completed one. The take-back and its order are MEASURED (#1268, 2.1.288);
   * the `INTERRUPTED` text is the fake's own marker, not something the real CLI
   * writes (it writes a `[Request interrupted by user for tool use]` user
   * message and an `error_during_execution` result).
   */
  private onControlRequest(msg: Record<string, unknown>): void {
    const req = msg.request as { subtype?: unknown } | undefined;
    const requestId = asDisplayString(msg.request_id);
    // Nothing can be correlated without one, so there is nothing useful to
    // answer. Hoisted above every branch rather than repeated in one of them.
    if (!requestId) return;
    // ── The control channel's verbs (#721) ───────────────────────────────────
    //
    // MODELLED ON MEASURED ENVELOPES, and the fake is faithful about the two
    // details that matter, because a fake that got either wrong would let a
    // broken correlator pass:
    //
    //  * `request_id` is NESTED inside `response`, never at the top level —
    //    the opposite of the inbound `can_use_tool` this file also emits;
    //  * a refusal is `{subtype:"error", error:"<sentence written for a human>"}`.
    //
    // The model LIST is the real one, trimmed to the fields we model. What the
    // fake deliberately does NOT do is pretend the switch had an effect: the
    // real proof is that `system:init.model` changes on the next turn, and only
    // the real CLI can produce that. See `docs/reference-implementations.md`
    // §1.2.2 for the captures.
    // #1635: `initialize` is how the host asks for suggested next prompts,
    // and the only field of it this fake models. The real answer is ~28 KB of
    // commands, agents and account data that nothing here reads.
    if (req?.subtype === 'initialize') {
      // absent changes nothing: a second `initialize` that only wants the
      // command list (issue 2145) must not switch them off
      const wanted = (req as { promptSuggestions?: unknown }).promptSuggestions;
      if (wanted !== undefined) this.promptSuggestions = wanted === true;
      const trust = (req as { workspaceTrust?: { accepted?: unknown; directory?: unknown } }).workspaceTrust;
      const recorded = trust?.accepted === true && typeof trust.directory === 'string' ? this.host.acceptFolder?.(trust.directory) === true : undefined;
      this.emit({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response: {
            commands: ['clear', 'compact', ...(this.host.commands?.() ?? [])].map((name) => ({ name, description: '' })),
            models: FAKE_MODELS,
            ...(recorded === undefined ? {} : { workspace_trust_recorded: recorded }),
          },
        },
      });
      return;
    }
    // Acknowledged, strict boolean, and IGNORED: CLI 2.1.337 measured.
    if (req?.subtype === 'set_prompt_suggestions_paused') {
      const paused = (req as { paused?: unknown }).paused;
      this.emit({
        type: 'control_response',
        response:
          typeof paused === 'boolean'
            ? { subtype: 'success', request_id: requestId }
            : {
                subtype: 'error',
                request_id: requestId,
                error: 'Invalid set_prompt_suggestions_paused: Invalid input: expected boolean',
              },
      });
      return;
    }
    if (req?.subtype === 'list_models') {
      this.emit({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: { models: FAKE_MODELS },
        },
      });
      return;
    }
    // #1115 — both verbs as MEASURED on 2.1.288 (claude-effort.ts):
    //  * `get_settings` answers `{effective, sources, applied}`, and `applied`
    //    carries the model and the effort actually in force;
    //  * `apply_flag_settings` answers `success` WITH NO PAYLOAD, and — the
    //    trap — does so for a level it does not know, changing nothing. A
    //    fake that refused a bad level would hide a consumer that trusts the
    //    acknowledgement.
    if (req?.subtype === 'get_settings') {
      this.emit({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: {
            effective: this.effortFlag ? { effortLevel: this.effortFlag } : {},
            sources: [],
            applied: { model: this.model, effort: this.appliedEffort() },
          },
        },
      });
      return;
    }
    // #715 — `get_context_usage` as MEASURED on 2.1.288
    // (claude-context-usage.ts): the fill as a whole-number `percentage`
    // with the counts behind it, among much else. `memoryFiles` is here
    // with a path in it on purpose: the real answer carries paths, and the
    // app must not pass them on.
    if (req?.subtype === 'get_context_usage') {
      const maxTokens = 200000;
      this.emit({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: {
            categories: [],
            totalTokens: Math.round((this.contextPercent / 100) * maxTokens),
            maxTokens,
            rawMaxTokens: maxTokens,
            percentage: this.contextPercent,
            model: this.model,
            memoryFiles: [{ path: '/fake/home/.claude/CLAUDE.md', type: 'User', tokens: 1 }],
            autoCompactThreshold: 167000,
            isAutoCompactEnabled: true,
          },
        },
      });
      return;
    }
    if (req?.subtype === 'apply_flag_settings') {
      const settings = (req as { settings?: unknown }).settings;
      if (settings && typeof settings === 'object' && 'effortLevel' in settings) {
        this.effortSets++;
        const level = (settings as { effortLevel?: unknown }).effortLevel;
        if (level === null) this.effortFlag = null;
        else if (typeof level === 'string' && (FAKE_LEVELS as readonly string[]).includes(level)) {
          this.effortFlag = level;
        }
        // anything else: success, and nothing changes
      }
      this.emit({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId },
      });
      return;
    }
    // #1782 — `remote_control`, the measured way. `enabled` is read by
    // TRUTHINESS, as the real handler does (`if(ye.enabled)`): the app must
    // validate before the wire, and a fake that refused a non-boolean would
    // hide one that does not.
    if (req?.subtype === 'remote_control') {
      const r = req as { enabled?: unknown; name?: unknown };
      if (!r.enabled) {
        this.rcOn = false;
        // success with NO `response` key, and no bridge_state frame (measured)
        this.emit({ type: 'control_response', response: { subtype: 'success', request_id: requestId } });
        return;
      }
      if (this.rcRefuseNext) {
        this.rcRefuseNext = false;
        this.emit({
          type: 'control_response',
          response: {
            subtype: 'error',
            request_id: requestId,
            error: 'Remote Control initialization failed: FAKE refusal',
          },
        });
        return;
      }
      if (!this.rcOn) {
        this.rcOn = true;
        this.rcEpoch += 1;
      }
      this.emit({ type: 'system', subtype: 'bridge_state', state: 'ready', session_id: this.sessionId });
      this.emit({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: {
            session_url: `https://claude.ai/code/session_fake_bridge_${this.rcEpoch}`,
            connect_url: 'https://claude.ai/code?environment=env_fake',
            environment_id: 'env_fake',
            bridge_epoch: this.rcEpoch,
            bridge_session_id: `session_fake_bridge_${this.rcEpoch}`,
            keeps_session_on_exit: (r as { keep_session_on_exit?: unknown }).keep_session_on_exit === true,
          },
        },
      });
      this.emit({
        type: 'system',
        subtype: 'bridge_state',
        state: 'connected',
        bridge_epoch: this.rcEpoch,
        session_id: this.sessionId,
      });
      return;
    }
    if (req?.subtype === 'set_model') {
      const model = (req as { model?: unknown }).model;
      // DERIVED from what this fake actually lists, never a parallel array. A
      // hand-kept accept-list drifts from the list on screen, and then the fake
      // accepts a model it never offered (or refuses one it did) — which is a
      // fake teaching a consumer the wrong lesson.
      const known: readonly string[] = FAKE_MODELS.map((m) => m.value);
      if (typeof model !== 'string') {
        // the CLI's own words for this case, verbatim
        this.emit({
          type: 'control_response',
          response: {
            subtype: 'error',
            request_id: requestId,
            error: 'set_model: model must be a string',
          },
        });
        return;
      }
      if (!known.includes(model)) {
        this.emit({
          type: 'control_response',
          response: {
            subtype: 'error',
            request_id: requestId,
            error: `Model "${model}" is not a recognized model id. Run /model to see available models.`,
          },
        });
        return;
      }
      this.model = model;
      // NO `response` KEY. The real `set_model` success carries none, and a
      // fake that helpfully added `{}` would hide a reader that assumes one.
      this.emit({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId },
      });
      return;
    }
    // ── MCP, scripted (#1420) ────────────────────────────────────────────────
    // Only when the spec asked for it; otherwise these fall to the
    // unsupported branch below, which is where they always went.
    const mcp = this.host.mcp?.();
    if (mcp && req?.subtype === 'mcp_status') {
      this.emit({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response: { mcpServers: mcp.status } },
      });
      return;
    }
    if (mcp && req?.subtype === 'mcp_authenticate') {
      const name = asDisplayString((req as { serverName?: unknown }).serverName);
      const answer = mcp.authenticate?.[name];
      const reply = (): void =>
        this.emit({
          type: 'control_response',
          response: answer
            ? { subtype: 'success', request_id: requestId, response: answer }
            : { subtype: 'error', request_id: requestId, error: `Server not found: ${name}` },
        });
      const delay = mcp.authenticateDelayMs;
      if (typeof delay === 'number' && Number.isFinite(delay) && delay > 0) setTimeout(reply, delay);
      else reply();
      return;
    }
    // An unknown verb fails CLEAN and leaves the session alive — measured
    // ("Unsupported control request subtype: …"), and the fail-open (P6)
    // guarantee a consumer is allowed to rely on. Previously anything that was
    // not `interrupt` was silently dropped, which looks to a caller exactly
    // like a CLI that has stopped answering.
    if (req?.subtype !== 'interrupt') {
      this.emit({
        type: 'control_response',
        response: {
          subtype: 'error',
          request_id: requestId,
          error: `Unsupported control request subtype: ${asDisplayString(req?.subtype)}`,
        },
      });
      return;
    }
    // Every request still held is TAKEN BACK first, and only then is the
    // interrupt acknowledged (#1268). Cancel, then ack, then result is the
    // measured order on 2.1.288: the `control_cancel_request` arrived 2 ms after
    // the interrupt, ahead of the interrupt's own `control_response` and ahead
    // of the `result`, for an approval and for a question alike. The probe only
    // ever held ONE request; cancelling several in the order they were asked is
    // this fake's own choice
    // (`spike/findings/1268-held-request-on-interrupt.md`). This used to clear
    // `pending` silently, so no test could watch the bar close the way it does
    // against the real CLI. An answer that arrives for one of these afterwards
    // finds nothing in `pending` and is ignored, which is also what the real
    // CLI was measured to do.
    for (const held of this.pending.keys()) {
      this.emit({ type: 'control_cancel_request', request_id: held });
    }
    this.pending.clear();
    this.emit({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: requestId,
        response: { still_queued: [] },
      },
    });
    // the open call is answered too, as failed (`spike/probes/1268/captures/subagent.json`)
    if (this.openEdit) this.endOpenEdit('interrupted', true);
    this.emitAssistantText('INTERRUPTED');
    this.emitResult(true);
  }

  private onControlResponse(msg: Record<string, unknown>): void {
    const r = msg.response as Record<string, unknown> | undefined;
    const id = asDisplayString(r?.request_id);
    // #1782: what the host answered our work-secret ask, said as the turn's text
    if (id && id === this.rcSecretAsk) {
      this.rcSecretAsk = null;
      this.emitAssistantText(
        r?.subtype === 'error' ? `WORK-SECRET: refused (${asDisplayString(r.error)})` : 'WORK-SECRET: answered'
      );
      this.emitResult();
      return;
    }
    const req = this.pending.get(id);
    if (!req) return; // an answer to something we never asked: ignore, do not crash
    this.pending.delete(id);

    const inner = (r?.response ?? {}) as Record<string, unknown>;
    // A QUESTION reports what it was ANSWERED, not what it wrote (#563). The
    // real CLI's tool_result does the same thing in prose ("Your questions have
    // been answered: …"), and the wording of the three cases below tracks the
    // three the probe measured: answered, answered with nothing, refused.
    if (req.toolName === ASK_USER_QUESTION_TOOL) {
      if (inner.behavior !== 'allow') {
        this.emitAssistantText('QUESTION DENIED');
        this.emitResult();
        return;
      }
      const updated = (inner.updatedInput ?? {}) as Record<string, unknown>;
      const answers = (updated.answers ?? {}) as Record<string, unknown>;
      const pairs = Object.entries(answers).map(([q, a]) => `${q}=${String(a)}`);
      this.emitAssistantText(pairs.length ? `ANSWERS: ${pairs.join(' | ')}` : 'ANSWERS: none');
      this.emitResult();
      return;
    }

    // "Approve this plan" (#588). Allowed: the CLI leaves plan mode and SAYS SO
    // before it carries on; denied: it stays, and reports.
    if (req.toolName === EXIT_PLAN_MODE_TOOL) {
      if (inner.behavior === 'allow') {
        this.emit({
          type: 'system',
          subtype: 'status',
          session_id: this.sessionId,
          permissionMode: 'default',
          uuid: this.sessionId,
        });
        this.emitAssistantText('PLAN APPROVED — left plan mode');
      } else {
        this.emitAssistantText('PLAN DENIED — still in plan mode');
      }
      this.emitResult();
      return;
    }

    const filePath = asDisplayString(req.input.file_path);
    if (this.openEdit && this.openEdit.id === req.callId) {
      if (inner.behavior === 'allow') this.runOpenEdit(req.callId);
      else {
        this.endOpenEdit('denied', true);
        this.emitAssistantText(`denied write to ${filePath}`);
        this.emitResult();
      }
      return;
    }
    let said = '';
    if (inner.behavior === 'allow') {
      try {
        // Actually perform it, so a test can assert the FILE rather than our
        // narration — the same thing S-10 probe B checked.
        this.host.writeFile(filePath, asDisplayString(req.input.content));
        said = `wrote ${filePath}`;
      } catch (e) {
        said = `failed to write ${filePath}: ${errorText(e)}`;
      }
    } else {
      said = `denied write to ${filePath}`;
      // ⚠️ THE DENIAL `message` IS NARRATED (#973), and it is the only way an
      // e2e can assert what actually went out on the wire rather than what a
      // renderer called. The real CLI does not print it — it feeds it to the
      // MODEL, which is the whole reason its wording matters — so the nearest
      // honest analogue a fake can offer is to say it out loud. On its own
      // line, so the existing `/denied write to/` assertions are untouched.
      const why = asDisplayString(inner.message);
      if (why) said += `\nDENIAL MESSAGE: ${why}`;
    }
    // A `!permhang` request stops here, whatever happened: the tool has run and
    // the CLI has gone quiet, which is the state a host must survive without
    // claiming a question is still outstanding (#310). The file is the
    // observable; the silence is the test. The guard sits OUTSIDE the branches
    // so a failed write cannot break the silence it was asked for.
    if (req.hang) return;
    this.emitAssistantText(said);
    this.emitResult();
  }

  /**
   * Output that keeps arriving after a request was raised (#1258).
   *
   * Each piece is a WHOLE message (`message_start` … `message_stop`, with its
   * `assistant` frame), so the stream stays well formed however many arrive and
   * both frame types a host maps to "working" are on the wire. Not transcribed:
   * the subject is the live stream, and a transcript line per tick would be a
   * second source for the same words.
   *
   * Bounded at forty more after the first (ten seconds): a fixture, and a request nobody
   * answers must not have a child process talking for ever.
   */
  private streamOnWhileHeld(requestId: string, tick = 0): void {
    if (!this.pending.has(requestId)) return;
    this.emitAssistantText(`STREAMING-ON ${tick}`, false, false);
    if (tick < 40) this.host.later?.(250, () => this.streamOnWhileHeld(requestId, tick + 1));
  }

  /** The open edit runs: it ends when the test says so, unless it was stopped. */
  private runOpenEdit(id: string): void {
    const edit = this.openEdit;
    if (!edit || edit.id !== id) return;
    if (!this.host.exists?.(`${edit.filePath}.go`)) {
      this.host.later?.(25, () => this.runOpenEdit(id));
      return;
    }
    this.host.writeFile(edit.filePath, edit.content);
    this.host.fireHook?.({
      hook_event_name: 'PostToolUse',
      session_id: this.sessionId,
      cwd: this.host.cwd(),
      tool_name: 'Edit',
      tool_input: { file_path: edit.filePath },
      tool_response: {},
      tool_use_id: id,
      duration_ms: 1,
    });
    this.endOpenEdit('edited', false);
    this.emitAssistantText(`edited ${edit.filePath}`);
    this.emitResult();
  }

  private endOpenEdit(content: string, isError: boolean): void {
    const id = this.openEdit?.id;
    this.openEdit = null;
    const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] };
    this.emit({ type: 'user', message, session_id: this.sessionId, parent_tool_use_id: null });
    this.transcribe('user', message);
  }

  /** Raises the request and returns its id. `callId` when its tool call was sent. */
  private askPermission(toolName: string, input: Record<string, unknown>, hang = false, callId?: string): string {
    const request_id = `fake-req-${++this.requestSeq}`;
    this.pending.set(request_id, { toolName, input, hang, callId });
    // A QUESTION carries none of the permission furniture (#563), and the real
    // capture is why: the CLI's `AskUserQuestion` request has no
    // `decision_reason`, no `decision_reason_type` and no
    // `permission_suggestions` — there is nothing to justify and nothing to
    // suggest, because it is not asking for permission. A fake that attached
    // "which is a sensitive file" to a question would have the panel rendering
    // a safety warning nobody sent.
    // …and neither does `ExitPlanMode` (#588's capture): a plan is not a
    // sensitive file, and the real request says nothing of the kind.
    const question = toolName === ASK_USER_QUESTION_TOOL || toolName === EXIT_PLAN_MODE_TOOL;
    // Shape copied verbatim from S-10 probe B's captured control_request,
    // including `decision_reason_type: 'safetyCheck'` and the suggestion —
    // those are exactly what P2-E18-07 has to render.
    this.emit({
      type: 'control_request',
      request_id,
      request: {
        subtype: 'can_use_tool',
        tool_name: toolName,
        display_name: toolName,
        input,
        ...(question
          ? {}
          : {
              description: asDisplayString(input.file_path),
              // ...and a command that is asked about by an ordinary rule has no
              // reason (read in CLI 2.1.332: `rule` sends none, and `subcommandResults`
              // only that of a part with one of its own, such as a safety check)
              ...(typeof input.file_path === 'string'
                ? {
                    decision_reason: `Claude requested permissions to edit ${input.file_path}, which is a sensitive file.`,
                    decision_reason_type: 'safetyCheck',
                  }
                : {}),
              permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
              classifier_approvable: true,
            }),
        tool_use_id: callId ?? `toolu_fake_${this.requestSeq}`,
      },
    });
    return request_id;
  }

  private emitInit(cwd: string): void {
    this.emit({
      type: 'system',
      subtype: 'init',
      cwd,
      session_id: this.sessionId,
      tools: ['Read', 'Write', 'Edit', 'Bash'],
      mcp_servers: this.mcpSkills ? [{ name: 'fake docs', status: 'connected' }] : [],
      model: this.model,
      permissionMode: 'default',
      slash_commands: [
        'clear',
        'compact',
        'cost',
        'fake-only',
        ...(this.host.commands?.() ?? []),
        ...(this.mcpSkills ? ['fake_docs:lookup', 'fake-plugin:tidy'] : []),
      ],
      ...(this.apiKeySource !== undefined && { apiKeySource: this.apiKeySource }),
      ...(this.fastModeState !== undefined && { fast_mode_state: this.fastModeState }),
      claude_code_version: '0.0.0-fake',
      output_style: 'default',
      agents: [],
      skills: [],
      plugins: this.mcpSkills ? [{ name: 'fake-plugin', path: '/fake/plugins/fake-plugin' }] : [],
      uuid: this.sessionId,
    });
  }

  /**
   * `/clear` — throw the conversation away and mint a new one (#752).
   *
   * THE MEASURED SEQUENCE, reproduced in order, from #748's probes against the
   * real CLI 2.1.245 (full timelines on that issue):
   *
   *     SENT /clear
   *     +16ms  conversation_reset   session_id = the OLD conversation
   *                                 new_conversation_id = a third id
   *     +36ms  system:init          session_id = the NEW conversation
   *     +36ms  result subtype=success
   *
   * Three things here are deliberately faithful to a measurement rather than to
   * what a tidy fake would do, because this file's whole argument is that a
   * fake kinder than the real thing hides the bug it exists to catch:
   *
   * 1. **NO USER ECHO** — see `onUser`. `--replay-user-messages` is on and the
   *    CLI still sends none for this command.
   * 2. **`new_conversation_id` IS NOT THE ID THE INIT ANNOUNCES.** Measured:
   *    one exchange carried three distinct ids. `stream-feed.ts` calls that
   *    field a decoy and deliberately ignores it; a fake that made the two
   *    agree would let a consumer adopt it and pass, then double-wipe against
   *    the real CLI. So the fake mints a throwaway for that field.
   * 3. **NO TRANSCRIPT LINE.** Unmeasured, and said out loud rather than
   *    implied: the real CLI's JSONL behaviour for `/clear` was not captured.
   *    Writing one into the OLD file would append to a conversation just
   *    discarded, and into the NEW one would record a prompt the user never
   *    sent to it. Neither is obviously right, so the fake does the thing with
   *    no consequences and this comment marks the gap.
   *
   * The `result` is what returns the session to `idle`; without it the card sits
   * in `working` for ever, which is `!hang`'s job and not this one.
   *
   * TWO THINGS THIS DOES NOT DO, both unmeasured against the real CLI and both
   * unreachable from any test here — written down rather than left to be
   * discovered: a `/clear` while a `can_use_tool` is outstanding leaves that
   * request dangling in `pending` (the ⋯ menu IS live in `needs-permission`,
   * since `controlsLocked` covers only starting/dead), and a resumed session
   * cleared before its first turn still emits `RESUMED-FROM:<pre-clear id>` on
   * the next one, into the fresh conversation.
   *
   * THE TIMING IS COLLAPSED. The gaps quoted above are real; all three messages
   * go out in one synchronous tick here, because this class is synchronous by
   * design. Order is what #748 turns on and order is preserved — but it means
   * no test driven by this fake can observe an idempotency break that spans
   * ticks, and that is a limit of the fake rather than evidence of its absence.
   */
  private onClear(cwd: string): void {
    const gone = this.sessionId;
    this.clears += 1;
    // a cleared conversation is an empty window again (#715)
    this.contextPercent = 4;
    this.emit({
      type: 'conversation_reset',
      session_id: gone,
      // The decoy — see (2) above. `nextSessionId` is deliberately NOT spent on
      // it: nothing may adopt this value, and claiming a real id would make the
      // filesystem counter lie about how many conversations exist.
      new_conversation_id: this.derivedId('d'),
      uuid: this.derivedId('e'),
    });
    // ROTATED, which is the whole point of the item: until now the fake's id
    // never moved, so the Feed's wipe — keyed on exactly this rotation — could
    // not be reached by any e2e on the Direct transport.
    //
    // `!== gone` is not paranoia. `claimFakeSessionId` FAILS OPEN to
    // `fakeSessionId(0)`, which on the common single-card path is this session's
    // own id — so an unusable filesystem would "rotate" to the id we already
    // had, emitting a reset and an init naming one conversation. The real CLI
    // cannot produce that, and a fake that can is a fake teaching a consumer to
    // tolerate it.
    const claimed = this.host.nextSessionId?.();
    this.sessionId = claimed !== undefined && claimed !== gone ? claimed : this.derivedId('c');
    this.emitInit(cwd);
    this.emitResult();
  }

  /**
   * `/compact`, in the shape the real CLI emits it.
   *
   * MEASURED 2026-10-12 against the PATH CLI 2.1.288 with our exact argument
   * list (`spike/probes/1026/`, findings in
   * `spike/findings/1026-not-for-the-live-view.md`). In order:
   *
   *   system:status {status:"compacting"}
   *   system:status {status:null, compact_result:"success"}
   *   system:init                      (the SAME session id: nothing rotates)
   *   system:compact_boundary {compact_metadata}
   *   user  {isReplay:false, isSynthetic:true}   <- THE SUMMARY, as a string
   *   user  {isReplay:true}  "<local-command-stdout>Compacted </local-command-stdout>"
   *   result:success
   *
   * No echo of `/compact` itself, and no `assistant` frame at all.
   *
   * THE SUMMARY IS THE POINT. It is a `user` message nobody typed, thousands
   * of characters long, and the only thing that says so on the wire is
   * `isSynthetic: true`. In the transcript the same message is written with
   * `isCompactSummary: true` and `isVisibleInTranscriptOnly: true` instead,
   * and no `isSynthetic`: two spellings of one fact, which is exactly what a
   * host has to get right and what this fake could not exercise before.
   */
  private onCompact(cwd: string): void {
    const system = (subtype: string, more: Record<string, unknown>): void =>
      this.emit({ type: 'system', subtype, ...more, session_id: this.sessionId });
    system('status', { status: 'compacting' });
    system('status', { status: null, compact_result: 'success' });
    this.emitInit(cwd);
    system('compact_boundary', {
      compact_metadata: { trigger: 'manual', pre_tokens: 32516, post_tokens: 4760 },
    });
    const summary = { role: 'user', content: FAKE_COMPACT_SUMMARY };
    this.emit({
      type: 'user',
      message: summary,
      session_id: this.sessionId,
      parent_tool_use_id: null,
      timestamp: new Date().toISOString(),
      isReplay: false,
      isSynthetic: true,
    });
    this.host.appendTranscript?.({
      type: 'system',
      subtype: 'compact_boundary',
      sessionId: this.sessionId,
      cwd,
      timestamp: new Date().toISOString(),
      isSidechain: false,
      isMeta: false,
      content: 'Conversation compacted',
      // measured (#1259): the transcript spells the stream's `compact_metadata`
      // in camelCase, with the same counts
      compactMetadata: { trigger: 'manual', preTokens: 32516, postTokens: 4760, durationMs: 10396 },
    });
    this.host.appendTranscript?.({
      type: 'user',
      sessionId: this.sessionId,
      cwd,
      timestamp: new Date().toISOString(),
      isSidechain: false,
      // measured: this line carries NO `isMeta` key at all
      isVisibleInTranscriptOnly: true,
      isCompactSummary: true,
      message: summary,
    });
    this.emit({
      type: 'user',
      message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' },
      session_id: this.sessionId,
      parent_tool_use_id: null,
      timestamp: new Date().toISOString(),
      isReplay: true,
    });
    // a compacted conversation is a mostly empty window again (#715)
    this.contextPercent = 6;
    this.emitResult();
  }

  /**
   * A uuid-SHAPED id derived from this session's, for the values a `/clear`
   * needs that must not come from the shared counter.
   *
   * `claimFakeSessionId` puts a zero-padded DECIMAL in the last group, so a
   * group opening with a hex letter cannot collide with any id it hands out —
   * which is the property that lets this exist at all. Deterministic, so a spec
   * can still name what it expects.
   */
  private derivedId(tag: 'c' | 'd' | 'e'): string {
    return `${this.sessionId.slice(0, 24)}${tag}${String(this.clears).padStart(11, '0')}`;
  }

  /** Mirror a turn into the JSONL transcript, the way the real CLI does. */
  private transcribe(
    type: 'user' | 'assistant',
    message: unknown,
    cwd?: string,
    uuid?: string,
    toolUseResult?: Record<string, unknown>
  ): void {
    this.host.appendTranscript?.({
      type,
      ...(uuid !== undefined && { uuid }),
      sessionId: this.sessionId,
      cwd: cwd ?? this.host.cwd(),
      timestamp: new Date().toISOString(),
      isSidechain: false,
      isMeta: false,
      message,
      ...(toolUseResult && { toolUseResult }),
    });
  }

  private ev(event: Record<string, unknown>): void {
    this.emit({
      type: 'stream_event',
      event,
      session_id: this.sessionId,
      parent_tool_use_id: null,
    });
  }

  /**
   * A turn's assistant output, in the shape the REAL CLI emits it.
   *
   * MEASURED 2026-08-02 against the PATH CLI with our exact argument list
   * (`spike/s11/probe-140-slash-flags.cjs`, three turns, identical every time):
   *
   *   message_start
   *   content_block_start(0, thinking) -> delta.. -> ASSISTANT -> content_block_stop(0)
   *   content_block_start(1, text)     -> delta.. -> ASSISTANT -> content_block_stop(1)
   *   message_delta -> message_stop -> result
   *
   * Two things here are NOT what this fake used to do, and both were hiding a
   * bug of exactly the kind this project keeps finding (#153/#154/#139):
   *
   *  1. **One `assistant` message PER CONTENT BLOCK**, not one per turn — and
   *     each carries a single-element `content` array, so every one of them
   *     reports content index 0 while the deltas that built it were addressed
   *     0, 1, 2… A host that matches purely on index lines up the first block
   *     and appends a duplicate of every block after it.
   *  2. **The message arrives MID-STREAM**, before its own `content_block_stop`
   *     — not after `message_stop`, which is where the tidy version puts it.
   *
   * A thinking block is emitted first whenever `thinking` is set, because the
   * real CLI does and because a single-block turn cannot exercise (1) at all.
   * Its text is empty, as the real one's was — the CLI streams a signature, not
   * prose.
   *
   * @param transcribe false for a LOCAL slash command, which writes no
   *   `assistant` entry to the JSONL at all — see the `/` branch in `onUser`.
   */
  private emitAssistantText(text: string, transcribe = true, thinking = true): void {
    const id = this.newMessageId();
    this.ev({ type: 'message_start', message: { role: 'assistant', id, content: [] } });
    let index = 0;
    if (thinking) {
      this.ev({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } });
      this.ev({
        type: 'content_block_delta',
        index,
        delta: { type: 'signature_delta', signature: 'FAKE-SIGNATURE' },
      });
      // the per-block assistant message, mid-stream — same message, same id
      this.emit({
        type: 'assistant',
        message: {
          role: 'assistant',
          id,
          content: [{ type: 'thinking', thinking: '', signature: 'FAKE-SIGNATURE' }],
        },
        session_id: this.sessionId,
        parent_tool_use_id: null,
      });
      this.ev({ type: 'content_block_stop', index });
      index += 1;
    }
    this.ev({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
    for (const piece of text.match(/[\s\S]{1,8}/g) ?? []) {
      this.ev({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
    }
    const message = { role: 'assistant', id, content: [{ type: 'text', text }] };
    this.emit({
      type: 'assistant',
      message,
      session_id: this.sessionId,
      parent_tool_use_id: null,
    });
    this.ev({ type: 'content_block_stop', index });
    this.ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
    this.ev({ type: 'message_stop' });
    if (transcribe) this.transcribe('assistant', message);
  }

  private whenAnswered(file: string): void {
    if (!this.host.later || this.host.exists?.(file)) this.emitResult();
    else this.host.later(25, () => this.whenAnswered(file));
  }

  private emitResult(isError = false): void {
    const taken = this.taken.splice(0);
    this.emit({
      type: 'result',
      ...(taken.length > 0 ? { user_message_uuids: taken } : {}),
      subtype: isError ? 'error_during_execution' : 'success',
      is_error: isError,
      session_id: this.sessionId,
      usage: { input_tokens: 2, output_tokens: 6, cache_read_input_tokens: 0 },
      ...(this.fastModeState !== undefined && { fast_mode_state: this.fastModeState }),
    });
  }
}

/**
 * Pull the prompt text out of the SDK's user envelope.
 *
 * The shape S-10 wrote to the real CLI:
 * `{ type:'user', message:{ role:'user', content:[{type:'text',text}] } }`.
 * A bare string content is accepted too — the Anthropic message format permits
 * it and a hand-written test message is likely to use it.
 */
/**
 * Pull the image blocks out of the SDK's user envelope (P2-E10-09).
 *
 * The shape the VS Code extension writes and `claude-protocol.ts`
 * reproduces: `{type:"image",source:{type:"base64",media_type,data}}`. Anything
 * that is not exactly that is ignored rather than guessed at — the fake's job
 * is to be a strict reader of the contract, so a block we got wrong shows up as
 * an image that vanished rather than as one the fake was kind enough to accept.
 */
export function extractImages(message: unknown): Array<{ mediaType: string; data: string }> {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return [];
  const out: Array<{ mediaType: string; data: string }> = [];
  for (const block of content as Array<Record<string, unknown>>) {
    if (block?.type !== 'image') continue;
    const source = block.source as { type?: unknown; media_type?: unknown; data?: unknown } | undefined;
    if (source?.type !== 'base64') continue;
    if (typeof source.media_type !== 'string' || typeof source.data !== 'string') continue;
    out.push({ mediaType: source.media_type, data: source.data });
  }
  return out;
}

/** A document block the fake read off the wire (P2-E10-10). */
export interface FakeDocument {
  /** which arm of the reference's switch produced it */
  kind: 'text' | 'pdf';
  title: string;
  /** the contents for a text document, the base64 for a PDF */
  data: string;
}

/**
 * Pull the document blocks out of the user envelope (P2-E10-10).
 *
 * STRICT ABOUT THE SOURCE TYPE, which is the whole value of this function: a
 * text document must arrive as `source.type === 'text'` carrying the contents,
 * a PDF as `source.type === 'base64'`. A regression that base64'd a text file
 * would still be valid JSON and would still round-trip — it would just reach
 * the model as gibberish. Here it shows up as a document that vanished.
 */
export function extractDocuments(message: unknown): FakeDocument[] {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return [];
  const out: FakeDocument[] = [];
  for (const block of content as Array<Record<string, unknown>>) {
    if (block?.type !== 'document') continue;
    const title = block.title;
    const source = block.source as
      | { type?: unknown; media_type?: unknown; data?: unknown }
      | undefined;
    if (typeof title !== 'string' || typeof source?.data !== 'string') continue;
    if (source.type === 'text' && source.media_type === 'text/plain') {
      out.push({ kind: 'text', title, data: source.data });
    } else if (source.type === 'base64' && source.media_type === 'application/pdf') {
      out.push({ kind: 'pdf', title, data: source.data });
    }
  }
  return out;
}

/**
 * A prompt the CLI answers ITSELF rather than by asking the model — `/usage`,
 * `/cost`, `/context` and friends (#978).
 *
 * ONE PREDICATE, TWO CALL SITES, deliberately: `onUser` suppresses the
 * `--replay-user-messages` echo for these, and the `/` branch further down
 * builds the local-command reply. Those two must agree about what a local
 * command IS — if the echo test and the reply test ever drift apart the fake
 * starts emitting a shape the real CLI never produces (an echo with no reply,
 * or a reply with an echo), which is precisely the class of fake-only shape
 * this file exists to avoid.
 *
 * `/clear` never reaches either: it is intercepted at the top of `onUser` and
 * is not a turn at all (#752).
 *
 * Exported for `fake-stream-check.ts` and its unit tests.
 */
export function isLocalCommand(text: string): boolean {
  return text.startsWith('/');
}

export function extractText(message: unknown): string {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c): c is { type: string; text: string } => (c as { type?: string })?.type === 'text')
    .map((c) => c.text)
    .join('');
}
