// How full a session's context window is (#715): the NEUTRAL half.
//
// What `sessions:contextUsage` answers and how the meter grades it. Asking an
// engine for it is a provider control (E40 item 04, #1287): Claude's verb and
// the reader of its answer are `main/providers/claude-context-usage.ts`, which
// has the measured contract.

/** What `sessions:contextUsage` answers, inside a success verdict's `response`. */
export interface ContextUsage {
  /** 0 to 100, whole: how full the window is, by the CLI's own count */
  percentage: number;
  /** tokens in the window now, when the CLI said */
  totalTokens: number | null;
  /** the window's size for this session's model, when the CLI said */
  maxTokens: number | null;
  /**
   * The token count at which the CLI compacts on its own, or `null` when
   * auto-compact is off or the CLI did not say. It is BELOW `maxTokens`: the
   * conversation is compacted before the window is full.
   */
  autoCompactAt: number | null;
  /**
   * The instruction files the session loaded (#1739): CLAUDE.md files, what
   * they import, auto-memory. The CLI's own list, trimmed and bounded in main
   * (`MAX_INSTRUCTION_FILES`, `MAX_INSTRUCTION_PATH`). ABSENT when the CLI gave
   * no list or an empty one, and then the meter shows no list at all.
   *
   * The paths are the CLI's strings: display data, never markup.
   */
  instructionFiles?: InstructionFile[];
  /** how many more files the CLI listed than crossed, when it listed too many */
  instructionFilesMore?: number;
}

/** One loaded instruction file, as the CLI reported it (#1739). */
export interface InstructionFile {
  /** absolute path, as the CLI spelled it */
  path: string;
  /**
   * Where it comes from, in the CLI's own word: `User`, `Project`, `Local`,
   * `Managed`, `AutoMem` as measured on 2.1.337. The schema says only
   * "string", so an unknown word is kept, not dropped. Empty when it said none.
   */
  type: string;
  /** roughly how many tokens it takes, or null when the CLI gave no usable count */
  tokens: number | null;
}

/** at most this many instruction files cross IPC; the rest are counted */
export const MAX_INSTRUCTION_FILES = 50;
/** a path longer than this is dropped (the CLI's own schema caps at 4096) */
export const MAX_INSTRUCTION_PATH = 4096;
/** a scope word longer than this is not a scope */
export const MAX_INSTRUCTION_TYPE = 32;

/** from here the meter stops being plain: worth a look, and Compact is beside it */
export const CONTEXT_FILLING_AT = 60;
/** from here it is nearly full */
export const CONTEXT_NEARLY_FULL_AT = 80;

export type ContextLevel = 'normal' | 'filling' | 'nearly-full';

/**
 * Which of the three states a fill is in.
 *
 * The owner's numbers (#715): act at about 60, and 80 is nearly full. The
 * level picks the meter's emphasis; the NUMBER is the signal, so the three are
 * told apart without colour.
 */
export function contextLevel(percentage: number): ContextLevel {
  if (percentage >= CONTEXT_NEARLY_FULL_AT) return 'nearly-full';
  if (percentage >= CONTEXT_FILLING_AT) return 'filling';
  return 'normal';
}
