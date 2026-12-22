// A file on its way from the Explorer into a prompt (E43 step 8, the file half of
// issue 1519): what the drag carries, and the same thing asked for from the menu.
//
// WHAT TRAVELS IS NAMES. The composer asks main for the bytes, and main checks the
// path like any other, so nothing another program puts on a drag under this type
// can reach a file the app may not read.
//
// THE MENU CALLS WHAT THE DROP CALLS (§5.32: a drag is never the only way), and
// waits the way `context-handoff.ts` explains: the composer may have to be brought
// on screen first, and a request nobody takes expires.
import type { TreeItem } from './tree-selection';

export const FILE_DND_TYPE = 'application/x-switchboard-files';

export const encodeFiles = (items: readonly TreeItem[]): string => JSON.stringify(items);

/** What was dropped. A payload that is not ours is nothing. */
export function decodeFiles(raw: string): TreeItem[] {
  try {
    const items = JSON.parse(raw) as unknown;
    if (!Array.isArray(items)) return [];
    return items.filter(
      (i: Partial<TreeItem> | null): i is TreeItem =>
        typeof i?.path === 'string' && typeof i.name === 'string' && (i.kind === 'file' || i.kind === 'dir')
    );
  } catch {
    return [];
  }
}

/** What a file from outside would be typed as. Only these change what it becomes. */
const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
};
export const mediaTypeOf = (name: string): string =>
  (name.includes('.') && TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]) || '';

/** Line ends and other control characters, and the marks that turn text around. */
const NOT_IN_A_LINE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

/**
 * A path as it goes into a prompt: one line, in quotes. The quotes also keep one
 * that begins with a slash from being read as a command.
 */
export const pathForPrompt = (path: string): string => `"${path.replace(NOT_IN_A_LINE, '?')}"`;

// --- from the menu ----------------------------------------------------------------

export const FILES_TTL_MS = 5_000;

interface Asked {
  readonly card: string;
  readonly items: readonly TreeItem[];
  readonly at: number;
}

let pending: Asked | null = null;
let latest: string | null = null;
const listeners = new Set<() => void>();

export function subscribeFilesForPrompt(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function askFilesIntoPrompt(card: string, items: readonly TreeItem[], now = Date.now()): void {
  if (items.length === 0) return;
  pending = { card, items, at: now };
  latest = card;
  for (const fn of [...listeners]) fn();
}

/** The card just asked for, once: the grid brings it forward. */
export function takeAskedCard(): string | null {
  const card = latest;
  latest = null;
  return card;
}

/** What this card's composer was asked to take in, once. */
export function takeFilesForPrompt(card: string | undefined, now = Date.now()): readonly TreeItem[] {
  if (!pending || pending.card !== card) return [];
  const { items, at } = pending;
  pending = null;
  return now - at > FILES_TTL_MS ? [] : items;
}

/** Test seam. */
export function resetFilesForPrompt(): void {
  pending = null;
  latest = null;
  listeners.clear();
}
