// What a click on a link in rendered markdown means (#527).
//
// THE BUG THIS EXISTS FOR: a reply containing a link rendered as a link, in
// link colours, with a link cursor — and clicking it did nothing at all. Two
// halves that never met. Main correctly refuses to let the top frame navigate
// away from our own origin (`will-navigate` in `main/index.ts`), so the click
// was swallowed in silence; and the feed, which is the surface that renders
// assistant prose, never added a handler to do anything else with it. The
// plumbing to open a browser had existed since P2-E16-01 (`fs:openExternal`,
// scheme-allowlisted in main) and nothing in the conversation called it.
//
// WHY IT IS A MODULE AND NOT SIX LINES IN THE COMPONENT: the decision is a
// security decision on author-supplied input, and #465's lesson is one guard,
// N surfaces. The href in a reply is written by whoever the agent was reading;
// `<a href>` survives sanitization by design (`markdown.test.tsx` pins that
// ordinary links live), so the scheme check is the only thing between a click
// and `shell.openExternal`.
//
// WHICH SURFACES USE IT, and which deliberately do not — the app has three
// rendered-markdown surfaces and they do NOT share one policy:
//
//   * THE FEED (`extensibility/feed-blocks.tsx`) — this module. Anything on
//     the app-wide allowlist goes to the browser.
//   * THE DOCUMENT VIEWER — its own, RICHER path (`document-link.ts` +
//     `document-render.ts`), because a link in a file on disk can also be a
//     relative path to another file, which the viewer navigates to itself. It
//     goes further than this module too: it strips the `href` outright, so
//     there is nothing for a middle-click or a context menu to navigate. Same
//     scheme list (`shared/link-schemes.ts`), different verbs. It DOES share
//     one thing with the feed (#1665): which code spans count as a web
//     address (`linkCodeWebAddresses`, at the bottom of this file), so the
//     two surfaces link exactly the same ones.
//   * THE UPDATE DIALOG's release notes — a DELIBERATELY NARROWER policy
//     (`update:openExternal` accepts GitHub URLs and nothing else), because
//     that text comes off the network rather than off this machine. Routing it
//     through here would widen it to any http(s) URL, which is why it keeps
//     its own handler.
//
// THE `href` STAYS IN THE DOM for the feed, unlike the viewer. A click and a
// keyboard Enter both arrive here and are both prevented; a MIDDLE-click
// arrives as `auxclick` (hence the two listeners at the call site); and the
// context menu's "open in new window" goes to main's `setWindowOpenHandler`,
// which opens http(s) externally and denies everything else. Keeping the href
// is what makes a link readable to a screen reader and hoverable at all — and
// the sanitizer has already removed the hrefs that matter (`javascript:`,
// `data:`, `file:`, `vbscript:` are all outside DOMPurify's URI regexp). We do
// not RELY on that, which is what the scheme check below is for.
//
// A LINK TO ANOTHER APP (#1658) — `vscode://…`, `obsidian://…` — is the one
// exception to "anything not on the web list is inert". It is offered only
// when it is a well-formed `scheme://` link whose scheme is not hard-denied
// (`shared/app-links.ts`), and it is asked about: main opens it without a
// question only for a kind the user already said "Always" to, and otherwise
// answers `ask`, and the prompt (`components/AppLinkPrompt`) shows the full
// link with Open / Always / Cancel. Main re-checks everything on each call.
import { isIpcRefusal } from '../../../shared/ipc/refusal';
import { isAllowedLinkUrl } from '../../../shared/link-schemes';
import { classifyLink, type AppLinkChoice } from '../../../shared/app-links';
import { askAboutAppLink, type AppLinkPromptAnswer } from './app-link-prompt';

/**
 * The bridge's opener, or undefined in a window that has no bridge.
 *
 * Looked up per click rather than captured once: the preload may not have run
 * yet when a module is first evaluated, and a window without capabilities
 * (§P2-E15-04) legitimately has nothing here. `handleMarkdownLinkClick` takes
 * it as a dependency so its tests need no `window`, and this is the one place
 * the real lookup is spelled.
 */
export function openExternalBridge(): ((url: string) => Promise<unknown>) | undefined {
  const files = (window as unknown as { switchboard?: { files?: Record<string, unknown> } })
    .switchboard?.files;
  const open = files?.openExternal;
  return typeof open === 'function' ? (open as (url: string) => Promise<unknown>).bind(files) : undefined;
}

/** The bridge's app-link opener (#1658), looked up per click like the one above. */
export function openAppLinkBridge(): ((url: string, choice?: AppLinkChoice) => Promise<unknown>) | undefined {
  const files = (window as unknown as { switchboard?: { files?: Record<string, unknown> } })
    .switchboard?.files;
  const open = files?.openAppLink;
  return typeof open === 'function'
    ? (open as (url: string, choice?: AppLinkChoice) => Promise<unknown>).bind(files)
    : undefined;
}

/** What the feed hands `handleMarkdownLinkClick`: the real bridge and the real prompt. */
export function feedLinkDeps(): MarkdownLinkDeps {
  return { openExternal: openExternalBridge(), openAppLink: openAppLinkBridge(), ask: askAboutAppLink };
}

/** What happened to a click on a rendered-markdown surface. */
export type LinkClickVerdict =
  /** not a link at all — the surface's other handlers get their turn */
  | 'ignored'
  /** an in-document `#fragment`: prevented, and nothing else (see below) */
  | 'fragment'
  /** a scheme that is not on the allowlist: prevented, logged, inert */
  | 'blocked'
  /** handed to main, which said it opened it */
  | 'opened'
  /** handed to main, which did NOT open it — or refused the call outright */
  | 'refused'
  /** a link to another app the user was asked about and said Cancel to (#1658) */
  | 'cancelled';

/** The one thing this needs from the app: the bridge, and somewhere to warn. */
export interface MarkdownLinkDeps {
  /** `window.switchboard.files.openExternal` — absent in a window without it */
  openExternal?: (url: string) => Promise<unknown>;
  /** `window.switchboard.files.openAppLink` (#1658) — absent, app links are inert */
  openAppLink?: (url: string, choice?: AppLinkChoice) => Promise<unknown>;
  /** the prompt (#1658): resolves with the user's answer; absent means Cancel */
  ask?: (url: string, scheme: string, where: Document) => Promise<AppLinkPromptAnswer>;
  /** defaults to `console.warn`, which main copies into the app log */
  warn?: (message: string) => void;
}

/** The parts of a click this needs, so a test does not have to build an Event. */
export interface MarkdownLinkEvent {
  readonly target: EventTarget | null;
  /** the mouse button, when it was a mouse event: only 0 and 1 open anything (#1658, #1936) */
  readonly button?: number;
  preventDefault(): void;
}

/** The clicked anchor's href, or null when the click was not on a link. */
function hrefFrom(target: EventTarget | null): string | null {
  const el = target as Element | null;
  const anchor = el?.closest?.('a');
  if (!anchor) return null;
  // The ATTRIBUTE, not `anchor.href`: the property resolves a relative href
  // against the renderer's own origin, which would turn `./notes.md` into an
  // `app://…/notes.md` that looks allowlisted-adjacent and is not the string
  // the author wrote. The raw attribute is what we judge.
  return anchor.getAttribute('href');
}

/**
 * Handle a click on a link inside rendered markdown.
 *
 * `preventDefault()` FIRST AND UNCONDITIONALLY for every anchor, before any
 * scheme is looked at and before the first `await`. That ordering is the
 * security property, not tidiness: a `file:` or `data:` href that reached the
 * DOM must not navigate this window while we are deciding what to do about it,
 * and an async function only runs synchronously up to its first `await`.
 * Main's `will-navigate` is the backstop, not the plan.
 *
 * A BARE `#fragment` DOES NOTHING HERE, deliberately. The conversation is not a
 * document: its blocks stream in and out, it has no heading ids to scroll to,
 * and the ids it DOES carry are the feed's own decoration protocol (#465). So
 * a `#fragment` in a reply is prevented and dropped. The document viewer, which
 * has real headings and its own handler, scrolls to them instead — the two
 * behaviours differ because the two surfaces do.
 *
 * Returns the verdict for tests and for a caller that wants to know; every
 * outcome that is not "opened" also leaves a line in the renderer console,
 * which main copies into the app log next to its own refusal line.
 */
export async function handleMarkdownLinkClick(
  e: MarkdownLinkEvent,
  deps: MarkdownLinkDeps
): Promise<LinkClickVerdict> {
  const href = hrefFrom(e.target);
  if (href === null) return 'ignored';
  e.preventDefault();
  // Only the left button (a click) and the middle one open a link. Chromium
  // sends `auxclick` for EVERY other button too — the right one, measured
  // (#1936: mousedown, mouseup, auxclick, contextmenu, each with button 2), and
  // the back/forward side buttons — and a right-click is for the context menu,
  // not the browser. A keyboard Enter has no button and still opens.
  if (e.button !== undefined && e.button !== 0 && e.button !== 1) return 'ignored';

  const url = href.trim();
  if (url.startsWith('#')) return 'fragment';
  if (!isAllowedLinkUrl(url)) {
    // the RAW attribute, not the trimmed one: what is shown and opened is
    // exactly what was written (the classifier refuses any whitespace)
    const app = classifyLink(href);
    // (a right-click never gets here: it was turned away above, and must not
    // put a question on screen)
    if (app.kind === 'app') return openAppLink(href, app.scheme, e.target, deps);
    warn(deps, `[links] refused a link that is not http(s), mailto, or a link to another app: ${clip(url)}`);
    return 'blocked';
  }

  const result = await deps.openExternal?.(url);
  // #440: a REFUSAL IS TRUTHY. `fs:openExternal` answers `true`/`false`, but a
  // caller without the capability gets an `IpcRefusal` OBJECT instead, and a
  // window with no bridge at all gets `undefined` — so `if (result)` would read
  // "you were not allowed to do that" as "done". Only `true` is done.
  if (result === true) return 'opened';
  warn(
    deps,
    isIpcRefusal(result)
      ? `[links] opening a link was refused by the broker (${result.reason}) — nothing happened`
      : `[links] main did not open the link — nothing happened (the reason is in the app log)`
  );
  return 'refused';
}

/**
 * A link to another app (#1658). Main first: it opens a kind the user already
 * allowed and answers `ask` for any other. Then the prompt, in the window the
 * link was clicked in, and main again with the answer. Nothing here opens
 * anything: every path to the OS is main's, and main re-checks the hard-deny
 * list on each one.
 */
async function openAppLink(
  url: string,
  scheme: string,
  target: EventTarget | null,
  deps: MarkdownLinkDeps
): Promise<LinkClickVerdict> {
  const first = await deps.openAppLink?.(url);
  if (first === 'opened') return 'opened';
  if (first !== 'ask') {
    warn(deps, refusedLine(first));
    return 'refused';
  }
  // `ownerDocument`, not `document`: a popped-out card is a second document
  // and the question belongs in the window the click was in
  const where = (target as Node | null)?.ownerDocument ?? document;
  const answer = (await deps.ask?.(url, scheme, where)) ?? 'cancel';
  if (answer === 'cancel') return 'cancelled';
  const second = await deps.openAppLink?.(url, answer);
  if (second === 'opened') return 'opened';
  warn(deps, refusedLine(second));
  return 'refused';
}

function refusedLine(result: unknown): string {
  return isIpcRefusal(result)
    ? `[links] opening a link was refused by the broker (${result.reason}) — nothing happened`
    : `[links] main did not open the link — nothing happened (the reason is in the app log)`;
}

function warn(deps: MarkdownLinkDeps, message: string): void {
  (deps.warn ?? ((m: string) => console.warn(m)))(message);
}

/** Hostile hrefs are unbounded; a log line is not the place to find that out. */
function clip(url: string): string {
  return url.length > 200 ? `${url.slice(0, 200)}…` : url;
}

// ── a web address written in code type (#1665) ─────────────────────────────
//
// An agent says "the preview is at `http://localhost:5173`" all the time, in
// code type, and that rendered as code that did nothing. These two functions
// turn exactly that — and nothing that merely CONTAINS an address — into an
// ordinary `<a href>` around the `<code>`, so that the SAME machinery answers it
// as any link in a reply: this module's click handler in the feed, and the
// viewer's `decorateLinks` (which strips the href and opens it itself).
//
// THIS TURNS TEXT THE MODEL WROTE INTO SOMETHING CLICKABLE, so it is strict,
// and each rule is a way the address could otherwise say one thing and open
// another:
//
//  - The href IS the code span's text, trimmed — never cleaned, never
//    normalised. What the reader sees is the string main is handed.
//  - The span must be ONE text node: `<code>http://a<span hidden>x</span></code>`
//    shows one address and would hold another.
//  - No whitespace inside (`curl http://…` is a command, not an address), no
//    backslash (a browser reads `http://a\b` as `http://a/b`), no control,
//    zero-width or direction-changing character (each one makes the visible
//    text lie), and no `user@` part (`http://localhost:3000@evil.test` reads
//    as localhost to a skimming eye and goes to evil.test).
//  - Sentence punctuation on the end (`.` `,` `;` `:` `!` `?` and quotes)
//    means NOT linked. Inside code type it is part of what was written, so we
//    would have to guess which address was meant — and stripping it would
//    open something other than what is shown. A closing `)` or `]` is kept
//    when it is balanced (`…/wiki/Foo_(bar)`), refused when it is not.
//  - The scheme is http or https, spelled out at the front, and the address
//    must ALSO pass the app-wide allowlist. Narrower than that list on
//    purpose: `mailto:` is on it, and is not what this feature is for.
//
// Main re-checks every string it is handed (`fs:openExternal`); this is what
// decides what to OFFER, not the guard.

/** Longer than this, a code span is not an address somebody is pointing you at. */
const MAX_WEB_ADDRESS_CHARS = 2048;

/** Characters that make an address's visible text differ from the string it is. */
function hasInvisibleOrControl(s: string): boolean {
  for (const ch of s) {
    const n = ch.codePointAt(0) ?? 0;
    if (n <= 0x20 || (n >= 0x7f && n <= 0xa0)) return true; // controls, space, NBSP
    if (n === 0xad || n === 0x34f || n === 0x61c || n === 0x180e) return true; // soft hyphen, joiners, marks
    if (n >= 0x2000 && n <= 0x200f) return true; // spaces, zero-width, LRM/RLM
    if (n >= 0x2028 && n <= 0x202f) return true; // separators, bidi embeddings/overrides
    if (n >= 0x205f && n <= 0x206f) return true; // word joiner, bidi isolates
    if (n === 0x3000 || n === 0xfeff) return true;
    if (n >= 0xfe00 && n <= 0xfe0f) return true; // variation selectors
    if (n >= 0xfff0 && n <= 0xffff) return true; // specials
    if (n === 0x115f || n === 0x1160 || n === 0x3164 || n === 0xffa0) return true; // Hangul fillers
    if (n >= 0x180b && n <= 0x180f) return true; // Mongolian selectors (dropped by the URL parser)
    if (n === 0x2800) return true; // braille blank
    if (n >= 0x1bca0 && n <= 0x1bca3) return true; // shorthand format controls
    if (n >= 0xe0000 && n <= 0xe0fff) return true; // tags, variation selectors supplement
  }
  return false;
}

/** Built from its code point: a backslash in a source string is easy to lose. */
const BACKSLASH = String.fromCharCode(0x5c);

const count = (s: string, c: string): number => s.split(c).length - 1;

/**
 * The web address a code span holds, or null when it is not exactly one.
 *
 * Takes the TEXT, so a table of cases needs no DOM; `codeWebAddress` below is
 * the DOM half (the one-text-node rule).
 */
export function webAddressFromCodeText(raw: string): string | null {
  const s = raw.trim();
  if (s.length === 0 || s.length > MAX_WEB_ADDRESS_CHARS) return null;
  // `http://` or `https://`, then a host character — not `/`, not `\`
  if (!/^https?:\/\/[^/\\?#]/i.test(s)) return null;
  if (hasInvisibleOrControl(s) || s.includes(BACKSLASH)) return null;
  if (/[.,;:!?'"`]$/.test(s)) return null;
  if (s.endsWith(')') && count(s, ')') > count(s, '(')) return null;
  if (s.endsWith(']') && count(s, ']') > count(s, '[')) return null;
  if (!isAllowedLinkUrl(s)) return null;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  // THE HOST AS WRITTEN IS PLAIN ASCII: an allow-list, where the check above
  // is a deny-list. A look-alike letter from another alphabet, or a character
  // the URL parser silently drops, would otherwise read as one site and go to
  // another. An international domain in code type stays code; the path after
  // it may still hold any visible character.
  const authority = s.slice(s.indexOf('//') + 2).split(/[/?#]/, 1)[0];
  if (![...authority].every((c) => c.charCodeAt(0) > 0x20 && c.charCodeAt(0) < 0x7f)) return null;
  return s;
}

/** The address a `<code>` element holds, when it holds exactly one and nothing else. */
export function codeWebAddress(code: Element): string | null {
  const only = code.childNodes.length === 1 ? code.firstChild : null;
  // 3 = Node.TEXT_NODE, spelled as the number: across a popout's document (or
  // an inert template's) the global's constants are someone else's
  if (!only || only.nodeType !== 3) return null;
  return webAddressFromCodeText(only.nodeValue ?? '');
}

/**
 * Wrap every inline code span that is exactly one web address in `<a href>`,
 * and answer the anchors made, so a surface can mark them as its own.
 *
 * Inline code only: a fence (`<pre>`) is code someone is reading and copying,
 * and a link in it would get in the way of selecting it. Code already inside a
 * link or a control is that link's or that control's. Elements are made by the
 * code span's OWN document — the inert template the passes run on, or a
 * popped-out window's — never the module's `document`.
 */
export function linkCodeWebAddresses(root: ParentNode): HTMLAnchorElement[] {
  const made: HTMLAnchorElement[] = [];
  for (const code of [...root.querySelectorAll('code')]) {
    if (code.parentElement?.nodeName === 'PRE') continue;
    if (code.closest('pre, a, button, [role="link"], .doc-image-chip, .feed-page-shot')) continue;
    // A code span from markdown carries no attributes at all. One that does was
    // written as HTML, and its `title` would win the hover over ours (saying
    // "Open https://good.test" over an address that is not that), its `dir` or
    // `lang` could reorder what is shown. So it stays code. A `dir` further up
    // the tree reorders the text the same way.
    if (code.attributes.length > 0 || code.closest('[dir]')) continue;
    const href = codeWebAddress(code);
    if (href === null || !code.ownerDocument) continue;
    const a = code.ownerDocument.createElement('a');
    a.setAttribute('href', href);
    code.replaceWith(a);
    a.append(code);
    made.push(a);
  }
  return made;
}
