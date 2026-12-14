// "Fast mode" (issue 1793): the session footer's quiet badge for a Claude
// session that has fast mode on. On a subscription, fast mode draws from usage
// credits, and with many sessions open nothing said which ones had it on.
//
// WHAT THE CLI SAYS. Claude Code's `system:init` and every turn's `result`
// carry `fast_mode_state`: `on`, `cooldown` (on, but paused for now after a
// rate limit; it resumes by itself) or `off`. Read off the PATH CLI 2.1.337
// (`spike/findings/1793-fast-mode-state.md`). It is the CLI's LIVE verdict:
// `on` only when fast mode is set AND available to this session, so a
// `fastMode: true` in settings that the CLI cannot honour still says `off`.
//
// THE RULE:
//   - `on` or `cooldown` → the badge. The CLI's own consumers treat both as
//     "fast mode is on" (the VS Code extension draws its marker for anything
//     but `off`; the CLI's remote-session reader sets fastMode for both).
//     `cooldown` gets its own sentence in the tooltip.
//   - `off` → nothing. The normal case is silent.
//   - nothing said (an older CLI, another AI, a session that has not run a
//     turn) or a word we do not know → nothing. Not knowing is not a reason
//     to show anything (the context meter's "nothing rather than a guess").
//
// IT ONLY DISPLAYS. Switchboard does not turn fast mode on or off (P7); the
// tooltip says `/fast` is how the user does it.
import type { TFunction } from 'i18next';

/** The CLI's words for "fast mode is on". */
const ON_STATES = new Set(['on', 'cooldown']);

/** Does this reported state mean "fast mode is on for this session"? */
export function fastModeOn(state: unknown): state is string {
  return typeof state === 'string' && ON_STATES.has(state.trim());
}

/** The badge's tooltip: what is on, what it costs, and how to turn it off. */
export function fastModeBadgeTooltip(t: TFunction, state: string): string {
  return [
    t('fastModeBadge.on'),
    ...(state.trim() === 'cooldown' ? [t('fastModeBadge.cooldown')] : []),
    t('fastModeBadge.footnote'),
  ].join('\n\n');
}
