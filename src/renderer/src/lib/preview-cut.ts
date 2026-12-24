// Does the preview of a held request show ALL of it? (issue 2195)
//
// On its own card a request has the conversation above it, where the whole call
// can be read. The strip in a PM session has not, so when the preview cuts
// something, or has no place for a field, the strip says so beside Allow and
// offers the session.
//
// It answers for `ApprovalPreview` and `ToolInputPreview`, branch by branch and
// in their order. A field this file has never heard of counts as not shown,
// which errs on the side of saying so.
import { EXIT_PLAN_MODE_TOOL } from '../../../shared/plan-mode';
import { approvalDiff } from './approval-diff';
import { FIELD_CLIP, fieldText, headingKey } from './permission-batches';

/** How much of one field `ToolInputPreview` shows. */
export const PREVIEW_MAX_CHARS = 1500;
/** How many changes of a `MultiEdit` it shows, when there is no diff. */
export const PREVIEW_MAX_EDITS = 4;

/** Shown by no preview and not worth a warning: they change nothing about what is done. */
const HARMLESS = ['description', 'timeout', 'run_in_background'];

export function previewIsCut(tool: string, input: Record<string, unknown>, withDiff: boolean): boolean {
  if (tool === EXIT_PLAN_MODE_TOOL && typeof input.plan === 'string' && input.plan.trim()) return false;
  // the bar's heading writes this one out, but a command only as far as it fits
  const named = headingKey(input);
  const heading = named === 'command' ? undefined : named;
  /** a field that says something, and that neither the body nor the heading has */
  const left = (shown: readonly string[]): boolean =>
    Object.entries(input).some(
      ([k, v]) =>
        !shown.includes(k) && k !== heading && !HARMLESS.includes(k) && v !== undefined && v !== null && v !== false && v !== ''
    );
  const long = (...texts: unknown[]): boolean => texts.some((x) => typeof x === 'string' && x.length > PREVIEW_MAX_CHARS);

  const diff = withDiff ? approvalDiff(input) : null;
  if (diff) return diff.withheld !== null || left(['edits', 'old_string', 'new_string', 'content']);
  if (typeof input.command === 'string') return long(input.command) || left(['command']);
  if (Array.isArray(input.edits) && input.edits.some(isEdit)) {
    const { edits } = input;
    return (
      edits.length > PREVIEW_MAX_EDITS ||
      edits.some((e) => !isEdit(e) || long(e.old_string, e.new_string)) ||
      left(['edits'])
    );
  }
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    return long(input.old_string, input.new_string) || left(['old_string', 'new_string']);
  }
  if (typeof input.content === 'string') return long(input.content) || left(['content']);
  if (typeof input.new_source === 'string') return long(input.new_source) || left(['new_source', 'cell_id']);
  // the dump names every field, each cut on its own
  return Object.entries(input).some(([k, v]) => k !== heading && fieldText(v).length > FIELD_CLIP);
}

function isEdit(e: unknown): e is { old_string: string; new_string: string } {
  const x = e as { old_string?: unknown; new_string?: unknown } | null;
  return !!x && typeof x === 'object' && typeof x.old_string === 'string' && typeof x.new_string === 'string';
}
