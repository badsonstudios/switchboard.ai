// Which fields of a tool call change nothing about what it does (issues 2195, 2397).
//
// The approval bar names every field it does not show, and a notification has
// no Allow button beside one it does not show. Both leave out the ones here, and
// nothing else: a field that is not on this list matters.

/** Beside a command, these change nothing about what it does. */
export const ABOUT_A_COMMAND: readonly string[] = ['description', 'timeout'];

/** What a field says when it is not set. Any other value of it matters. */
export const NOT_SET: Readonly<Record<string, unknown>> = {
  replace_all: false,
  run_in_background: false,
  dangerouslyDisableSandbox: false,
  edit_mode: 'replace',
};

export const isNotSet = (field: string, value: unknown): boolean =>
  Object.hasOwn(NOT_SET, field) && NOT_SET[field] === value;
