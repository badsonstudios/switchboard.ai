import { describe, it, expect } from 'vitest';
import { EventFeed } from './feed';
import { StatusChange } from '../sessions/session-manager';
import type { DispatchResultDto } from '../../shared/dispatch-result';

const change = (sessionId: string, to: string, at = new Date().toISOString()): StatusChange => ({
  sessionId,
  from: 'working',
  to: to as StatusChange['to'],
  cause: 'test',
  at,
});

describe('EventFeed (one item per session — Dan 2026-07-22 semantics)', () => {
  it('projects only attention-worthy transitions', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'working'));
    f.ingest(change('a', 'starting'));
    f.ingest(change('a', 'needs-permission'));
    expect(f.list().map((e) => e.kind)).toEqual(['needs-permission']);
  });

  it("a session's newer event REPLACES its older one", () => {
    const f = new EventFeed();
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('a', 'done'));
    expect(f.list().map((e) => `${e.sessionId}:${e.kind}`)).toEqual(['a:done']);
  });

  it('a non-attention change CLEARS the session item (permission answered)', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('a', 'working')); // approval granted, tool runs
    expect(f.list()).toEqual([]);
  });

  it('interleaved sessions each keep exactly their latest state', () => {
    const f = new EventFeed();
    f.ingest(change('s1', 'needs-permission'));
    f.ingest(change('s2', 'needs-input'));
    f.ingest(change('s1', 'working')); // s1 answered
    f.ingest(change('s3', 'crashed'));
    f.ingest(change('s2', 'done'));
    const seq = f.list().map((e) => `${e.sessionId}:${e.kind}`);
    expect(seq).toEqual(['s3:crashed', 's2:done']);
  });

  it('done stays visible until the session produces something newer', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'done'));
    expect(f.list().map((e) => e.kind)).toEqual(['done']);
    f.ingest(change('a', 'needs-input'));
    expect(f.list().map((e) => e.kind)).toEqual(['needs-input']);
  });

  it('forget() removes a closed session\'s item and notifies', () => {
    const f = new EventFeed();
    const changes: Array<unknown> = [];
    f.onEvent((e) => changes.push(e));
    f.ingest(change('a', 'done'));
    f.forget('a');
    expect(f.list()).toEqual([]);
    expect(changes).toHaveLength(2); // add + removal (null)
    expect(changes[1]).toBeNull();
  });

  it('acknowledge relaxes Done. to Ready; other kinds unaffected (Dan #4)', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'done'));
    f.acknowledge('a');
    expect(f.list().map((e) => e.kind)).toEqual(['ready']);
    // a needs-permission is NOT ack-able — it clears by being answered
    f.ingest(change('b', 'needs-permission'));
    f.acknowledge('b');
    expect(f.list().map((e) => `${e.sessionId}:${e.kind}`)).toEqual(['a:ready', 'b:needs-permission']);
    // newer activity replaces ready like anything else
    f.ingest(change('a', 'needs-input'));
    expect(f.list().find((e) => e.sessionId === 'a')!.kind).toBe('needs-input');
  });

  it('refileDone files the done row again under a new id, and only a done (#1764)', () => {
    const f = new EventFeed();
    const heard: Array<string | null> = [];
    f.onEvent((e) => heard.push(e ? `${e.kind}#${e.id}` : null));
    f.ingest(change('a', 'done'));
    const before = f.list()[0].id;
    const again = f.refileDone('a');
    expect(again?.kind).toBe('done');
    expect(again!.id).not.toBe(before);
    // still ONE status row for the session, and the listeners heard a new one
    expect(f.list().map((e) => `${e.sessionId}:${e.kind}#${e.id}`)).toEqual([`a:done#${again!.id}`]);
    expect(heard).toEqual([`done#${before}`, `done#${again!.id}`]);
    // a row that was looked at, or none at all, is not filed again
    f.acknowledge('a');
    expect(f.refileDone('a')).toBeNull();
    expect(f.refileDone('nobody')).toBeNull();
    expect(f.list().map((e) => e.kind)).toEqual(['ready']);
  });

  it('notifies subscribers per change, isolated', () => {
    const f = new EventFeed();
    const seen: Array<string | null> = [];
    f.onEvent(() => {
      throw new Error('broken subscriber');
    });
    f.onEvent((e) => seen.push(e ? e.kind : null));
    f.ingest(change('a', 'done'));
    f.ingest(change('a', 'working')); // pure removal
    expect(seen).toEqual(['done', null]);
  });
});

/**
 * The second family (P2-E13-05). Everything here is about the ONE rule §5.12's
 * "one item per session" turned out to need spelling out: it is scoped to a
 * session's own attention STATE, and a report about a session somebody else
 * dispatched is not one.
 */
describe('EventFeed — dispatch results (P2-E13-05)', () => {
  const result = (reviewer: string, over: Partial<DispatchResultDto> = {}): DispatchResultDto => ({
    reviewer,
    reviewerName: `Review of Alpha (${reviewer})`,
    templateName: 'Code Reviewer',
    outcome: 'reported',
    chars: 1200,
    truncated: false,
    ...over,
  });

  it('files the row under the AUTHOR, not the session that produced it', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    const [row] = f.list();
    expect(row.sessionId).toBe('author');
    expect(row.kind).toBe('dispatch-result');
    expect(row.dispatch?.reviewer).toBe('reviewer');
  });

  it('is up until it is sent on, put away or marked as seen (issue 2377)', () => {
    const f = new EventFeed();
    expect(f.resultIsUp('author', 'r')).toBe(false);
    f.dispatchResult('author', result('r'));
    expect([f.resultIsUp('author', 'r'), f.resultIsUp('author', 'other'), f.resultIsUp('other', 'r')]).toEqual([true, false, false]);
    f.dispatchResult('author', result('r', { outcome: 'delivered' }));
    expect(f.resultIsUp('author', 'r')).toBe(false);
    f.dispatchResult('author', result('r2'));
    f.dismiss(f.list().find((e) => e.dispatch?.reviewer === 'r2')!.id);
    expect(f.resultIsUp('author', 'r2')).toBe(false);
    // the mark issue 2334 puts on a row that has been looked at
    f.dispatchResult('author', result('r3'));
    (f as unknown as { events: { seen?: boolean }[] }).events.forEach((e) => (e.seen = true));
    expect(f.resultIsUp('author', 'r3')).toBe(false);
  });

  // THE ONE THAT MATTERS. Without the STATUS_KINDS scope, the author's very next
  // status change silently deletes the finding — and the author typing is
  // exactly what they do after being told a review came back.
  it("SURVIVES the author's own status changes, in both directions", () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    f.ingest(change('author', 'working')); // a non-attention change: clears status rows
    f.ingest(change('author', 'needs-permission'));
    f.ingest(change('author', 'done'));
    const rows = f.list().map((e) => `${e.sessionId}:${e.kind}`);
    expect(rows).toContain('author:dispatch-result');
    expect(rows).toContain('author:done');
    expect(rows).toHaveLength(2);
  });

  it("a status change still replaces the author's OTHER status row", () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    f.ingest(change('author', 'needs-input'));
    f.ingest(change('author', 'done'));
    expect(f.list().filter((e) => e.kind === 'done')).toHaveLength(1);
    expect(f.list().filter((e) => e.kind === 'needs-input')).toHaveLength(0);
  });

  it('two different reviewers reporting to one author are two rows', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('r1'));
    f.dispatchResult('author', result('r2'));
    expect(f.list()).toHaveLength(2);
  });

  it('the SAME reviewer reporting twice replaces its own row', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('r1', { chars: 10 }));
    f.dispatchResult('author', result('r1', { chars: 99 }));
    expect(f.list()).toHaveLength(1);
    expect(f.list()[0].dispatch?.chars).toBe(99);
  });

  // With two rows on one session, a bare `find` by session could land on the
  // dispatch-result, see a kind that is not `done`, and leave a finished session
  // calling for eyes.
  it('acknowledge still finds the STATUS row past a dispatch result', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    f.ingest(change('author', 'done'));
    f.acknowledge('author');
    expect(f.list().map((e) => e.kind).sort()).toEqual(['dispatch-result', 'ready']);
  });

  it('dismiss takes ONE row by id, and leaves the session its other one', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    f.ingest(change('author', 'needs-permission'));
    const row = f.list().find((e) => e.kind === 'dispatch-result')!;
    f.dismiss(row.id);
    expect(f.list().map((e) => e.kind)).toEqual(['needs-permission']);
  });

  // issue 2334: an approval, a question, a crash and finished work are a
  // session's own state, and nothing in the window can put one away
  it.each(['needs-permission', 'needs-input', 'crashed', 'done'] as const)(
    'dismiss refuses a %s row',
    (kind) => {
      const f = new EventFeed();
      f.ingest(change('a', kind));
      f.dismiss(f.list()[0].id);
      expect(f.list().map((e) => e.kind)).toEqual([kind]);
    }
  );

  it('markSeen keeps the row and marks it, once, and says so to the window', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'crashed'));
    const row = f.dispatchResult('a', result('reviewer'));
    const heard: Array<unknown> = [];
    f.onEvent((e) => heard.push(e));
    f.markSeen(row.id);
    f.markSeen(row.id);
    expect(f.list().map((e) => [e.kind, e.seen])).toEqual([
      ['crashed', undefined],
      ['dispatch-result', true],
    ]);
    // null: nothing new to beep, toast or push about
    expect(heard).toEqual([null]);
  });

  it.each(['needs-permission', 'needs-input'] as const)('markSeen refuses a %s row', (kind) => {
    const f = new EventFeed();
    f.ingest(change('a', kind));
    f.markSeen(f.list()[0].id);
    expect(f.list()[0].seen).toBeUndefined();
  });

  it('a second crash after a seen one is news again', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'crashed'));
    f.markSeen(f.list()[0].id);
    f.ingest(change('a', 'working'));
    f.ingest(change('a', 'crashed'));
    expect(f.list().map((e) => [e.kind, e.seen])).toEqual([['crashed', undefined]]);
  });

  it('dismissing an id nobody holds changes nothing and notifies nobody', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'done'));
    const seen: Array<unknown> = [];
    f.onEvent((e) => seen.push(e));
    f.dismiss(9999);
    expect(f.list()).toHaveLength(1);
    expect(seen).toHaveLength(0);
  });

  // The author's card going away takes everything filed under it. The report
  // itself is dropped on the same teardown by `DispatchResults.forget`.
  it('forget(author) takes the dispatch result with the status row', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    f.ingest(change('author', 'done'));
    f.forget('author');
    expect(f.list()).toEqual([]);
  });

  it('forget(reviewer) does NOT touch a result filed under its author', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('reviewer'));
    f.forget('reviewer');
    expect(f.list()).toHaveLength(1);
  });

  // The row does not go away when the finding is injected — main re-raises it
  // with a `delivered` outcome and `chars: 0`, so the used-state lives in the
  // LIST rather than in one component's `useState`. Taking the row down instead
  // was the first fix and it took the confirmation with it.
  it('a delivered result REPLACES the row rather than adding one', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('r1'));
    f.dispatchResult('author', { ...result('r1'), outcome: 'delivered', chars: 0 });
    expect(f.list()).toHaveLength(1);
    expect(f.list()[0].dispatch).toMatchObject({ outcome: 'delivered', chars: 0 });
  });

  it('a delivered result leaves ANOTHER reviewer’s row alone', () => {
    const f = new EventFeed();
    f.dispatchResult('author', result('r1'));
    f.dispatchResult('author', result('r2'));
    f.dispatchResult('author', { ...result('r1'), outcome: 'delivered', chars: 0 });
    const byReviewer = new Map(f.list().map((e) => [e.dispatch!.reviewer, e.dispatch!.outcome]));
    expect(byReviewer.get('r1')).toBe('delivered');
    expect(byReviewer.get('r2')).toBe('reported');
  });

  it('notifies on the add, like every other row', () => {
    const f = new EventFeed();
    const seen: Array<string | null> = [];
    f.onEvent((e) => seen.push(e ? e.kind : null));
    f.dispatchResult('author', result('reviewer'));
    expect(seen).toEqual(['dispatch-result']);
  });
});
// #1258. The owner: "I don't see any notifications up anywhere, like '1 needs
// you' … it showed the attention-needed yellow pill up at the top just for a
// fraction of a second, and then it went away." Every "N need you" readout
// counts this list, and a status that read `working` again for any reason
// took the session's row out of it while the request was still being held.
describe('a demand main is still holding does not leave the list (#1258)', () => {
  const holding = (...ids: string[]): ((id: string) => boolean) => (id) => ids.includes(id);

  it('a move to working keeps the row, and tells nobody the list changed', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(holding('a'));
    f.ingest(change('a', 'needs-permission'));
    const row = f.list()[0];
    const seen: unknown[] = [];
    f.onEvent((e) => seen.push(e));

    expect(f.ingest(change('a', 'working'))).toBeNull();
    f.ingest(change('a', 'idle'));

    // the SAME row, same id: a reveal and a jump keyed on it are not replayed
    expect(f.list()).toEqual([row]);
    expect(seen).toEqual([]);
  });

  it('a question is held the same way', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(holding('a'));
    f.ingest(change('a', 'needs-input'));
    f.ingest(change('a', 'working'));
    expect(f.list().map((e) => e.kind)).toEqual(['needs-input']);
  });

  // The move that was declined is not made again by anyone: by the time the
  // request is answered the status already reads `working`, so no change is
  // raised. The feed has to finish the job itself when the router lets go.
  it('the declined move is applied when the request is released', () => {
    const f = new EventFeed();
    let held = true;
    f.setHeldRequestProbe(() => held);
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('a', 'working'));
    const seen: unknown[] = [];
    f.onEvent((e) => seen.push(e));

    f.releaseHeld(); // one of two answered: still held, nothing moves
    expect(f.list()).toHaveLength(1);
    expect(seen).toEqual([]);

    held = false; // the router lets go BEFORE it says so
    f.releaseHeld();
    expect(f.list()).toEqual([]);
    expect(seen).toEqual([null]); // the list changed: subscribers are told
    f.releaseHeld(); // and once is once
    expect(seen).toEqual([null]);
  });

  it('a release with nothing declined does nothing at all', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(() => false);
    f.ingest(change('a', 'needs-permission'));
    f.releaseHeld();
    expect(f.list().map((e) => e.kind)).toEqual(['needs-permission']);
  });

  it('a real change after a declined one supersedes it', () => {
    const f = new EventFeed();
    let held = true;
    f.setHeldRequestProbe(() => held);
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('a', 'working')); // declined
    f.ingest(change('a', 'done')); // the turn ended
    held = false;
    f.releaseHeld(); // must not wipe the finished row with a stale `working`
    expect(f.list().map((e) => e.kind)).toEqual(['done']);
  });

  it('only the session that is held: its neighbour clears normally', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(holding('a'));
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('b', 'needs-permission'));
    f.ingest(change('b', 'working'));
    expect(f.list().map((e) => e.sessionId)).toEqual(['a']);
  });

  // a turn that ENDED, or a session that died, is not waiting on an answer
  it('done and crashed still replace the row', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(holding('a', 'b'));
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('a', 'done'));
    f.ingest(change('b', 'needs-permission'));
    f.ingest(change('b', 'crashed'));
    expect(f.list().map((e) => `${e.sessionId}:${e.kind}`)).toEqual(['a:done', 'b:crashed']);
  });

  // the probe is about DEMANDS: a finished row is not kept alive by it
  it('a finished row is not held by a request that arrives for the same session', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(holding('a'));
    f.ingest(change('a', 'done'));
    f.ingest(change('a', 'working'));
    expect(f.list()).toEqual([]);
  });

  it('a closed session takes its row with it, held or not', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(holding('a'));
    f.ingest(change('a', 'needs-permission'));
    f.forget('a');
    expect(f.list()).toEqual([]);
  });

  // fail-open: our blind spot must not be why a row can never leave
  it('a probe that throws falls back to the old behaviour', () => {
    const f = new EventFeed();
    f.setHeldRequestProbe(() => {
      throw new Error('the router exploded');
    });
    f.ingest(change('a', 'needs-permission'));
    expect(() => f.ingest(change('a', 'working'))).not.toThrow();
    expect(f.list()).toEqual([]);
  });
});
