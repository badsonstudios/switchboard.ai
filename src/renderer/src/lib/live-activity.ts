// What each watched session is doing right now, off the blocks its
// conversation already streams into this window (issue 2144). Nothing is asked
// of the session, and nothing is asked of main beyond one read of what was
// there before the watching began.
//
// ONLY WHILE SOMEBODY LOOKS. A session is watched while a "Now" cell for it is
// on screen; with no board open there is no listener at all. And a reader is
// told only when the WORDS change, not on every frame of a reply.
import * as React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import type { FeedBlockDto } from './feed';
import { activityOf, saysActivity, type Activity } from './pm-now';

interface Watched {
  seq: number;
  activity?: Activity;
  readers: Set<() => void>;
}

const watched = new Map<string, Watched>();
let off: (() => void) | null = null;

const same = (a?: Activity, b?: Activity): boolean => a?.kind === b?.kind && a?.what === b?.what;

/** A new prompt: what the session did last turn is not what it is doing now. */
const beginsTurn = (b: FeedBlockDto): boolean => b.kind === 'user' && !b.sidechain && !b.notSent;

function take(liveId: string, block: FeedBlockDto): void {
  const w = watched.get(liveId);
  // an older block re-emitted (a result landing on a finished call) is not news
  if (!w || block.seq < w.seq || !(saysActivity(block) || beginsTurn(block))) return;
  w.seq = block.seq;
  const next = activityOf(block);
  if (same(w.activity, next)) return;
  w.activity = next;
  for (const r of w.readers) r();
}

function listen(): void {
  const api = window.switchboard?.transcripts;
  if (off || !api) return;
  const offBlock = api.onBlock?.((p) => take(p.sessionId, p.block as FeedBlockDto));
  const offReset = api.onReset?.((p) => {
    const w = watched.get(p.sessionId);
    if (!w) return;
    // the numbering starts over with the conversation
    w.seq = -1;
    w.activity = undefined;
    for (const r of w.readers) r();
  });
  off = () => {
    offBlock?.();
    offReset?.();
  };
}

function watch(liveId: string, reader: () => void): () => void {
  let w = watched.get(liveId);
  if (!w) {
    w = { seq: -1, readers: new Set() };
    watched.set(liveId, w);
    listen();
    void window.switchboard?.transcripts
      ?.blocks?.(liveId)
      .then((raw) => {
        const all = answered(raw);
        if (!Array.isArray(all)) return;
        const last = (all as FeedBlockDto[]).filter((b) => saysActivity(b) || beginsTurn(b)).at(-1);
        if (last) take(liveId, last);
      })
      .catch(() => {
        /* fail-open: the cell says "working" until the next block */
      });
  }
  w.readers.add(reader);
  const mine = w;
  return () => {
    mine.readers.delete(reader);
    if (mine.readers.size > 0 || watched.get(liveId) !== mine) return;
    watched.delete(liveId);
    if (watched.size > 0) return;
    off?.();
    off = null;
  };
}

/** What this session is doing; undefined for none given, or before it has said anything. */
export function useActivity(liveId: string | undefined): Activity | undefined {
  const subscribe = React.useCallback((l: () => void) => (liveId ? watch(liveId, l) : () => undefined), [liveId]);
  return React.useSyncExternalStore(
    subscribe,
    () => (liveId ? watched.get(liveId)?.activity : undefined),
    () => undefined
  );
}
