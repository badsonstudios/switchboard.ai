// Issue 2002: a card with no session running under it — every card whose
// session ended before an app restart — can still be named as a message's
// target, and the message waits on it through issue 1634's hold.
//
// The resolver is the REAL `SessionQueries`, and the delivery is the real
// `SiblingDelivery` over it, because the defect was the two of them never
// seeing the card. Like `delivery.test.ts`, "never sent" is asserted by
// counting calls to `submit`, not by reading what arrived.
import { describe, it, expect, vi } from 'vitest';
import { SessionQueries, cardRowsWithoutSession, type CardRow, type SessionSummary } from './queries';
import { SiblingDelivery, type DeliveryDeps } from './delivery';
import { renderSessions } from '../bus/bus-tools';
import type { SiblingMessage } from '../../shared/sibling-message';
import type { Logger } from '../log/logger';

function fakeLog(): Logger {
  const l: Logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: (): Logger => l };
  return l;
}

const live = (id: string, name: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  name,
  folder: `/p/${name.toLowerCase()}`,
  providerId: 'claude-code',
  status: 'idle',
  exited: false,
  ...over,
});

const card = (cardId: string, title: string, liveId: string | null = null): CardRow => ({
  cardId,
  liveId,
  identity: { title, folder: `/p/${title.toLowerCase()}`, providerId: 'claude-code', accentColor: 'var(--accent-teal)' },
});

const ALPHA = live('live-a', 'Alpha');
const BETA_ROW = {
  id: 'card-b',
  name: 'Beta',
  folder: '/p/beta',
  providerId: 'claude-code',
  status: 'done',
  exited: true,
  suspended: true,
  accentColor: 'var(--accent-teal)',
} satisfies SessionSummary;

/** Alpha running on card-a; Beta's card has no session (ended before a restart). */
function queries(
  sessions: SessionSummary[] = [ALPHA],
  cards: CardRow[] = [card('card-a', 'Alpha', 'live-a'), card('card-b', 'Beta')]
): SessionQueries {
  return new SessionQueries({ list: () => sessions, transcriptFor: () => null, git: { diff: vi.fn() }, cards: () => cards });
}

describe('cardRowsWithoutSession', () => {
  it('is every card with no session running, addressed by its card id and marked exited', () => {
    expect(cardRowsWithoutSession([card('card-a', 'Alpha', 'live-a'), card('card-b', 'Beta')], [ALPHA])).toEqual([
      BETA_ROW,
    ]);
  });

  it('counts a card bound to a live id the list does not hold as not running', () => {
    expect(cardRowsWithoutSession([card('card-b', 'Beta', 'live-gone')], [ALPHA])).toEqual([BETA_ROW]);
  });

  it('leaves out a card whose session is listed, even one that has exited (it is listed by live id)', () => {
    const exited = live('live-b', 'Beta', { exited: true, status: 'done' });
    expect(cardRowsWithoutSession([card('card-b', 'Beta', 'live-b')], [exited])).toEqual([]);
  });
});

describe('SessionQueries.listTargets', () => {
  it('lists the live sessions, then the cards with no session running', () => {
    const r = queries().listTargets();
    expect(r).toEqual({ ok: true, value: [ALPHA, BETA_ROW] });
  });

  it('is the live list when no card list is wired, or when it throws (fail-open)', () => {
    const none = new SessionQueries({ list: () => [ALPHA], transcriptFor: () => null, git: { diff: vi.fn() } });
    expect(none.listTargets()).toEqual({ ok: true, value: [ALPHA] });
    const boom = new SessionQueries({
      list: () => [ALPHA],
      transcriptFor: () => null,
      git: { diff: vi.fn() },
      cards: () => {
        throw new Error('boom');
      },
    });
    expect(boom.listTargets()).toEqual({ ok: true, value: [ALPHA] });
  });

  it('does not change listSessions, which the blackboard and start_session read', () => {
    expect(queries().listSessions()).toEqual({ ok: true, value: [ALPHA] });
  });
});

describe('SessionQueries.resolveTarget', () => {
  it('finds a card with no session running by its name, case-insensitively, and by its card id', () => {
    const q = queries();
    expect(q.resolveTarget('Beta')).toEqual({ ok: true, value: BETA_ROW });
    expect(q.resolveTarget('@beta')).toEqual({ ok: true, value: BETA_ROW });
    expect(q.resolveTarget('card-b')).toEqual({ ok: true, value: BETA_ROW });
  });

  it("maps a RUNNING card's id to its live session, so the card id keeps working after a resume", () => {
    expect(queries().resolveTarget('card-a')).toEqual({ ok: true, value: ALPHA });
  });

  it('still finds live sessions by id and name', () => {
    const q = queries();
    expect(q.resolveTarget('live-a')).toEqual({ ok: true, value: ALPHA });
    expect(q.resolveTarget('Alpha')).toEqual({ ok: true, value: ALPHA });
  });

  it('refuses two ended cards with one name as ambiguous, naming both card ids', () => {
    const q = queries([ALPHA], [card('card-a', 'Alpha', 'live-a'), card('card-b1', 'Beta'), card('card-b2', 'Beta')]);
    const r = q.resolveTarget('Beta');
    expect(r).toMatchObject({ ok: false, code: 'ambiguous' });
    if (r.ok) throw new Error('unreachable');
    expect(r.reason).toContain('card-b1');
    expect(r.reason).toContain('card-b2');
  });

  it('refuses a running session and an ended card with one name as ambiguous, never picking the live one', () => {
    const q = queries([ALPHA], [card('card-a', 'Alpha', 'live-a'), card('card-old', 'Alpha')]);
    expect(q.resolveTarget('Alpha')).toMatchObject({ ok: false, code: 'ambiguous' });
    // the ids still get through
    expect(q.resolveTarget('live-a')).toEqual({ ok: true, value: ALPHA });
    expect(q.resolveTarget('card-old')).toMatchObject({ ok: true, value: { id: 'card-old', suspended: true } });
  });

  it('a miss names only RUNNING sessions as running', () => {
    const r = queries().resolveTarget('Nobody');
    if (r.ok) throw new Error('unreachable');
    expect(r.reason).toBe('no session named "Nobody" — running sessions: Alpha');
  });

  it('refuses a non-string without throwing', () => {
    expect(queries().resolveTarget(42 as unknown as string)).toMatchObject({ ok: false });
  });
});

describe('SessionQueries.resolve — the read tools stay live-only', () => {
  it('refuses an ended card by name or card id, saying it is not running rather than "no session named"', () => {
    const q = queries();
    for (const ref of ['Beta', 'card-b']) {
      const r = q.resolve(ref);
      if (r.ok) throw new Error('unreachable');
      expect(r.reason).toMatch(/is not running — it has ended/);
      expect(r.reason).not.toMatch(/no session named/);
    }
  });

  it('keeps "no session named" for a name nothing has', () => {
    const r = queries().resolve('Nobody');
    if (r.ok) throw new Error('unreachable');
    expect(r.reason).toBe('no session named "Nobody" — running sessions: Alpha');
  });
});

describe('send_to_session to a card with no session running (issue 2002)', () => {
  function harness(opts: { accepts?: boolean; startedBy?: boolean; window?: boolean; cards?: CardRow[] } = {}) {
    const q = queries([ALPHA], opts.cards);
    const submitted: string[] = [];
    const pushed: SiblingMessage[] = [];
    const deps: DeliveryDeps = {
      resolve: (ref) => q.resolve(ref),
      resolveTarget: (ref) => q.resolveTarget(ref),
      // only the LIVE id has a card binding; the ended card has no live id
      cardIdFor: (liveId) => (liveId === 'live-a' ? 'card-a' : null),
      acceptsSiblings: () => opts.accepts === true,
      startedBy: () => opts.startedBy === true,
      submit: (liveId) => {
        submitted.push(liveId);
        return true;
      },
      push: (m) => {
        if (opts.window === false) return false;
        pushed.push(m);
        setImmediate(() => delivery.ack(m.deliveryId, { placed: true, shown: false }));
        return true;
      },
      log: fakeLog(),
      ackTimeoutMs: 5_000,
    };
    const delivery = new SiblingDelivery(deps);
    return { delivery, submitted, pushed };
  }

  it.each(['Beta', 'card-b'])('holds it on the card, by %s, and says it has exited', async (ref) => {
    const h = harness();
    const r = await h.delivery.send('live-a', ref, 'please re-run the tests');
    expect(r).toEqual({
      ok: true,
      value: { session: BETA_ROW, outcome: 'held', shown: false, exited: true },
    });
    expect(h.pushed).toHaveLength(1);
    expect(h.pushed[0]).toMatchObject({ cardId: 'card-b', text: 'please re-run the tests', from: { id: 'live-a', name: 'Alpha' } });
    expect(h.submitted).toEqual([]);
  });

  it('is never sent, even with accept-automatically on and the sender as its starter', async () => {
    const h = harness({ accepts: true, startedBy: true });
    const r = await h.delivery.send('live-a', 'Beta', 'x');
    expect(r).toMatchObject({ ok: true, value: { outcome: 'held', exited: true } });
    expect(h.submitted).toEqual([]);
  });

  it('refuses an ambiguous name and pushes nothing', async () => {
    const h = harness({ cards: [card('card-a', 'Alpha', 'live-a'), card('card-b1', 'Beta'), card('card-b2', 'Beta')] });
    const r = await h.delivery.send('live-a', 'Beta', 'x');
    expect(r).toMatchObject({ ok: false, code: 'ambiguous' });
    expect(h.pushed).toEqual([]);
  });

  it('with no window, is refused exactly as for a live session', async () => {
    const h = harness({ window: false });
    const r = await h.delivery.send('live-a', 'Beta', 'x');
    if (r.ok) throw new Error('unreachable');
    expect(r.reason).toMatch(/no switchboard window is open/);
  });

  it('a caller missing from the live list is still refused when it names its own card', async () => {
    // Alpha's record is gone from the list, so its own card comes back as a
    // card row; the binding still says it is Alpha's
    const q = queries([], [card('card-a', 'Alpha', 'live-a')]);
    const pushed: SiblingMessage[] = [];
    const delivery = new SiblingDelivery({
      resolve: (ref) => q.resolve(ref),
      resolveTarget: (ref) => q.resolveTarget(ref),
      cardIdFor: (liveId) => (liveId === 'live-a' ? 'card-a' : null),
      acceptsSiblings: () => false,
      submit: () => true,
      push: (m) => {
        pushed.push(m);
        return true;
      },
      log: fakeLog(),
    });
    const r = await delivery.send('live-a', 'Alpha', 'x');
    if (r.ok) throw new Error('unreachable');
    expect(r.reason).toMatch(/cannot send a message to itself/);
    expect(pushed).toEqual([]);
  });

  it("the sender's own card id is the sender, and is refused as self", async () => {
    const h = harness();
    const r = await h.delivery.send('live-a', 'card-a', 'x');
    if (r.ok) throw new Error('unreachable');
    expect(r.reason).toMatch(/cannot send a message to itself/);
  });
});

describe('list_sessions renders the card row like an exited session', () => {
  it('by card id, as exited, with what a message to it does', () => {
    const text = renderSessions([ALPHA, BETA_ROW], 'live-a');
    expect(text).toContain('- Beta [id card-b] — exited (your message will wait until the user opens it again) — /p/beta');
    expect(text).toContain('- Alpha [id live-a] (this session) — idle');
  });
});
