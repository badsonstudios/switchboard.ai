// The attention reveal over time (issue 2200): WHEN each event is decided, and
// the line in the log that says how.
//
// `lib/ladder`'s `revealTargets` holds the rules and sees one moment. This
// keeps what outlives a moment: which events were decided, which wait, and the
// timer that asks again. The app hands it every list of events and carries out
// the plans it gets back.
//
// ── WHY A FINISHED TURN WAITS ───────────────────────────────────────────────
//
// A turn's end and the news that something runs on are two messages. Which of
// them comes first is the engine's business, so a `done` that would bring a
// card back is held for a moment and looked at again: with a background list
// by then it is no finished work, and when its row is gone the session went on
// or somebody looked. Half a second is nothing to someone who is told of a
// finished session, and bringing back what was put away on purpose is not
// undone by being quick.
//
// ── THE LOG ─────────────────────────────────────────────────────────────────
//
// One line for each reveal, and one for each decision against one when the
// card is put away. The report that led here could not be traced, because
// nothing said that a card had been revealed, or why. Ids, kinds and settings
// only: never a session's name, or anything it said.
import { attentionResponse, type FocusPolicy } from './focus-policy';
import { revealTargets, type RevealDecision, type RevealEvent, type RevealPlan } from './ladder';

/** How long a finished turn waits for news that it is not finished. */
export const REVEAL_SETTLE_MS = 500;

type RevealRules = Parameters<typeof revealTargets>[2];

export interface RevealPorts {
  cardIdFor: RevealRules['cardIdFor'];
  onScreen: RevealRules['onScreen'];
  inBackground: NonNullable<RevealRules['inBackground']>;
  startedByAnother: NonNullable<RevealRules['startedByAnother']>;
  pmOf: NonNullable<RevealRules['pmOf']>;
  typing: NonNullable<RevealRules['typing']>;
  /** the setting that governs `cardId`, brought forward for itself or for `askerId` */
  policyFor: (cardId: string, askerId?: string) => FocusPolicy;
  /** started by another session, and never opened by the user (issue 1892) */
  unopened: (cardId: string) => boolean;
  /** is it put away: collapsed, stacked or hidden? */
  minimized: (cardId: string) => boolean;
  /** place and focus what the plan says; called only when there is something */
  carryOut: (plan: RevealPlan) => void;
  log: (line: string) => void;
}

export class RevealWatch {
  private seen: ReadonlySet<number> = new Set();
  private seeded = false;
  private events: readonly RevealEvent[] = [];
  /** events that wait, by id, with when they were first here */
  private readonly waits = new Map<number, { event: RevealEvent; since: number }>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly ports: RevealPorts) {}

  /**
   * The feed's list, on every change. The FIRST one is only noted: at boot it
   * holds what was already waiting, and §5.25 says the workspace comes back as
   * the user left it.
   */
  update(events: readonly RevealEvent[]): void {
    this.events = events;
    this.pass();
  }

  /** The window goes: nothing is decided after it. */
  dispose(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private pass(): void {
    const { ports } = this;
    const now = Date.now();
    this.dropGone();
    const plan = revealTargets(this.events, this.seen, {
      cardIdFor: ports.cardIdFor,
      onScreen: ports.onScreen,
      act: this.seeded,
      respond: (cardId, visible, askerId) =>
        attentionResponse(ports.policyFor(cardId, askerId), { visible, unopened: ports.unopened(cardId) }),
      inBackground: ports.inBackground,
      startedByAnother: ports.startedByAnother,
      pmOf: ports.pmOf,
      typing: ports.typing,
      now,
      settled: (id) => now - (this.waits.get(id)?.since ?? now) >= REVEAL_SETTLE_MS,
    });
    this.seen = plan.seen;
    this.seeded = true;
    const still = new Set(plan.waiting.map((e) => e.id));
    for (const id of [...this.waits.keys()]) if (!still.has(id)) this.waits.delete(id);
    for (const event of plan.waiting) if (!this.waits.has(event.id)) this.waits.set(event.id, { event, since: now });
    this.arm(now);
    for (const d of plan.decisions) this.say(d);
    if (plan.cardIds.length > 0 || plan.focusIds.length > 0) ports.carryOut(plan);
  }

  /** An event that left the list while it waited: the session went on, or somebody looked. */
  private dropGone(): void {
    const here = new Set(this.events.map((e) => e.id));
    for (const [id, { event }] of [...this.waits]) {
      if (here.has(id)) continue;
      this.waits.delete(id);
      const cardId = this.ports.cardIdFor(event.sessionId);
      if (cardId && this.ports.minimized(cardId)) {
        this.line(event, cardId, this.ports.policyFor(cardId), this.ports.inBackground(cardId), 'left minimized, the session went on');
      }
    }
  }

  private arm(now: number): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.waits.size === 0) return;
    const first = Math.min(...[...this.waits.values()].map((w) => w.since));
    this.timer = setTimeout(() => this.pass(), Math.max(1, first + REVEAL_SETTLE_MS - now));
  }

  private say(d: RevealDecision): void {
    const { cardId, target } = d;
    const policy = this.ports.policyFor(target, target === cardId ? undefined : cardId);
    const answered = d.answer ? `${policy}/${d.answer}` : policy;
    const other = target === cardId ? '' : `the PM session session-${target} shows it and `;
    const away = this.ports.minimized(cardId);
    const left = away ? 'left minimized' : 'left where it is';
    let end: string;
    switch (d.outcome) {
      case 'placed':
        end = other ? `${left}, ${other}was brought back` : 'brought back';
        break;
      case 'focused':
        end = other ? `${left}, ${other}was gone to` : 'gone to, it was on screen';
        break;
      case 'in-view':
        if (!away) return; // it can be seen, and nothing moved
        end = `${left}, ${other}is on screen`;
        break;
      case 'left':
        if (!away) return;
        end = `${left}, ${other}${this.reason(d)}`;
        break;
    }
    this.line(d.event, cardId, answered, d.background, end);
  }

  private reason(d: RevealDecision): string {
    switch (d.why) {
      case 'background':
        return 'something still runs in the background';
      case 'started':
        return 'another session started it and hears of it';
      default:
        return this.ports.unopened(d.target) ? 'it was never opened' : 'the setting leaves it';
    }
  }

  private line(e: RevealEvent, cardId: string, policy: string, background: boolean, end: string): void {
    this.ports.log(
      `[reveal] session-${cardId} (${e.sessionId}) ${e.kind} policy=${policy} background=${background ? 'yes' : 'no'}: ${end}`
    );
  }
}
