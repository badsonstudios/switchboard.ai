// Which AIs a PM can be put on, in the window's words (issue 2345), for the page of
// a PM that has not started and for the AI chip on its card. The rule is
// `shared/pm-ai.ts`: main refuses by the same one.
import { CLAUDE_AI_ID, type AiListItem } from '../../../shared/ais';
import { pmAiLacks, whyNoPm, type PmAiFacts, type PmAiNo } from '../../../shared/pm-ai';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

export const pmAiNoKey = (no: PmAiNo): string => `pmAi.no.${no}`;

/** What a PM does without on this AI, a sentence each. */
export function pmAiNotes(t: Translate, item: PmAiFacts & { entry: { name: string } }): string[] {
  return pmAiLacks(item).map((lack) => t(`pmAi.lack.${lack}`, { ai: item.entry.name }));
}

export interface PmAiOption {
  /** the AI's id */
  id: string;
  name: string;
  /** why it cannot be a PM now; absent = it can */
  why?: string;
  /** what a PM does without on it */
  notes: string[];
}

/** Every AI that is set up, Claude first. One the list does not name is not here. */
export function pmAiOptions(t: Translate, items: readonly AiListItem[] | null): PmAiOption[] {
  const all = (items ?? []).flatMap((item): PmAiOption[] => {
    if (!item.registered || !item.providerId) return [];
    const no = whyNoPm(item);
    const name = item.entry.name;
    return [{ id: item.providerId, name, notes: pmAiNotes(t, item), ...(no ? { why: t(pmAiNoKey(no), { ai: name }) } : {}) }];
  });
  return [...all.filter((o) => o.id === CLAUDE_AI_ID), ...all.filter((o) => o.id !== CLAUDE_AI_ID)];
}
