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
// undone by being quick. A card that the user puts away in that time stays
// away: that is the later word.
//
// ── THE LOG ─────────────────────────────────────────────────────────────────
//
// One line for each reveal, and one for each decision against one when the
// card is put away. The report that led here could not be traced, because
// nothing said that a card had been revealed, or why. It says what HAPPENED:
// the workspace is looked at again after the plan was carried out, since a card
// put back behind another tab is not one that anybody can see. Ids, kinds and
// settings only: never a session's name, or anything it said.
import { attentionResponse, raisesHostWindow, type FocusPolicy } from './focus-policy';
import { revealTargets, type RevealDecision, type RevealEvent, type RevealPlan } from './ladder';

/** How long a finished turn waits for news that it is not finished. */
export const REVEAL_SETTLE_MS = 500;

/**
 * Whose window a plan may raise (#756), and which session called for it: the
 * card itself, or a worker of it. The last one of the batch. EVERY caller is
 * asked: two workers of one PM session can ask in the same push, and one whose
 * setting raises nothing must not hide one whose setting does (issue 2200).
 *
 * `'focus'` is not a guess: every card in `focusIds` is there because its
 * response WAS `focus` (`revealTargets` lists only those).
 */
export function raiseOf(
  plan: Pick<RevealPlan, 'focusIds' | 'callers'>,
  policyFor: RevealPorts['policyFor']
): { cardId: string; caller: string } | undefined {
  return plan.focusIds
    .flatMap((cardId) => (plan.callers.get(cardId) ?? []).map((caller) => ({ cardId, caller })))
    .filter(({ cardId, caller }) => raisesHostWindow(policyFor(cardId, caller === cardId ? undefined : caller), 'focus'))
    .at(-1);
}

type RevealRules = Parameters<typeof revealTargets>[2];

export interface RevealPorts {
  cardIdFor: RevealRules['cardIdFor'];
  onScreen: RevealRules['onScreen'];
  inBackground: NonNullable<RevealRules['inBackground']>;
  startedByAnother: NonNullable<RevealRules['startedByAnother']>;
  pmOf: NonNullable<RevealRules['pmOf']>;
  typing: NonNullable<RevealRules['typing']>;
  wouldSee: NonNullable<RevealRules['wouldSee']>;
  /** the setting that governs `cardId`, brought forward for itself or for `askerId` */
  policyFor: (cardId: string, askerId?: string) => FocusPolicy;
  /** started by another session, and never opened by the user (issue 1892) */
  unopened: (cardId: string) => boolean;
  /** is its project one that is not on screen (issue 2252)? */
  elsewhere: (cardId: string) => boolean;
  /** is it put away: collapsed, stacked or hidden? */
  minimized: (cardId: string) => boolean;
  /** place and focus what the plan says; called only when there is something.
   *  A promise is awaited before the log says what came of it. */
  carryOut: (plan: RevealPlan) => Promise<void> | void;
  log: (line: string) => void;
}

export class RevealWatch {
  private seen: ReadonlySet<number> = new Set();
  private seeded = false;
  private events: readonly RevealEvent[] = [];
  /** events that wait, by id, with when they were first here and whether the card was put away by then */
  private readonly waits = new Map<number, { event: RevealEvent; since: number; away: boolean }>();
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
        attentionResponse(ports.policyFor(cardId, askerId), {
          visible,
          unopened: ports.unopened(cardId),
          elsewhere: ports.elsewhere(cardId),
        }),
      inBackground: ports.inBackground,
      startedByAnother: ports.startedByAnother,
      pmOf: ports.pmOf,
      typing: ports.typing,
      wouldSee: ports.wouldSee,
      putAway: (id, cardId) => this.waits.get(id)?.away === false && ports.minimized(cardId),
      now,
      settled: (id) => now - (this.waits.get(id)?.since ?? now) >= REVEAL_SETTLE_MS,
    });
    this.seen = plan.seen;
    this.seeded = true;
    const still = new Set(plan.waiting.map((e) => e.id));
    for (const id of [...this.waits.keys()]) if (!still.has(id)) this.waits.delete(id);
    for (const event of plan.waiting) {
      if (this.waits.has(event.id)) continue;
      this.waits.set(event.id, { event, since: now, away: ports.minimized(ports.cardIdFor(event.sessionId)) });
    }
    this.arm(now);
    const lines = plan.decisions.map((d) => this.lineFor(d));
    const say = (): void => {
      for (const line of lines) line();
    };
    const moved = plan.cardIds.length > 0 || plan.focusIds.length > 0 ? ports.carryOut(plan) : undefined;
    if (moved) void moved.then(say, say);
    else say();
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

  /** Asked BEFORE the plan is carried out; the line it returns is said after. */
  private lineFor(d: RevealDecision): () => void {
    const { ports } = this;
    const { cardId, target } = d;
    const policy = ports.policyFor(target, target === cardId ? undefined : cardId);
    const answered = d.answer ? `${policy}/${d.answer}` : policy;
    const away = ports.minimized(cardId);
    const targetWasAway = ports.minimized(target);
    const say = (end: string) => (): void => this.line(d.event, cardId, answered, d.background, end);
    const nothing = (): void => undefined;
    if (d.outcome === 'left') return away ? say(`left minimized, ${this.reason(d)}`) : nothing;
    if (target === cardId) {
      if (d.outcome === 'in-view') return nothing; // it can be seen, and nothing moved
      if (d.outcome === 'focused') return say('gone to, it was on screen');
      return () => {
        if (ports.onScreen(cardId)) say(targetWasAway ? 'brought back' : 'brought to the front')();
        else if (ports.minimized(cardId)) say('left minimized, it could not be brought back')();
        else if (targetWasAway) say('brought back, behind another tab or window')();
        // else it was in the workspace behind another tab, and still is: nothing moved
      };
    }
    const pm = `${away ? 'left minimized' : 'left where it is'}, the PM session session-${target}`;
    if (d.outcome === 'in-view') return say(`${pm} shows it and is on screen`);
    if (d.outcome === 'focused') return say(`${pm} shows it and was gone to`);
    return () =>
      say(
        ports.onScreen(target)
          ? `${pm} shows it and was ${targetWasAway ? 'brought back' : 'brought to the front'}`
          : `${pm} was to show it and cannot be seen`
      )();
  }

  private reason(d: RevealDecision): string {
    switch (d.why) {
      case 'background':
        return 'something still runs in the background';
      case 'started':
        return 'another session started it and hears of it';
      case 'put-away':
        return 'it was put away after its turn ended';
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
