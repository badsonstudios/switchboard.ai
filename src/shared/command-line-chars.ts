// What a person may type into a command line this app launches (#1291, issue
// 1651). One place, because two features take arguments from a person: custom
// ACP AIs (`main/ai-catalog/custom-ais.ts`) and the extra Claude options
// (`shared/claude-extra-args.ts`).
//
// The stream transport launches through `launchSpec`, which lets libuv build
// the command line: correct for argv the app writes, and a command-injection
// hole for argv a person typed when the program is a `.cmd` shim (on Windows
// PATH holds `claude.cmd`, so the line goes through cmd.exe first;
// `main/transport/win-cmd.ts` has the measurements). So these characters are
// refused, on every platform, with the reason, rather than mangled at spawn.

/** A control character (NUL to US, and DEL). Nothing typed may contain one. */
export const CONTROL_CHAR = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`
);

/** cmd.exe's metacharacters (`win-cmd.ts` `escapeForCmd`), refused everywhere.
 *  Parentheses too, in a command: `cmd /c` drops the quotes round a path
 *  that holds one (`C:/Program Files (x86)/…`) and the launch breaks. */
export const CMD_META = /[()%!^"<>&|]/;

/** The same set, as the sentence the manual and the refusals print. */
export const CMD_META_LIST = '( ) % ! ^ " < > & |';
