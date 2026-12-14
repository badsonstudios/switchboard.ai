// "Billing an API key" (issue 1920): the session footer's quiet badge for a
// session that is NOT running on the user's Claude subscription.
//
// WHAT THE CLI SAYS. Claude Code's `system:init.apiKeySource` names where the
// credential for its API requests came from. Read off the PATH CLI 2.1.337
// (`spike/findings/1920-api-key-source.md`): `none` on a Claude login, else
// one of `ANTHROPIC_API_KEY` (the environment variable, or a key handed over
// by file descriptor), `apiKeyHelper` (the settings' helper command) or
// `/login managed key` (a Console key /login saved). Five more words are in
// its schema as legacy members it says it never sends.
//
// THE RULE, and why it is this way round:
//   - `none` → nothing. The normal case is silent.
//   - nothing said (an older CLI, another AI, a session that has not run a
//     turn) → nothing. Not knowing is not a warning.
//   - any other word → the badge. The CLI's own schema says every value but
//     `none` is a key in use, so a word we do not know still means one is
//     billing; it gets the generic "an API key" wording with the CLI's word
//     beside it. Hiding it would be the quiet failure this exists to end.
//
// IT ONLY DISPLAYS. Switchboard does not unset anything or restart anything
// (P7); the tooltip says how the user does it.
import * as React from 'react';
import type { TFunction } from 'i18next';
import { uiGet, uiSet } from './ui-state';

/** The CLI's word for "no API key: the subscription login". */
export const SUBSCRIPTION_SOURCE = 'none';

/** The sources the CLI sends today, each with its own wording. */
const KNOWN: Record<string, string> = {
  ANTHROPIC_API_KEY: 'envVar',
  apiKeyHelper: 'helper',
  '/login managed key': 'consoleLogin',
};

/**
 * Does this reported source mean "billing an API key"? `null`, `undefined`,
 * a non-string, empty, and `none` all say no.
 */
export function billsApiKey(source: unknown): source is string {
  if (typeof source !== 'string') return false;
  const s = source.trim();
  return s !== '' && s !== SUBSCRIPTION_SOURCE;
}

/** The i18n key suffix for a source: its own, or `other` for one we do not know. */
export function apiKeySourceKind(source: string): string {
  return KNOWN[source.trim()] ?? 'other';
}

/**
 * The badge's tooltip: where the key came from, what that means, how to get
 * back on the subscription. The CLI's own word is always in it, so a user can
 * search for it or tell us what it said.
 */
export function apiKeyBadgeTooltip(t: TFunction, source: string): string {
  const kind = apiKeySourceKind(source);
  return [
    t(`apiKeyBadge.from.${kind}`, { source: source.trim() }),
    t(`apiKeyBadge.fix.${kind}`),
    t('apiKeyBadge.footnote'),
  ].join('\n\n');
}

// ── the escape hatch: Settings ▸ Sessions ▸ API key billing badge ───────────
//
// Shown unless the user turns it off. A ui-blob key of its own; a stored value
// that is not exactly `false` reads as shown, so a bad write cannot hide a
// warning the user never asked to hide.

/** the ui-blob key */
export const API_KEY_BADGE_KEY = 'apiKeyBadge';

/** Settings' `data-settings-item` for the switch */
export const API_KEY_BADGE_ITEM = 'api-key-badge';

let shown = true;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read the stored choice, once the ui blob has loaded (App calls this). */
export function initApiKeyBadge(): void {
  shown = uiGet<unknown>(API_KEY_BADGE_KEY, true) !== false;
  emit();
}

/** Is the badge shown at all right now? */
export function getApiKeyBadgeShown(): boolean {
  return shown;
}

/** Settings ▸ Sessions. */
export function setApiKeyBadgeShown(next: boolean): void {
  if (next === shown) return;
  shown = next;
  uiSet(API_KEY_BADGE_KEY, next);
  emit();
}

/** React binding. */
export function useApiKeyBadgeShown(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => shown,
    () => true
  );
}

/** Tests only. */
export function resetApiKeyBadgeForTests(next = true): void {
  shown = next;
  emit();
}
