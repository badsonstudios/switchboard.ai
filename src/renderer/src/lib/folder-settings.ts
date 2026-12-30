// A folder's own settings for its AI that were left out of a session
// (`shared/folder-ai-settings.ts`): the window's view of main's list. The card says
// it (`CardNotices`), and the user's answer goes back to main, which keeps it.
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import type { FolderSettingsNotice } from '../../../shared/folder-ai-settings';

let list: readonly FolderSettingsNotice[] = [];
const listeners = new Set<() => void>();

function set(next: readonly FolderSettingsNotice[]): void {
  list = next;
  for (const l of [...listeners]) l();
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Follow main's list. App calls this once; returns the unsubscribe. */
export function followFolderSettings(): () => void {
  const api = window.switchboard?.sessions;
  // a push is the whole list and newer than an answer that was on its way
  let pushed = false;
  void Promise.resolve(api?.folderSettings?.())
    .then((got) => {
      const all = answered(got);
      if (all && !pushed) set(all);
    })
    // a refused channel is a missing notice, never an unhandled rejection
    .catch(() => undefined);
  const off = api?.onFolderSettings?.((all) => {
    pushed = true;
    set(all);
  });
  return () => off?.();
}

/** The user's answer. True: the settings are used from the next start on. */
export async function decideFolderSettings(id: string, use: boolean): Promise<boolean> {
  try {
    return answered(await window.switchboard.sessions.decideFolderSettings(id, use)) === true;
  } catch {
    return false;
  }
}

const all = (): readonly FolderSettingsNotice[] => list;

/** Every notice that stands; a card picks its own. */
export function useFolderSettings(): readonly FolderSettingsNotice[] {
  return React.useSyncExternalStore(subscribe, all, all);
}

/** Tests only. */
export function resetFolderSettingsForTests(): void {
  list = [];
}
