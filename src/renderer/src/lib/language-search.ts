// What typing in the language picker finds (issue 2096). Pure.
//
// People type a name ("pyth"), or the extension they know it by ("cs", ".ps1").
// An exact name comes first, then the extension's language, then the names the
// letters appear in.
import { choiceOf, detectLanguage, isUnknownType, LANGUAGE_CHOICES, type LanguageChoice } from './editor-language';
import { fuzzyRank } from './fuzzy';

/** `plainName`: what plain text is called on screen, which is translated. */
export function findLanguages(query: string, plainName: string): readonly LanguageChoice[] {
  const typed = query.trim().toLowerCase();
  if (typed === '') return LANGUAGE_CHOICES;
  const nameOf = (c: LanguageChoice): string => c.name || plainName;
  const first = LANGUAGE_CHOICES.filter((c) => nameOf(c).toLowerCase() === typed);
  const file = `x.${typed.replace(/^\*?\./, '')}`;
  if (!isUnknownType(file)) first.push(choiceOf(detectLanguage(file, '')));
  const rest = fuzzyRank(typed, [...LANGUAGE_CHOICES], nameOf).map((r) => r.item);
  return [...new Set([...first, ...rest])];
}
