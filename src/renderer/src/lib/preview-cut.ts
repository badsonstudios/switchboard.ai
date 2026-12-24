// What does the preview of a held request NOT show? (issue 2195)
//
// The approval bar names it above its buttons. On its own card a request has
// the conversation over it, where the whole call can be read; the strip in a PM
// session has not even that.
//
// It answers for `ApprovalPreview` and `ToolInputPreview`, branch by branch and
// in their order. THE RULE IS THAT A FIELD IS NAMED, unless this file knows that
// it is shown or that it changes nothing about what is done. So a field nobody
// here has heard of is named, and so is one inside an entry of `edits`.
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { approvalDiff } from './approval-diff';
import { FIELD_CLIP, fieldText, headingKey } from './permission-batches';

/** How much of one field `ToolInputPreview` shows. */
export const PREVIEW_MAX_CHARS = 1500;
/** How many changes of a `MultiEdit` it shows, when there is no diff. */
export const PREVIEW_MAX_EDITS = 4;

/** Beside a command, these change nothing about what it does. */
const ABOUT_A_COMMAND = ['description', 'timeout'];
/** What a field says when it is not set. Any other value of it is named. */
const NOT_SET: Readonly<Record<string, unknown>> = {
  replace_all: false,
  run_in_background: false,
  dangerouslyDisableSandbox: false,
  edit_mode: 'replace',
};

type Input = Record<string, unknown>;

const unshown = (input: Input, shown: readonly string[]): string[] =>
  Object.keys(input).filter((k) => !shown.includes(k) && !(k in NOT_SET && input[k] === NOT_SET[k]));

/** The names of the fields that are cut, or not there at all. Each once. */
export function previewLeavesOut(tool: string, input: Input, withDiff: boolean): string[] {
  if (tool === EXIT_PLAN_MODE_TOOL && typeof input.plan === 'string' && input.plan.trim()) {
    // Where the CLI saved it changes nothing. What it would allow does, unless it is nothing.
    const none = Array.isArray(input.allowedPrompts) && input.allowedPrompts.length === 0;
    return unshown(input, ['plan', 'planFilePath', ...(none ? ['allowedPrompts'] : [])]);
  }
  // the bar's heading has this one, but a command only as far as it fits
  const heading = headingKey(input);
  const named = heading === null || heading === 'command' ? [] : [heading];
  const cut = (...fields: string[]): string[] =>
    fields.filter((k) => {
      const text = input[k];
      return typeof text === 'string' && text.length > PREVIEW_MAX_CHARS;
    });
  const all = (...lists: string[][]): string[] => [...new Set(lists.flat())];

  const diff = withDiff ? approvalDiff(input) : null;
  if (diff) {
    const sides =
      diff.kind === 'multi-edit' ? ['edits'] : diff.kind === 'edit' ? ['old_string', 'new_string'] : ['content'];
    return all(
      diff.withheld || diff.unreadable > 0 ? sides : [],
      diff.kind === 'multi-edit' ? insideEdits(input.edits) : [],
      unshown(input, [...named, ...sides])
    );
  }
  if (typeof input.command === 'string') {
    return all(cut('command'), unshown(input, [...named, 'command', ...ABOUT_A_COMMAND]));
  }
  if (Array.isArray(input.edits) && input.edits.some(isEdit)) {
    const { edits } = input;
    const whole =
      edits.length <= PREVIEW_MAX_EDITS &&
      edits.every((e) => isEdit(e) && Math.max(e.old_string.length, e.new_string.length) <= PREVIEW_MAX_CHARS);
    return all(whole ? [] : ['edits'], insideEdits(edits), unshown(input, [...named, 'edits']));
  }
  const shown =
    typeof input.old_string === 'string' && typeof input.new_string === 'string'
      ? ['old_string', 'new_string']
      : typeof input.content === 'string'
        ? ['content']
        : typeof input.new_source === 'string'
          ? ['new_source', 'cell_id']
          : null;
  if (shown) return all(cut(...shown), unshown(input, [...named, ...shown]));
  // the dump has every field, each cut on its own
  return Object.keys(input).filter((k) => !named.includes(k) && fieldText(input[k]).length > FIELD_CLIP);
}

/** What an entry of `edits` says beside its two texts: `replace_all` changes every match. */
const insideEdits = (edits: unknown): string[] =>
  Array.isArray(edits) ? edits.filter(isEdit).flatMap((e) => unshown(e, ['old_string', 'new_string'])) : [];

function isEdit(e: unknown): e is Input & { old_string: string; new_string: string } {
  const x = e as Input | null;
  return !!x && typeof x === 'object' && typeof x.old_string === 'string' && typeof x.new_string === 'string';
}
