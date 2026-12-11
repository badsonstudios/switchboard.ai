// Remote Control in the window (#1782): which cards have it on, and the one
// action that switches it.
//
// Main keeps the truth (`StreamRemoteControl`) and pushes every change keyed by
// CARD; this is the window's copy, so every surface that draws a session can
// draw its badge without asking. Its own small store rather than a slice of
// `session-store`: nothing else reads it, and the badge, the menu rows and the
// notice are all it feeds.
//
// Started on first use, not from App: a popped-out card's window shares this
// module (a popout is a second document, not a second renderer), and the first
// surface that asks is what pulls and subscribes.
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import {
  readRemoteControlView,
  remoteControlName,
  type RemoteControlView,
} from '../../../shared/remote-control';
import type { SlashCommand } from '../../../shared/slash-commands';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** Off, once: a `useSyncExternalStore` reader compares by identity. */
export const REMOTE_OFF: RemoteControlView = Object.freeze({ state: null });

let views = new Map<string, RemoteControlView>();
const listeners = new Set<() => void>();
let started = false;

function notify(): void {
  for (const l of listeners) {
    try {
      l();
    } catch {
      /* one surface's failure is not the others' */
    }
  }
}

/** Put one card's view in (the push, the pull, or an answer). */
export function applyRemoteControl(cardId: string, view: RemoteControlView): void {
  const next = new Map(views);
  if (view.state || view.error) next.set(cardId, view);
  else if (!next.delete(cardId)) return;
  views = next;
  notify();
}

function start(): void {
  if (started) return;
  started = true;
  const sessions = (window as { switchboard?: typeof window.switchboard }).switchboard?.sessions;
  sessions?.onRemoteControl?.((c) => {
    if (!c || typeof c.cardId !== 'string') return;
    const view = readRemoteControlView(c.view);
    if (view) applyRemoteControl(c.cardId, view);
  });
  void Promise.resolve(sessions?.remoteControlAll?.())
    .then((all) => {
      const byCard = answered(all);
      if (!byCard || typeof byCard !== 'object') return;
      let next: Map<string, RemoteControlView> | null = null;
      for (const [cardId, raw] of Object.entries(byCard)) {
        // a push that landed while the pull was in flight is newer: keep it
        if (views.has(cardId)) continue;
        const view = readRemoteControlView(raw);
        if (!view || (!view.state && !view.error)) continue;
        next ??= new Map(views);
        next.set(cardId, view);
      }
      if (next) {
        views = next;
        notify();
      }
    })
    .catch(() => {
      /* fail-open: no badge until the next push */
    });
}

function subscribe(cb: () => void): () => void {
  start();
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** One card's Remote Control, kept current. Off for none. */
export function useRemoteControl(cardId: string | undefined): RemoteControlView {
  return React.useSyncExternalStore(subscribe, () => (cardId && views.get(cardId)) || REMOTE_OFF);
}

/** For tests: forget everything, and start again on next use. */
export function resetRemoteControlForTests(): void {
  views = new Map();
  listeners.clear();
  started = false;
}

/**
 * Turn Remote Control on or off for a live session. The only caller is a
 * person: the card's ⋯ menu or `/remote-control` typed in its own composer.
 * `name` falls back to "switchboard" in main when it is not usable. Resolves
 * the view main ended at; never rejects.
 */
export async function setRemoteControl(
  liveId: string,
  cardId: string | undefined,
  enabled: boolean,
  name: string | undefined
): Promise<RemoteControlView | null> {
  const sessions = window.switchboard?.sessions;
  if (!sessions?.setRemoteControl || !liveId) return null;
  try {
    const view = readRemoteControlView(answered(await sessions.setRemoteControl(liveId, enabled, name ?? '')));
    if (view && cardId) applyRemoteControl(cardId, view);
    return view;
  } catch {
    return null;
  }
}

/** Put the last error away. */
export function dismissRemoteControlError(liveId: string, cardId: string | undefined): void {
  if (cardId) {
    const cur = views.get(cardId);
    if (cur?.error) applyRemoteControl(cardId, { state: cur.state });
  }
  void Promise.resolve(window.switchboard?.sessions?.dismissRemoteControlError?.(liveId)).catch(() => {
    /* fail-open: the next push says the same */
  });
}

/**
 * What `/remote-control` does, typed in a session's composer: with a name,
 * turn it on under that name; bare, turn it on under the session's own name
 * when it is off, and off when it is on (the menu row's toggle).
 */
export function remoteControlCommand(
  liveId: string,
  cardId: string | undefined,
  current: RemoteControlView,
  typedName: string | undefined,
  sessionName: string | undefined
): void {
  const named = remoteControlName(typedName);
  // while a turn-on is still being answered, typing it again does nothing,
  // like the menu row: a turn-off racing it could leave the CLI on with the
  // badge off
  if (current.state?.status === 'connecting') return;
  const on = !!current.state;
  if (on && !named) {
    void setRemoteControl(liveId, cardId, false, undefined);
    return;
  }
  if (on && current.state?.name === named) return;
  void (async (): Promise<void> => {
    // a new name for one already on: the CLI keeps the name it was given, so
    // it is turned off and on again under the new one
    if (on) {
      // a turn-off that failed leaves it on under the OLD name, and the CLI
      // would keep that name on a turn-on: stop, and leave its notice up
      const off = await setRemoteControl(liveId, cardId, false, undefined);
      if (off?.state !== null) return;
    }
    await setRemoteControl(liveId, cardId, true, named ?? remoteControlName(sessionName) ?? undefined);
  })();
}

/** The badge's tooltip: what is on, under which name, and where to find it. */
export function remoteControlTooltip(t: Translate, view: RemoteControlView): string {
  if (!view.state) return '';
  if (view.state.status === 'connecting') return t('remoteControl.badgeConnecting', { name: view.state.name });
  if (view.state.status === 'reconnecting') return t('remoteControl.badgeReconnecting', { name: view.state.name });
  return t('remoteControl.badgeOn', { name: view.state.name });
}

/** The notice's sentence for the last failure, or `null` for none. */
export function remoteControlErrorText(t: Translate, view: RemoteControlView): string | null {
  const e = view.error;
  if (!e) return null;
  const reason = e.reason || t('remoteControl.noReason');
  if (e.during === 'turn-off') return t('remoteControl.failedOff', { reason });
  if (e.during === 'dropped') return t('remoteControl.dropped', { reason });
  return t('remoteControl.failedOn', { reason });
}

/**
 * The `/` list with `/remote-control` in it, when the session's AI has the
 * control (#1782). Ours, because the CLI's own is a terminal command that is
 * not in its stream-mode list; never twice, should a later CLI list one.
 */
export function withRemoteControlCommand(
  commands: readonly SlashCommand[],
  has: boolean,
  description: string
): SlashCommand[] {
  if (!has || commands.some((c) => c.name.toLowerCase() === 'remote-control')) return [...commands];
  return [...commands, { name: 'remote-control', description, source: 'app' }];
}
