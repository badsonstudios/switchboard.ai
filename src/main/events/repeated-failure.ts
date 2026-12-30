// "Tell me when a busy session is going in circles" (#1668, DESIGN §5.12).
//
// A session can stay `working` for hours while it reruns the same failing
// command: it runs the tests, gets the same error, makes a small edit, and runs
// them again. The busy ring keeps spinning, so nothing says it is stuck. This
// module notices that pattern from what the CLI already streams (tool calls
// and their results) and asks for ONE quiet notice on its card. Dan, 2026-12-14: "One
// quiet Events item when a session hits the same failure many times; Peek and
// Stop only, it never stops anything by itself."
//
// ── THE RULE ("the same failure") ────────────────────────────────────────────
//
//   * A COMMAND is the tool's name plus its one-line summary (for Bash and
//     PowerShell, the command line itself), whitespace collapsed.
//   * A FAILURE is a result the CLI marked as an error. Its SIGNATURE is its
//     command plus the first error line of the output, normalised so noise does
//     not make two copies of one failure look different: lower case; dates,
//     times, uuids, long hex ids, paths and every other number replaced by a
//     placeholder; whitespace collapsed (`failureText`).
//   * Per command, identical failures IN A ROW are counted, inside a sliding
//     window. A success of that command, or a different failure of it, starts
//     the count again. Other tool calls in between do NOT: the edits a stuck
//     session makes between two runs are exactly the pattern to catch.
//   * At the threshold, one row is filed. More identical failures update it in
//     place (its count and where Peek goes) and never file a second one. The
//     row leaves when that command succeeds or fails differently, when the
//     turn ends (Stop included), or when the session goes. A row the user
//     dismissed stays dismissed for the rest of its episode.
//
// ── WHAT IT KEEPS ───────────────────────────────────────────────────────────
//
// Bounded per session, and never any tool output except the one line a row
// quotes: a hash per command and per signature, a capped list of timestamps,
// at most `MAX_COMMANDS` commands, and a ring of the block seqs already counted.
//
// ── FAIL-OPEN (P6) ──────────────────────────────────────────────────────────
//
// Every entry point catches. A detector that throws loses its own state for
// that session and says so in the log; it never touches the session.
import type { FeedBlock } from '../feed/blocks';
import { errorText } from '../../shared/error-text';
import { OUTPUT_CUT_LINE } from '../../shared/clip-text';
import {
  REPEATED_FAILURE_QUOTE_CAP,
  REPEATED_FAILURE_WINDOW_MINUTES,
  type LoopingDto,
  type RepeatedFailureSettings,
} from '../../shared/repeated-failure';

/** How many commands one session tracks at once; the least recently used goes. */
export const MAX_COMMANDS = 16;
/** How many failure times one command keeps (the window prunes first). */
const MAX_TIMES = 200;
/** How many counted block seqs one session remembers, against re-emits. */
const MAX_COUNTED = 64;
/** How far into an output the error line is looked for. */
const MAX_LINES_SCANNED = 200;

const WINDOW_MS = REPEATED_FAILURE_WINDOW_MINUTES * 60_000;

/** Words that mark a line as the error, rather than as a banner above it. */
const ERRORISH =
  /\b(error|errors|err|failed|failure|failing|fail|exception|traceback|fatal|panic|cannot|can't|could not|unable|not found|no such|denied|refused|timed out|timeout|assert|assertion|expected|enoent|eacces|eperm)\b/i;

/**
 * The line the CLI puts FIRST on every failed shell result: `Exit code 3`,
 * then the command's own output (`spike/findings/1200-is-error-on-a-tool-result.md`).
 * It says nothing about WHICH failure, so it is quoted only when the output
 * has nothing else. Found in review.
 */
const EXIT_LINE = /^exit code -?\d+$/i;

const ESC = String.fromCharCode(27);
const ANSI = new RegExp(ESC + '\\[[0-9;?]*[ -/]*[@-~]', 'g');

/**
 * Drop what must never reach the screen from untrusted text: control
 * characters (C0, DEL, C1) and the bidirectional overrides that can make a
 * line read differently from what it says. Tabs become spaces. Built from code
 * points rather than escapes in a pattern, on purpose.
 */
function printable(text: string): string {
  let out = '';
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c === 9) {
      out += ' ';
      continue;
    }
    if (c < 32 || c === 127 || (c >= 128 && c <= 159)) continue;
    if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x200e || c === 0x200f) continue;
    out += ch;
  }
  return out;
}

/** Cut to `cap` code points, with an ellipsis when anything was cut. */
function bounded(text: string, cap: number): string {
  const points = [...text];
  if (points.length <= cap) return text;
  return points.slice(0, cap - 1).join('').trimEnd() + '…';
}

/**
 * The one line of a failed result worth quoting: the first line that reads
 * like an error, or failing that the first line with anything on it. Plain
 * text, trimmed, bounded to `REPEATED_FAILURE_QUOTE_CAP`. Empty for an empty
 * output.
 */
export function errorLine(out: string): string {
  let first = '';
  let exit = '';
  let scanned = 0;
  for (const raw of out.split('\n')) {
    if (++scanned > MAX_LINES_SCANNED) break;
    // cut before cleaning: one line of minified output can be megabytes
    const line = printable(raw.slice(0, REPEATED_FAILURE_QUOTE_CAP * 4).replace(ANSI, '')).trim();
    if (!line || line === OUTPUT_CUT_LINE) continue;
    if (EXIT_LINE.test(line)) {
      exit ||= line;
      continue;
    }
    if (!first) first = line;
    if (ERRORISH.test(line)) return bounded(line, REPEATED_FAILURE_QUOTE_CAP);
  }
  return bounded(first || exit, REPEATED_FAILURE_QUOTE_CAP);
}

/**
 * An error line with its noise taken out, for comparing two failures: the same
 * failure printed at another time, after another duration, from another temp
 * folder or another process id reads the same here.
 */
export function failureText(line: string): string {
  return (
    line
      .toLowerCase()
      // ISO-ish dates with an optional time: 2026-12-14T09:30:01.123Z
      .replace(/\d{4}-\d{2}-\d{2}(?:[t ]\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?/g, '<time>')
      // clock times: 09:30, 9:30:01.5
      .replace(/\b\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?\b/g, '<time>')
      // uuids
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
      // paths and urls: the folders go (a temp folder differs every run), the
      // file name stays ("src/a.test.ts" failing is not "src/b.test.ts")
      .replace(/[^\s'"`()[\]{}<>,;]*[\\/][^\s'"`()[\]{}<>,;]*/g, (m) => '<dir>/' + baseName(m))
      // long hex ids and hex numbers: a commit, a hash, an address
      .replace(/\b0x[0-9a-f]+\b/g, '<n>')
      .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/g, '<id>')
      // every other number: counts, durations, pids, ports, line numbers
      .replace(/\d+(?:[.,]\d+)?/g, '<n>')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** The last part of a path or url, without its folders. */
function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter((x) => x.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

/** FNV-1a, 32 bits, as hex: what is kept instead of the text it was made from. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0') + ':' + text.length.toString(36);
}

/** The command a tool block ran, as a key. Exported for the tests. */
export function commandKey(block: Pick<FeedBlock, 'agentId' | 'tool'>): string | null {
  const tool = block.tool;
  if (!tool || !tool.name) return null;
  const summary = (tool.summary ?? '').replace(/\s+/g, ' ').trim();
  return hash(JSON.stringify([tool.name, block.agentId ?? '', summary]));
}

interface Track {
  /** the signature of the failure being counted */
  sig: string;
  /** when each identical failure in a row arrived, oldest first */
  times: number[];
  /** a row was filed for this run of failures (it may since have been dismissed) */
  announced: boolean;
}

interface SessionState {
  /** per command key; insertion order is recency (`touch`) */
  tracks: Map<string, Track>;
  /** block seqs already counted: a result is re-emitted with its block */
  counted: number[];
  /** the command whose row is on the list, if any */
  showing: string | null;
}

export interface RepeatedFailureDeps {
  /** read on every result, so a change in Settings applies at once */
  settings: () => RepeatedFailureSettings;
  /** a new episode: file the session's row (replacing any it has) */
  file: (sessionId: string, dto: LoopingDto) => void;
  /** the same episode went on: update the row in place, if it is still there */
  update: (sessionId: string, dto: LoopingDto) => void;
  /** the episode ended: take the row away */
  clear: (sessionId: string) => void;
  /**
   * Is the session on a turn right now? A result that arrives when it is not
   * (a transcript replayed after a restart, a line that lags the status) is
   * history, and a row filed from it would sit on a calm session with a Stop
   * that has nothing to stop. Found in review. Absent: always.
   */
  inTurn?: (sessionId: string) => boolean;
  now?: () => number;
  log?: { warn: (msg: string, fields?: Record<string, unknown>) => void };
}

export class RepeatedFailureDetector {
  private readonly sessions = new Map<string, SessionState>();
  private warned = false;

  constructor(private readonly deps: RepeatedFailureDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /**
   * A Feed block was emitted for a session. Only a tool block carrying its
   * result is read; everything else, and a block already counted, is ignored.
   */
  noteBlock(sessionId: string, block: FeedBlock): void {
    try {
      this.note(sessionId, block);
    } catch (err) {
      // fail-open: forget what was counted for this session, never touch it
      this.sessions.delete(sessionId);
      if (!this.warned) {
        this.warned = true;
        this.deps.log?.warn('repeated-failure detector failed; it starts again from nothing', {
          sessionId,
          error: errorText(err),
        });
      }
    }
  }

  private note(sessionId: string, block: FeedBlock): void {
    if (block.kind !== 'tool' || !block.tool || block.tool.out === undefined) return;
    const settings = this.deps.settings();
    if (!settings.on) return;
    if (this.deps.inTurn && !this.deps.inTurn(sessionId)) return;
    const now = this.now();
    // a result replayed from an old transcript is history, not a loop
    const at = block.ts ? Date.parse(block.ts) : NaN;
    if (Number.isFinite(at) && now - at > WINDOW_MS) return;
    const command = commandKey(block);
    if (!command) return;

    const s = this.stateFor(sessionId);
    if (s.counted.includes(block.seq)) return;
    s.counted.push(block.seq);
    if (s.counted.length > MAX_COUNTED) s.counted.shift();

    if (block.tool.failed !== true) {
      // the command worked: whatever it was stuck on is over
      s.tracks.delete(command);
      this.endShowing(sessionId, s, command);
      return;
    }

    const line = errorLine(block.tool.out);
    const sig = hash(failureText(line));
    let track = s.tracks.get(command);
    if (!track || track.sig !== sig) {
      // a different failure is progress of a kind: a new count, a new episode
      track = { sig, times: [], announced: false };
      this.endShowing(sessionId, s, command);
    }
    this.touch(s, command, track);
    track.times = track.times.filter((t) => now - t <= WINDOW_MS);
    track.times.push(now);
    if (track.times.length > MAX_TIMES) track.times.splice(0, track.times.length - MAX_TIMES);
    if (track.times.length < settings.times) return;

    const dto: LoopingDto = {
      count: track.times.length,
      windowMinutes: REPEATED_FAILURE_WINDOW_MINUTES,
      tool: block.tool.name,
      line,
      seq: block.seq,
    };
    if (!track.announced) {
      track.announced = true;
      s.showing = command;
      this.deps.file(sessionId, dto);
    } else if (s.showing === command) {
      this.deps.update(sessionId, dto);
    }
  }

  /** The session's turn ended (finished, stopped, crashed): every episode with it. */
  turnEnded(sessionId: string): void {
    try {
      const s = this.sessions.get(sessionId);
      this.sessions.delete(sessionId);
      if (s?.showing) this.deps.clear(sessionId);
    } catch {
      /* fail-open */
    }
  }

  /** The session is gone. Its row goes with the feed's own `forget`. */
  forget(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  /** The setting was turned off: every row goes, and nothing is counted. */
  reset(): void {
    const showing = [...this.sessions].filter(([, s]) => s.showing).map(([id]) => id);
    this.sessions.clear();
    for (const id of showing) {
      try {
        this.deps.clear(id);
      } catch {
        /* fail-open */
      }
    }
  }

  /** For the tests: how much one session is holding. */
  sizeOf(sessionId: string): { commands: number; counted: number; times: number } {
    const s = this.sessions.get(sessionId);
    if (!s) return { commands: 0, counted: 0, times: 0 };
    let times = 0;
    for (const t of s.tracks.values()) times += t.times.length;
    return { commands: s.tracks.size, counted: s.counted.length, times };
  }

  private endShowing(sessionId: string, s: SessionState, command: string): void {
    if (s.showing !== command) return;
    s.showing = null;
    this.deps.clear(sessionId);
  }

  private stateFor(sessionId: string): SessionState {
    let s = this.sessions.get(sessionId);
    if (!s) {
      s = { tracks: new Map(), counted: [], showing: null };
      this.sessions.set(sessionId, s);
    }
    return s;
  }

  /** Most recently used last; past `MAX_COMMANDS` the oldest is let go. */
  private touch(s: SessionState, command: string, track: Track): void {
    s.tracks.delete(command);
    s.tracks.set(command, track);
    while (s.tracks.size > MAX_COMMANDS) {
      const oldest = s.tracks.keys().next().value;
      if (oldest === undefined) break;
      s.tracks.delete(oldest);
    }
  }
}
