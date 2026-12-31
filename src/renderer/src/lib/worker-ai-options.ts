// Which AIs a PM's worker sessions can be put on, for the two places where that is
// chosen: Settings > PM sessions, and a project's own rules (issue 2344).
//
// Every AI that is set up is there. One that cannot be chosen now is greyed, and
// why is said below the menu: a greyed line in a menu has no room for it, and no
// hover on every platform.
import { CLAUDE_AI_ID, type AiListItem } from '../../../shared/ais';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

export interface WorkerAiOption {
  /** the AI's id */
  id: string;
  name: string;
  /** why it cannot be chosen now; absent = it can */
  why?: string;
  /** what its modes mean is known: it asks as they say (issue 2430) */
  asks: boolean;
}

/** Claude Code first, whatever the list says or does not say. */
export function workerAiOptions(t: Translate, items: readonly AiListItem[] | null): WorkerAiOption[] {
  const others = (items ?? []).flatMap((item): WorkerAiOption[] => {
    const id = item.providerId;
    if (!item.registered || !id || id === CLAUDE_AI_ID) return [];
    const ai = item.entry.name;
    const d = item.detection;
    const why =
      d?.installed === false
        ? t('workerAi.notInstalled', { ai })
        : d?.login === 'logged-out'
          ? t('workerAi.signedOut', { ai })
          : !item.pmLimits
            ? t('workerAi.noLimits', { ai })
            : undefined;
    return [{ id, name: ai, asks: item.pmLimits === true, ...(why ? { why } : {}) }];
  });
  const claude = items?.find((i) => i.providerId === CLAUDE_AI_ID)?.entry.name ?? 'Claude Code';
  return [{ id: CLAUDE_AI_ID, name: claude, asks: false }, ...others];
}

/** What is said below the menu: why some are greyed, and how the others ask. */
export function workerAiNotes(t: Translate, options: readonly WorkerAiOption[]): string[] {
  return options.flatMap((o) => (o.why ? [o.why] : o.asks ? [t('workerAi.asks', { ai: o.name })] : []));
}

/** The AI that a name in a project's rules means; undefined = none that is set up here. */
export function workerAiNamed(options: readonly WorkerAiOption[], said: string): WorkerAiOption | undefined {
  const want = said.trim().toLowerCase();
  if (want === 'claude') return options[0];
  return options.find((o) => o.id.toLowerCase() === want || o.name.toLowerCase() === want);
}
