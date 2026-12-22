// Why a file was not saved, in words (E43 step 5): one spelling for the strip
// over the text and for the question asked when a tab closes.
import type { TFunction } from 'i18next';
import type { FileWriter } from '../../../shared/ipc/fs';
import type { SaveProblem } from './edit-buffer';

/** Which sessions, in words: the first one's name, and how many more. */
export function writersText(t: TFunction, by: readonly FileWriter[]): string {
  const name = by[0]?.name || t('document.editing.someSession');
  return by.length > 1 ? t('document.editing.andOthers', { name, count: by.length - 1 }) : name;
}

export function problemText(t: TFunction, p: SaveProblem): string {
  if (p.reason === 'unencodable' && p.char !== undefined && p.line !== undefined) {
    return t('document.saveProblem.unencodableAt', { char: p.char, line: p.line });
  }
  return t(`document.saveProblem.${p.reason}`, { name: writersText(t, p.by ?? []) });
}
