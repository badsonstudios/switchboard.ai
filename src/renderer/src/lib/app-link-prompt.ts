// The question a link to another app asks (#1658), as a tiny store.
//
// A click on a `vscode://…` link in a reply arrives in the feed's click
// handler, far from the root of the app where dialogs live, and possibly in a
// popped-out window. So the handler does not draw anything: it puts the
// question HERE, with the document the link was in, and awaits the answer.
// `AppLinkPromptHost` (mounted once at the root) draws the prompt into that
// document and answers it.
//
// ONE QUESTION AT A TIME. A second ask while one is open (a double click that
// got past the scrim, say) answers the FIRST with Cancel and shows the second:
// the newest click is the one the user is looking at, and no answer may be
// applied to a link the prompt is no longer showing.

/** What the user chose. */
export type AppLinkPromptAnswer = 'once' | 'always' | 'cancel';

export interface AppLinkAsk {
  readonly id: number;
  /** the exact string that will be opened, and the one shown */
  readonly url: string;
  /** its kind, lower case: what "Always" remembers */
  readonly scheme: string;
  /** the window the link was clicked in; the prompt is drawn there */
  readonly doc: Document;
}

let current: (AppLinkAsk & { resolve: (a: AppLinkPromptAnswer) => void }) | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

function announce(): void {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update */
    }
  }
}

export function subscribeAppLinkAsk(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The question on screen, or null. Stable between changes (a store snapshot). */
export function getAppLinkAsk(): AppLinkAsk | null {
  return current;
}

/** Ask about one link. Resolves when the user answers (or the ask is replaced). */
export function askAboutAppLink(url: string, scheme: string, doc: Document): Promise<AppLinkPromptAnswer> {
  return new Promise((resolve) => {
    const replaced = current;
    current = { id: nextId++, url, scheme, doc, resolve };
    replaced?.resolve('cancel');
    announce();
  });
}

/** The prompt's buttons. An answer for a question that is no longer shown is ignored. */
export function answerAppLinkAsk(id: number, answer: AppLinkPromptAnswer): void {
  if (!current || current.id !== id) return;
  const { resolve } = current;
  current = null;
  announce();
  resolve(answer);
}

/** Tests only. */
export function resetAppLinkAskForTest(): void {
  current?.resolve('cancel');
  current = null;
  announce();
}
