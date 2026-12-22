// The languages the reader chose (issue 2096, §5.37): for one file, and for every
// file of a type. What a choice means is `editor-language.ts`'s; which wins, too.
//
// FOR ONE FILE: in memory for the life of the app, by path, for the reasons
// `document-encoding.ts` gives. So it outlives the tab, a reload from disk and a
// move to a popped-out window, which is a second document over this same module.
//
// FOR A TYPE: in the workspace `ui` blob, under `*.xyz` for an extension and the
// bare name for a file that has none. `*` keeps the two apart: `.gitignore` is a
// name, and `*.gitignore` would be an extension.
import React from 'react';
import { baseName, extensionOf } from './document-kind';
import { detectLanguage, isLanguageKey, isUnknownType, type EditorLanguage } from './editor-language';
import { pathAfter, subscribeFileChanges } from './file-changes';
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key: `{ "*.xyz": "python", "makefile": "shell" }` */
export const FILE_LANGUAGES_KEY = 'fileLanguages';

/** The files a remembered language is for. */
export interface FileType {
  readonly key: string;
  readonly kind: 'extension' | 'name';
  /** `.xyz`, or the file's name as it is written */
  readonly label: string;
}

/**
 * The type of the file at `path`. The LAST extension only, so `x.d.ts` is `.ts`
 * and `a.blade.php` is `.php`: the same one the built-in map goes by. A file with
 * no extension, a dotfile included, is its own name.
 */
export function fileTypeOf(path: string): FileType | null {
  const extension = extensionOf(path);
  if (extension.trim() !== '') return { key: `*.${extension}`, kind: 'extension', label: `.${extension}` };
  const name = baseName(path);
  return name.trim() === '' ? null : { key: name.toLowerCase(), kind: 'name', label: name };
}

/** A stored key as the type it names, or null for one that no file could have. */
export function fileTypeOfKey(key: string): FileType | null {
  const type = fileTypeOf(key.startsWith('*.') ? `x${key.slice(1)}` : key);
  return type?.key === key ? type : null;
}

/** A stored value, without anything in it that could not be used. */
export function fileLanguagesOf(raw: unknown): ReadonlyMap<string, string> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return new Map();
  return new Map(
    Object.entries(raw).filter(
      (e): e is [string, string] => fileTypeOfKey(e[0]) !== null && isLanguageKey(e[1])
    )
  );
}

const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update, not everyone's */
    }
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let read: { raw: unknown; map: ReadonlyMap<string, string> } | null = null;

/** The remembered languages, type key to language key. The same map until one changes. */
export function getFileLanguages(): ReadonlyMap<string, string> {
  const raw = uiGet<unknown>(FILE_LANGUAGES_KEY, undefined);
  if (!read || read.raw !== raw) read = { raw, map: fileLanguagesOf(raw) };
  return read.map;
}

/** Remember `language` for every file of this type; null forgets. */
export function setFileLanguage(typeKey: string, language: string | null): void {
  const now = getFileLanguages();
  if ((now.get(typeKey) ?? null) === language) return;
  const next = new Map(now);
  if (language === null) next.delete(typeKey);
  else next.set(typeKey, language);
  uiSet(FILE_LANGUAGES_KEY, Object.fromEntries(next));
  emit();
}

export function useFileLanguages(): ReadonlyMap<string, string> {
  return React.useSyncExternalStore(subscribe, getFileLanguages);
}

const picked = new Map<string, string>();

/** Show this one file as `language`. */
export function pickLanguage(path: string, language: string): void {
  if (picked.get(path) === language) return;
  picked.set(path, language);
  emit();
}

// a choice made for one file is kept through a rename, extension and all
subscribeFileChanges((c) => {
  if (c.type !== 'moved') return;
  for (const [path, language] of [...picked]) {
    const to = pathAfter(path, c.from, c.to);
    if (to === path) continue;
    picked.delete(path);
    picked.set(to, language);
  }
  emit();
});

/** An open file's language, and what the status bar needs to change it. */
export interface FileLanguage extends EditorLanguage {
  readonly path: string;
  /** plain text only because nothing knows better: worth asking the reader */
  readonly unsure: boolean;
}

export function useFileLanguage(path: string, text: string): FileLanguage {
  const file = React.useSyncExternalStore(subscribe, () => picked.get(path));
  const remembered = useFileLanguages();
  const key = fileTypeOf(path)?.key;
  const type = key === undefined ? undefined : remembered.get(key);
  return React.useMemo(() => {
    const found = detectLanguage(path, text, { file, type });
    return { ...found, path, unsure: !file && !type && found.name === '' && isUnknownType(path) };
  }, [path, text, file, type]);
}

/** for tests */
export function resetPickedLanguages(): void {
  picked.clear();
  emit();
}
