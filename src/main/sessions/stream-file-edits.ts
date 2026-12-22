// Which files a session is writing RIGHT NOW (E43 step 6c, issue 2108, §5.37).
//
// The document viewer shows "X is editing this file" and stops taking keys while
// one of a session's own tools writes the file it has open. This keeps the list,
// from the calls the engine says it made and the answers it says it got.
//
// MADE IS NOT RUNNING. Two kinds of call must not lock anything:
//
//  - one waiting for a person's approval, which can take hours. Its request
//    names the call; an "allow" starts it, and a "no" leaves it waiting until
//    its (failed) answer arrives;
//  - one waiting its turn. The CLI starts an edit only when nothing before it in
//    the same conversation is still running (read from its 2.1.332 code: a tool
//    that is not safe to run beside others waits for all of them). So only the
//    FIRST unanswered call of a line can be the one that writes. Every subagent
//    is a line of its own.
//
// IT MUST ALWAYS LET GO. Each of these ends a call, whichever comes first: its
// answer, the end of the turn, its subagent's end, a cleared conversation, the
// session's exit. And if none of them ever comes, `HOLD_MAX_MS`: the lock is a
// courtesy, and the check on every save is what protects the text.
import type { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

/**
 * How long a write runs before anybody is told. An ordinary edit is over in a few
 * milliseconds: locking for it would flicker, and could cost a key.
 */
export const HOLD_AFTER_MS = 150;
/** ...and how long one call may lock a file, if nothing ever says it ended. */
export const HOLD_MAX_MS = 30_000;
/** unanswered calls remembered per session; past it the oldest line goes */
const CALLS_MAX = 500;

interface Call {
  readonly id: string;
  readonly writes?: string;
}

/** A write that is running, and whether it is locking its file at this moment. */
interface Run {
  readonly file: string;
  timer: NodeJS.Timeout;
  holding: boolean;
}

interface Session {
  /** '' is the conversation itself; any other key is the call that started a subagent */
  readonly lines: Map<string, Call[]>;
  /** a subagent's own id -> the call that started it */
  readonly workers: Map<string, string>;
  /** a permission request -> the call it is about */
  readonly asks: Map<string, string>;
  /** calls that a person has not allowed */
  readonly waiting: Set<string>;
  readonly runs: Map<string, Run>;
  /** what was said last, to say only what changed */
  said: string;
}

export interface FileEditTimings {
  afterMs?: number;
  maxMs?: number;
}

export class StreamFileEdits {
  private readonly sessions = new Map<string, Session>();
  private readonly afterMs: number;
  private readonly maxMs: number;

  /** `changed` gets every file the session is writing now, as its tools named them. */
  constructor(
    private readonly changed: (liveId: string, files: readonly string[]) => void,
    private readonly log: Logger,
    timings: FileEditTimings = {}
  ) {
    this.afterMs = timings.afterMs ?? HOLD_AFTER_MS;
    this.maxMs = timings.maxMs ?? HOLD_MAX_MS;
  }

  ingest(liveId: string, e: EngineEvent): void {
    switch (e.type) {
      case 'tool-run':
        if (e.op === 'called') this.called(this.of(liveId), e.worker ?? '', { id: e.callId, writes: e.writes });
        else this.known(liveId, (s) => this.returned(s, e.callId));
        break;
      case 'permission-request': {
        if (!e.toolCallId) return;
        const s = this.of(liveId);
        s.asks.set(e.requestId, e.toolCallId);
        s.waiting.add(e.toolCallId);
        break;
      }
      // Taken back: the call was stopped, and its answer follows, or somebody
      // answered it from another device, and it is running now
      case 'permission-withdrawn':
        this.known(liveId, (s) => this.allowed(s, e.requestId));
        break;
      case 'worker':
        if (e.op === 'start' && e.toolUseId) this.of(liveId).workers.set(e.id, e.toolUseId);
        else if (e.op === 'end') {
          this.known(liveId, (s) => {
            this.dropLine(s, s.workers.get(e.id));
            s.workers.delete(e.id);
          });
        }
        break;
      case 'turn-end':
        // a background subagent outlives the turn, and keeps its line
        this.known(liveId, (s) => {
          this.dropLine(s, '');
          if (s.lines.size > 0) return;
          s.waiting.clear();
          s.asks.clear();
        });
        break;
      case 'conversation-reset':
        this.forget(liveId);
        return;
      default:
        return;
    }
    this.refresh(liveId);
  }

  /** A permission request was answered. Only an "allow" starts the call. */
  answered(liveId: string, requestId: string, allow: boolean): void {
    if (!allow) return;
    this.known(liveId, (s) => this.allowed(s, requestId));
    this.refresh(liveId);
  }

  /** The session is gone, or its conversation is: it writes nothing any more. */
  forget(liveId: string): void {
    const s = this.sessions.get(liveId);
    if (!s) return;
    this.sessions.delete(liveId);
    for (const run of s.runs.values()) clearTimeout(run.timer);
    if (s.said !== '') this.changed(liveId, []);
  }

  private of(liveId: string): Session {
    let s = this.sessions.get(liveId);
    if (!s) {
      s = { lines: new Map(), workers: new Map(), asks: new Map(), waiting: new Set(), runs: new Map(), said: '' };
      this.sessions.set(liveId, s);
    }
    return s;
  }

  private known(liveId: string, act: (s: Session) => void): void {
    const s = this.sessions.get(liveId);
    if (s) act(s);
  }

  private called(s: Session, line: string, call: Call): void {
    const calls = s.lines.get(line) ?? [];
    if (calls.some((c) => c.id === call.id)) return;
    s.lines.set(line, [...calls, call]);
    let total = 0;
    for (const l of s.lines.values()) total += l.length;
    // answers that never came: letting go of too much only means no lock
    if (total > CALLS_MAX) this.dropLine(s, s.lines.keys().next().value);
  }

  private returned(s: Session, callId: string): void {
    s.waiting.delete(callId);
    for (const [line, calls] of s.lines) {
      if (!calls.some((c) => c.id === callId)) continue;
      const left = calls.filter((c) => c.id !== callId);
      if (left.length > 0) s.lines.set(line, left);
      else s.lines.delete(line);
    }
    // A subagent's work is over when the call that started it is answered. One
    // in the background is answered at once, before it has made a call of its own.
    this.dropLine(s, callId);
  }

  private allowed(s: Session, requestId: string): void {
    const call = s.asks.get(requestId);
    if (call === undefined) return;
    s.asks.delete(requestId);
    s.waiting.delete(call);
  }

  /** Every call of one line is over, and of the subagents those calls started. */
  private dropLine(s: Session, line: string | undefined): void {
    if (line === undefined) return;
    const calls = s.lines.get(line);
    if (!calls) return;
    s.lines.delete(line);
    for (const c of calls) {
      s.waiting.delete(c.id);
      this.dropLine(s, c.id);
    }
  }

  private refresh(liveId: string): void {
    const s = this.sessions.get(liveId);
    if (!s) return;
    const now = new Map<string, string>();
    for (const [first] of s.lines.values()) {
      if (first?.writes && !s.waiting.has(first.id)) now.set(first.id, first.writes);
    }
    for (const [id, run] of s.runs) {
      if (now.has(id)) continue;
      clearTimeout(run.timer);
      s.runs.delete(id);
    }
    for (const [id, file] of now) {
      if (!s.runs.has(id)) s.runs.set(id, { file, holding: false, timer: this.soon(liveId, id) });
    }
    this.say(liveId, s);
  }

  private soon(liveId: string, id: string): NodeJS.Timeout {
    return setTimeout(() => {
      const s = this.sessions.get(liveId);
      const run = s?.runs.get(id);
      if (!s || !run) return;
      run.holding = true;
      run.timer = setTimeout(() => {
        run.holding = false;
        this.log.warn('a file edit never said it ended: the file is unlocked', {
          sessionId: liveId,
          file: run.file.slice(0, 200),
          afterMs: this.maxMs,
        });
        this.say(liveId, s);
      }, this.maxMs);
      run.timer.unref?.();
      this.say(liveId, s);
    }, this.afterMs);
  }

  private say(liveId: string, s: Session): void {
    const files = [...new Set([...s.runs.values()].filter((r) => r.holding).map((r) => r.file))];
    const said = files.length === 0 ? '' : JSON.stringify(files);
    if (said === s.said) return;
    s.said = said;
    this.changed(liveId, files);
  }
}
