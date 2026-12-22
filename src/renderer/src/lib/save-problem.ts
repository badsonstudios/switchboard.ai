// Why a file was not saved, in words (E43 step 5): one spelling for the strip
// over the text and for the question asked when a tab closes.
import type { TFunction } from 'i18next';
import type { SaveProblem } from './edit-buffer';

export function problemText(t: TFunction, p: SaveProblem): string {
  if (p.reason === 'unencodable' && p.char !== undefined && p.line !== undefined) {
    return t('document.saveProblem.unencodableAt', { char: p.char, line: p.line });
  }
  return t(`document.saveProblem.${p.reason}`);
}
