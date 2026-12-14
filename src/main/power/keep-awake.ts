// Keep the computer awake while a session is working (#1670), and one battery
// warning per discharge.
//
// DAN'S DECISION (2026-12-14): "Keep the computer awake while a session is
// working, on by default on mains power and off on battery; one battery
// warning per discharge at 15%; a quiet indicator naming the sessions; one
// setting turns it all off." So there are no other knobs here: no "ask" on
// battery, no threshold setting.
//
// WHAT "WORKING" MEANS is main's own record of each session, not a new idea:
// a live session (no exit code yet) whose engine status is `working`, or that
// has something in its background list (`StreamBackground`, the same list
// behind the window's "background" state). `starting` is not counted: no turn
// is running yet. Idle, done and waiting-on-you are not working.
//
// ONE BLOCKER. Electron's `powerSaveBlocker.start('prevent-app-suspension')`
// is taken when the count of working sessions goes above zero (on mains, with
// the setting on) and stopped when it falls to zero, when the machine goes
// onto battery, when the setting is turned off, and on quit.
//
// THE BATTERY LEVEL comes from the window, not from here: Electron 43's
// `powerMonitor` says whether the machine is on battery (`isOnBatteryPower`,
// `on-ac`, `on-battery`) but has no charge level. Chromium's
// `navigator.getBattery()` in the renderer does; it reports, this decides.
// Where no level ever arrives there is simply no warning.
//
// FAIL-OPEN (P6). This is only a hint to the OS. A blocker that will not start
// or stop, a power source that throws, a warning that cannot be shown: each is
// logged ONCE and nothing about any session changes.
import { errorText } from '../../shared/error-text';
import type { KeepAwakeState } from '../../shared/keep-awake';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';

/** The warning fires below this charge (a fraction, as `getBattery()` reports it). */
export const BATTERY_WARN_BELOW = 0.15;

/** One session keeping the machine awake: its live id and the name it shows. */
export interface WorkingSession {
  id: string;
  title: string;
}

export type { KeepAwakeState };

/** The slice of a session record this needs (`SessionManager.list()`). */
export interface SessionLike {
  id: string;
  identity: { title: string };
  status: SessionStatus;
  exitCode: number | null;
}

/** The sessions that are working right now, by the rule at the top of this file. */
export function workingSessions(
  records: ReadonlyArray<SessionLike>,
  inBackground: (sessionId: string) => boolean
): WorkingSession[] {
  const out: WorkingSession[] = [];
  for (const r of records) {
    if (r.exitCode !== null) continue;
    if (r.status === 'working' || inBackground(r.id)) out.push({ id: r.id, title: r.identity.title });
  }
  return out;
}

/** Hold the blocker? Only with the setting on, on mains, and something working. */
export function shouldHold(s: { enabled: boolean; onBattery: boolean; working: number }): boolean {
  return s.enabled && !s.onBattery && s.working > 0;
}

/**
 * The warn-once-per-discharge rule. `armed` is whether this discharge may
 * still warn. Mains re-arms it; one warning disarms it until mains again.
 */
export function batteryStep(
  armed: boolean,
  s: { enabled: boolean; onBattery: boolean; working: number; level: number | null }
): { armed: boolean; warn: boolean } {
  if (!s.onBattery) return { armed: true, warn: false };
  if (armed && s.enabled && s.working > 0 && s.level !== null && s.level < BATTERY_WARN_BELOW)
    return { armed: false, warn: true };
  return { armed, warn: false };
}

/**
 * A battery reading from the window, cleaned: a level from 0 to 1, or null
 * for "no level on this machine". Renderer input is untrusted (§5.29), so
 * anything else is refused.
 */
export function parseBatteryReading(raw: unknown): { ok: true; level: number | null } | { ok: false } {
  if (raw === null) return { ok: true, level: null };
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1) return { ok: true, level: raw };
  return { ok: false };
}

/** Electron's `powerSaveBlocker`, reduced to the two calls this makes. */
export interface PowerBlocker {
  start(): number;
  stop(id: number): void;
}

/** Electron's `powerMonitor`, reduced to the one question this asks. */
export interface PowerSource {
  onBattery(): boolean;
}

export interface KeepAwakeDeps {
  blocker: PowerBlocker;
  power: PowerSource;
  /** the one setting: false turns keep-awake, the indicator and the warning off */
  enabled(): boolean;
  working(): WorkingSession[];
  /** show the battery warning; `percent` is a whole number */
  warn(percent: number, sessions: number): void;
  /** the indicator's state changed */
  publish(state: KeepAwakeState): void;
  log?: Logger;
}

export class KeepAwake {
  private held: number | null = null;
  private armed = true;
  private level: number | null = null;
  private current: KeepAwakeState = { active: false, sessions: [] };
  private readonly logged = new Set<string>();
  private disposed = false;

  constructor(private readonly deps: KeepAwakeDeps) {}

  /** What the indicator shows now (for a window that loads late). */
  state(): KeepAwakeState {
    return { active: this.current.active, sessions: [...this.current.sessions] };
  }

  /** A new battery level from the window (null: none on this machine). */
  battery(level: number | null): void {
    if (level === null && !this.logged.has('no-level')) {
      this.logged.add('no-level');
      this.deps.log?.info('no battery level on this machine: there will be no battery warning');
    }
    this.level = level;
    this.refresh();
  }

  /** Something that decides it moved: a status, a background list, the power source, the setting. */
  refresh(): void {
    if (this.disposed) return;
    const enabled = this.ask('enabled', () => this.deps.enabled(), false);
    const onBattery = this.ask('power', () => this.deps.power.onBattery(), false);
    const working = enabled ? this.ask('working', () => this.deps.working(), []) : [];

    if (shouldHold({ enabled, onBattery, working: working.length })) this.take();
    else this.release();

    const step = batteryStep(this.armed, { enabled, onBattery, working: working.length, level: this.level });
    this.armed = step.armed;
    if (step.warn && this.level !== null) {
      const percent = Math.round(this.level * 100);
      this.deps.log?.info('battery low while sessions work: warning once for this discharge', {
        percent,
        sessions: working.length,
      });
      try {
        this.deps.warn(percent, working.length);
      } catch (err) {
        this.once('warn', 'the battery warning could not be shown', err);
      }
    }

    const next: KeepAwakeState =
      this.held !== null ? { active: true, sessions: working.map((w) => w.title) } : { active: false, sessions: [] };
    if (!sameState(next, this.current)) {
      this.current = next;
      try {
        this.deps.publish(this.state());
      } catch (err) {
        this.once('publish', 'the keep-awake indicator could not be told', err);
      }
    }
  }

  /** On quit: the blocker is always released. */
  dispose(): void {
    this.release();
    this.disposed = true;
  }

  private take(): void {
    if (this.held !== null) return;
    try {
      this.held = this.deps.blocker.start();
      this.deps.log?.info('keep-awake on: asked the OS not to sleep while sessions work');
    } catch (err) {
      this.held = null;
      this.once('start', 'could not ask the OS to stay awake; sessions are unaffected', err);
    }
  }

  private release(): void {
    if (this.held === null) return;
    const id = this.held;
    this.held = null;
    try {
      this.deps.blocker.stop(id);
      this.deps.log?.info('keep-awake off: normal power settings apply again');
    } catch (err) {
      this.once('stop', 'could not release the keep-awake request', err);
    }
  }

  private ask<T>(what: string, read: () => T, fallback: T): T {
    try {
      return read();
    } catch (err) {
      this.once(what, `keep-awake could not read ${what}`, err);
      return fallback;
    }
  }

  private once(key: string, msg: string, err: unknown): void {
    if (this.logged.has(key)) return;
    this.logged.add(key);
    this.deps.log?.warn(msg, { error: errorText(err) });
  }
}

function sameState(a: KeepAwakeState, b: KeepAwakeState): boolean {
  return a.active === b.active && a.sessions.length === b.sessions.length && a.sessions.every((s, i) => s === b.sessions[i]);
}
