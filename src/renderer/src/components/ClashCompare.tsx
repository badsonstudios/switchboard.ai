// Compare and merge (E43 step 6b, issue 2107, §5.37): the version on disk beside
// the text being edited, with a choice for every difference.
//
// THE RIGHT SIDE IS THE FILE BEING EDITED, NOT A COPY OF IT. It is the buffer's own
// model, so typing, Undo, the dot on the tab, popping out and the questions on the
// way out all work here because they work there, and leaving with half of it done
// loses nothing. Only the left side's model is made here, and only it is freed here.
//
// Loaded lazily by the viewer, for the reason `DocumentSource` is.
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';
import '../lib/monaco-languages';
import '../lib/monaco-worker';
import { TEXT_ENCODING_NAMES } from '../../../shared/text-encodings';
import { diffNavKey } from '../lib/diff-nav';
import {
  effectiveDiffLayout,
  getDiffLayout,
  setDiffLayout,
  subscribeDiffLayout,
  type DiffLayout,
} from '../lib/diff-layout';
import type { BufferState, EditBuffer, LoadedFile } from '../lib/edit-buffer';
import { BREAK, lineBreaksOf, type LineBreaks } from '../lib/line-breaks';
import { announce } from '../lib/live-region';
import { diffLines } from '../lib/merge-diff';
import {
  changedBy,
  hunkAtLine,
  isKept,
  keep,
  nextOpen,
  sameHunk,
  stillKept,
  takeTheirLines,
  type Answers,
  type ChangedBy,
  type Hunk,
} from '../lib/merge-hunks';
import { EDITING } from '../lib/monaco-editing';
import type { FindableEditor } from '../lib/monaco-find';
import { letPoppedOutEditorsType } from '../lib/monaco-popout';
import { whenReadOnlyRefuses } from '../lib/monaco-refused-key';
import { defineDiffThemes, DIFF_THEME } from '../lib/monaco-theme';
import type { EditorCursor } from './EditorStatusBar';

/**
 * Below this many CSS px, one column. Wider than the Changes tab's 400: each side
 * here is typed in or read whole, and carries two buttons over every difference.
 */
export const COMPARE_MIN_WIDTH = 560;
/** the row over each difference that holds its buttons */
const ROW_PX = 26;
/** past this many lines, nobody is told who made which change: that is two more diffs a pause */
const MAX_WHO_LINES = 5_000;

interface View {
  readonly hunks: readonly Hunk[];
  readonly answers: Answers;
  readonly by: readonly ChangedBy[] | null;
}

/**
 * Answering without leaving the text, beside Alt+F5's "next change". The toolbar's
 * buttons do the same for somebody going through the panel with Tab.
 */
function answerKey(e: { key: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): 'theirs' | 'mine' | null {
  if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return null;
  return e.key === 'F6' ? 'theirs' : e.key === 'F7' ? 'mine' : null;
}

const breaksName = (b: LineBreaks): 'mixed' | 'CRLF' | 'LF' | 'CR' =>
  b.each ? 'mixed' : b.usual === '\r\n' ? 'CRLF' : b.usual === '\n' ? 'LF' : 'CR';

export interface ClashCompareProps {
  /** fixed for the life of this component; the parent keys on it */
  buffer: EditBuffer;
  edit: BufferState;
  theirs: LoadedFile;
  language: string;
  colorScheme: 'light' | 'dark';
  onEditor: (editor: FindableEditor | null) => void;
  onCursor: (cursor: EditorCursor | null) => void;
  /** going, with the keyboard still in it */
  onLeaving: () => void;
}

export default function ClashCompare(props: ClashCompareProps): React.JSX.Element {
  const { t } = useTranslation();
  const { buffer, edit, theirs } = props;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const built = useRef<{
    editor: monaco.editor.IStandaloneDiffEditor;
    mine: monaco.editor.ITextModel;
    theirs: monaco.editor.ITextModel;
  } | null>(null);
  const now = useRef(props);
  now.current = props;

  const [view, setView] = useState<View | null>(null);
  const [at, setAt] = useState(0);
  const atNow = useRef(0);
  /** the disk moved on while this was up */
  const [again, setAgain] = useState(false);
  /** a save was asked for with something still open */
  const [asked, setAsked] = useState(false);
  /** put the difference in view once more when Monaco has made room for its lines, unless the reader has moved on */
  const revealAgain = useRef<number | null>(null);
  /** the cursor is being moved by this file, not by the reader */
  const moving = useRef(false);
  /** the version last compared with; the answers remember it while the compare is down */
  const seenHash = useRef(buffer.answers?.hash ?? theirs.version.hash);
  const rows = useRef<HTMLElement[]>([]);

  const layoutPref = useSyncExternalStore(subscribeDiffLayout, getDiffLayout);
  const [tooNarrow, setTooNarrow] = useState(false);
  const layout = effectiveDiffLayout(layoutPref, tooNarrow);

  const who = theirs.writer?.name;
  const theirName = who ? t('document.compare.theirs', { name: who }) : t('document.compare.theirsUnknown');

  // --- what differs, now -----------------------------------------------------
  const cache = useRef<{ version: number; text: string; hunks: Hunk[]; by: ChangedBy[] | null } | null>(null);
  /** The differences between the two texts as they are this moment, and which are answered. */
  const read = (): View | null => {
    const b = built.current;
    if (!b) return null;
    const { theirs: disk, edit: state } = now.current;
    const version = b.mine.getVersionId();
    const lines = disk.text.split(BREAK);
    let found = cache.current;
    if (!found || found.version !== version || found.text !== disk.text) {
      const mine = b.mine.getLinesContent();
      const hunks = diffLines(lines, mine);
      const base = buffer.loaded.text.split(BREAK);
      const say = hunks.length > 0 && !state.clash?.undone && Math.max(base.length, lines.length, mine.length) <= MAX_WHO_LINES;
      found = { version, text: disk.text, hunks, by: say ? changedBy(diffLines, base, lines, mine, hunks) : null };
      cache.current = found;
    }
    const when = { hash: disk.version.hash, version };
    buffer.answers = stillKept(found.hunks, lines, b.mine.getLinesContent(), when, buffer.answers);
    return { hunks: found.hunks, answers: buffer.answers, by: found.by };
  };
  const readNow = useRef(read);
  readNow.current = read;

  const open = view ? view.hunks.filter((h) => !isKept(view.answers, h)).length : 0;
  const place = (v: View, i: number): string =>
    t('document.compare.announce', {
      index: i + 1,
      total: v.hunks.length,
      state: t(isKept(v.answers, v.hunks[i]) ? 'document.compare.kept' : 'document.compare.open'),
    });

  /** Make difference `i` the one the toolbar is about, and bring it into view. */
  const goTo = (v: View, i: number, linesMove = false): void => {
    const b = built.current;
    const h = v.hunks[i];
    if (!b || !h) return;
    atNow.current = i;
    setAt(i);
    const line = Math.max(1, Math.min(h.mine.start, b.mine.getLineCount()));
    const mod = b.editor.getModifiedEditor();
    moving.current = true;
    mod.setPosition({ lineNumber: line, column: 1 });
    moving.current = false;
    mod.revealLineInCenterIfOutsideViewport(line, monaco.editor.ScrollType.Immediate);
    if (linesMove) revealAgain.current = line;
  };

  const step = (by: 1 | -1): void => {
    const v = read();
    if (!v || v.hunks.length === 0) return;
    const i = (Math.min(atNow.current, v.hunks.length - 1) + by + v.hunks.length) % v.hunks.length;
    setView(v);
    goTo(v, i);
    announce(place(v, i));
  };

  /** After an answer: the next difference still open, or the news that there is none. */
  const goOn = (from: number, linesMove = false): void => {
    const v = read();
    if (!v) return;
    setAgain(false);
    setView(v);
    const next = nextOpen(v.hunks, v.answers, from);
    if (next >= 0) {
      goTo(v, next, linesMove);
      announce(place(v, next));
      return;
    }
    setAsked(false);
    atNow.current = Math.max(0, Math.min(atNow.current, v.hunks.length - 1));
    setAt(atNow.current);
    announce(t('document.compare.allChosen'));
  };

  /** The reader scrolls, by wheel or by the scrollbar: not to be pulled back when Monaco is done. */
  const readerMoves = (): void => {
    revealAgain.current = null;
  };

  /** `hunk` was pressed on: is it still one of the differences? */
  const find = (v: View | null, hunk: Hunk | undefined): number => {
    // a session is writing the file: an answer now would be about a version on its way out
    if (now.current.edit.held) buffer.refuseTyping();
    const free = !now.current.edit.saving && !now.current.edit.held;
    return v && hunk && free ? v.hunks.findIndex((h) => sameHunk(h, hunk)) : -1;
  };

  const useTheirs = (picked: readonly (Hunk | undefined)[]): void => {
    const v = read();
    const b = built.current;
    const found = picked.map((h) => find(v, h)).filter((i) => i >= 0);
    if (!v || !b || found.length === 0) return setView(v);
    const lines = now.current.theirs.text.split(BREAK);
    buffer.edit(takeTheirLines(lines, b.mine.getLinesContent(), found.map((i) => v.hunks[i])));
    goOn(Math.min(...found) - 1, true);
  };

  const keepMine = (picked: readonly (Hunk | undefined)[], toggle: boolean): void => {
    const v = read();
    const b = built.current;
    const found = picked.map((h) => find(v, h)).filter((i) => i >= 0);
    if (!v || !b || found.length === 0) return setView(v);
    const hunks = found.map((i) => v.hunks[i]);
    const on = !(toggle && isKept(v.answers, hunks[0]));
    buffer.answers = keep(v.answers, now.current.theirs.text.split(BREAK), b.mine.getLinesContent(), hunks, on);
    if (on) return goOn(found[found.length - 1]);
    setView({ ...v, answers: buffer.answers });
    goTo(v, found[0]);
    announce(place({ ...v, answers: buffer.answers }, found[0]));
  };

  /** Nothing is saved over a difference nobody looked at: show the first one instead. */
  const askFirst = (v: View): void => {
    setAsked(true);
    setView(v);
    goTo(v, nextOpen(v.hunks, v.answers, -1));
    announce(t('document.compare.answerFirst'));
  };
  const save = (): void => {
    const v = read();
    if (!v || edit.saving) return;
    if (nextOpen(v.hunks, v.answers, -1) >= 0 && !edit.held) askFirst(v);
    else void buffer.save();
  };

  /** the buttons in the text are built once per drawing: they call what is true now */
  const act = useRef({ useTheirs, keepMine });
  act.current = { useTheirs, keepMine };

  // --- the editor --------------------------------------------------------------
  useEffect(() => {
    if (!hostRef.current) return;
    defineDiffThemes(monaco.editor);
    letPoppedOutEditorsType();
    const editor = monaco.editor.createDiffEditor(hostRef.current, {
      readOnly: now.current.edit.held,
      originalEditable: false,
      renderSideBySide: layout === 'side-by-side',
      // the width rule is ours, as in the Changes tab (`lib/diff-layout`)
      useInlineViewWhenSpaceIsLimited: false,
      // the two headings above it are half each
      enableSplitViewResizing: false,
      // a difference that is not shown cannot be chosen
      ignoreTrimWhitespace: false,
      // Monaco's own "put theirs back" arrow answers one side only
      renderMarginRevertIcon: false,
      renderGutterMenu: false,
      automaticLayout: true,
      minimap: { enabled: false },
      readOnlyMessage: { value: '' },
      scrollBeyondLastLine: false,
      theme: DIFF_THEME[props.colorScheme],
      ...EDITING,
    });
    const mine = buffer.modelFrom((text) => monaco.editor.createModel(text, props.language));
    const disk = monaco.editor.createModel(now.current.theirs.text, props.language);
    const mod = editor.getModifiedEditor();
    const subs = [
      whenReadOnlyRefuses(mod, () => buffer.refuseTyping()),
      // the panel can close first, and it takes the file's text with it
      mine.onWillDispose(() => editor.setModel(null)),
      editor.onDidUpdateDiff(() => {
        const v = readNow.current();
        // the same differences: the rows over them stay as they are
        setView((was) =>
          was && v && was.hunks === v.hunks && was.answers.kept.length === v.answers.kept.length ? was : v
        );
        const i = hunkAtLine(v?.hunks ?? [], mod.getPosition()?.lineNumber ?? 0);
        if (i >= 0) setAt((atNow.current = i));
        const line = revealAgain.current;
        revealAgain.current = null;
        if (line !== null) mod.revealLineInCenterIfOutsideViewport(line, monaco.editor.ScrollType.Immediate);
      }),
      mod.onDidChangeCursorPosition((e) => {
        const { insertSpaces, tabSize } = mine.getOptions();
        now.current.onCursor({ line: e.position.lineNumber, column: e.position.column, insertSpaces, tabSize });
        if (moving.current) return;
        revealAgain.current = null; // the reader has gone somewhere
        const i = hunkAtLine(cache.current?.hunks ?? [], e.position.lineNumber);
        if (i >= 0) setAt((atNow.current = i));
      }),
    ];
    editor.setModel({ original: disk, modified: mine });
    built.current = { editor, mine, theirs: disk };
    const settled = (): LoadedFile | null => {
      const v = readNow.current();
      return v && nextOpen(v.hunks, v.answers, -1) < 0 ? now.current.theirs : null;
    };
    buffer.settled = settled;
    now.current.onEditor(mod);
    return () => {
      if (buffer.settled === settled) buffer.settled = null;
      // back in the plain editor the reader is where they were here
      buffer.viewState = mod.getModel() ? mod.saveViewState() : null;
      for (const s of subs) s.dispose();
      editor.setModel(null);
      editor.dispose();
      disk.dispose();
      built.current = null;
      now.current.onEditor(null);
      now.current.onCursor(null);
    };
    // Built ONCE, for the reason `MonacoDiff` gives; the effects below own changes.
  }, [buffer]);

  useEffect(() => {
    built.current?.editor.updateOptions({ renderSideBySide: layout === 'side-by-side' });
  }, [layout]);
  useEffect(() => {
    built.current?.editor.updateOptions({ readOnly: edit.held });
  }, [edit.held]);
  const mineName = t('document.compare.mine');
  useEffect(() => {
    // Monaco takes these at any time; its types say only as the editor is made
    const names: monaco.editor.IDiffEditorConstructionOptions = {
      originalAriaLabel: theirName,
      modifiedAriaLabel: mineName,
    };
    built.current?.editor.updateOptions(names);
  }, [theirName, mineName]);
  // Another language was picked (issue 2096): both sides recoloured where they are.
  useEffect(() => {
    const b = built.current;
    for (const model of b ? [b.mine, b.theirs] : []) {
      if (model.getLanguageId() !== props.language) monaco.editor.setModelLanguage(model, props.language);
    }
  }, [buffer, props.language]);
  useEffect(() => {
    monaco.editor.setTheme(DIFF_THEME[props.colorScheme]);
  }, [props.colorScheme]);

  // The disk's side. The text being merged is not touched: only what it is
  // compared with changes, and the answers that still hold are kept.
  const { hash } = theirs.version;
  const compared = useRef<string | null>(null);
  useEffect(() => {
    const b = built.current;
    if (!b) return;
    if (compared.current !== null && compared.current !== theirs.text) b.theirs.setValue(theirs.text);
    const v = read();
    if (!v) return;
    setView(v);
    // only as it opens: later, somebody may be typing
    if (compared.current === null) goTo(v, Math.max(0, nextOpen(v.hunks, v.answers, -1)), true);
    else setAt((atNow.current = Math.max(0, Math.min(atNow.current, v.hunks.length - 1))));
    compared.current = theirs.text;
    if (seenHash.current === hash) return;
    seenHash.current = hash;
    setAsked(false);
    setAgain(true);
    // What is new may be below the edge: show the next one still open, unless the
    // cursor is in the text. Then nothing moves; the arrows and a save lead there.
    const line = b.editor.getModifiedEditor().getPosition()?.lineNumber ?? 0;
    const here = hunkAtLine(v.hunks, line);
    const next = nextOpen(v.hunks, v.answers, (here >= 0 ? here : atNow.current) - 1);
    const inText = !!hostRef.current?.contains(hostRef.current.ownerDocument.activeElement);
    if (next >= 0 && !inText) goTo(v, next, true);
    announce(`${t('document.compare.again')} ${next >= 0 && !inText ? place(v, next) : ''}`.trim());
  }, [buffer, hash, theirs.text]);

  // Ctrl+S, or "Save all" on the way out, with something still open. A save refused
  // because the file moved on has just been told so, by the effect above.
  const { problem } = edit;
  const seenProblem = useRef({ problem, hash });
  useEffect(() => {
    const was = seenProblem.current;
    seenProblem.current = { problem, hash };
    if (problem === was.problem || hash !== was.hash || problem?.reason !== 'changed') return;
    const v = read();
    if (v && nextOpen(v.hunks, v.answers, -1) >= 0) askFirst(v);
  }, [problem, hash]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    // a hidden tab measures 0, which says nothing about how wide it is
    const measure = (px: number): void => {
      if (px > 0) setTooNarrow(px < COMPARE_MIN_WIDTH);
    };
    const ro = new ResizeObserver((entries) => measure(entries[0]?.contentRect.width ?? host.clientWidth));
    ro.observe(host);
    measure(host.clientWidth);
    return () => ro.disconnect();
  }, []);

  // --- the keyboard ----------------------------------------------------------------
  // Opened from the bar, or back by itself: taken only from this panel or from
  // nowhere, never from a session somebody is typing in.
  const leaving = useRef(props.onLeaving);
  leaving.current = props.onLeaving;
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    const held = doc.activeElement;
    if (!held || held === doc.body || root.closest('.doc-viewer')?.contains(held)) root.focus();
    return () => {
      if (root.contains(root.ownerDocument.activeElement)) leaving.current();
    };
  }, []);

  // --- two buttons over every difference, in the text ---------------------------------
  useEffect(() => {
    const b = built.current;
    const host = hostRef.current;
    if (!b || !host || !view) return;
    const doc = host.ownerDocument;
    const mod = b.editor.getModifiedEditor();
    const orig = b.editor.getOriginalEditor();
    const undo: Array<() => void> = [];
    rows.current = [];
    const row = (h: Hunk, i: number): HTMLElement => {
      const node = doc.createElement('div');
      node.className = 'compare-row';
      node.dataset.testid = 'compare-row';
      const kept = isKept(view.answers, h);
      const button = (id: string, label: string, pressed: boolean, run: () => void): void => {
        const el = doc.createElement('button');
        el.type = 'button';
        el.className = 'doc-btn';
        el.dataset.testid = id;
        el.textContent = label;
        // the toolbar's are the ones for the keyboard: Tab in the text is a tab
        el.tabIndex = -1;
        if (pressed) el.setAttribute('aria-pressed', 'true');
        // it goes with this row, so the keyboard stays where it is
        el.addEventListener('mousedown', (e) => e.preventDefault());
        el.addEventListener('click', run);
        node.append(el);
      };
      button('compare-row-theirs', t('document.compare.useTheirs'), false, () => act.current.useTheirs([h]));
      button('compare-row-mine', t('document.compare.keepMine'), kept, () => act.current.keepMine([h], true));
      const by = view.by?.[i];
      if (by) {
        const note = doc.createElement('span');
        note.className = 'compare-by';
        note.textContent =
          by === 'both'
            ? t('document.compare.byBoth')
            : by === 'mine'
              ? t('document.compare.byYou')
              : who
                ? t('document.compare.byThem', { name: who })
                : t('document.compare.byDisk');
        note.title = note.textContent; // cut short in a narrow panel
        node.append(note);
      }
      return node;
    };
    // An empty zone holds the room and an overlay carries the buttons, as
    // `MonacoDiff`'s comment folds do: a zone's own DOM lies under the text and
    // cannot be pressed. The same room on both sides keeps them level.
    const make = (editor: monaco.editor.ICodeEditor, side: 'mine' | 'theirs', buttons: boolean): void => {
      const ids: string[] = [];
      const end = editor.getLayoutInfo().verticalScrollbarWidth;
      editor.changeViewZones((zones) => {
        view.hunks.forEach((h, i) => {
          const zone: monaco.editor.IViewZone = {
            afterLineNumber: h[side].start - 1,
            heightInPx: ROW_PX,
            // before the lines Monaco puts in the same place
            ordinal: 0,
            domNode: doc.createElement('div'),
          };
          if (buttons) {
            const node = row(h, i);
            rows.current.push(node);
            node.style.top = '-100000px';
            node.style.insetInlineEnd = `${end}px`;
            node.style.blockSize = `${ROW_PX}px`;
            const widget: monaco.editor.IOverlayWidget = {
              getId: () => `switchboard.compare.${i}`,
              getDomNode: () => node,
              getPosition: () => null,
            };
            editor.addOverlayWidget(widget);
            undo.push(() => editor.removeOverlayWidget(widget));
            zone.onDomNodeTop = (top) => {
              node.style.top = `${top}px`;
            };
          }
          ids.push(zones.addZone(zone));
        });
      });
      undo.push(() => editor.changeViewZones((zones) => ids.forEach((id) => zones.removeZone(id))));
    };
    make(mod, 'mine', true);
    make(orig, 'theirs', false);
    return () => {
      // at unmount the editor has gone already, with everything in it
      if (built.current === b) undo.forEach((fn) => fn());
    };
  }, [view, layout, who, t]);
  useEffect(() => {
    rows.current.forEach((node, i) => {
      node.dataset.current = String(i === at);
    });
  }, [view, at, layout, who, t]);

  // --- what cannot be shown as a difference ---------------------------------------------
  const notes: string[] = [];
  const mineBreaks = breaksName(edit.breaks);
  const theirBreaks = breaksName(lineBreaksOf(theirs.text, edit.breaks.usual));
  const breakWord = (b: typeof mineBreaks): string => t(`document.compare.breaks.${b}`);
  if (mineBreaks !== theirBreaks) {
    notes.push(t('document.compare.breaksDiffer', { mine: breakWord(mineBreaks), theirs: breakWord(theirBreaks) }));
  } else if (mineBreaks === 'mixed') notes.push(t('document.compare.breaksMixed'));
  const format = (encoding: LoadedFile['encoding'], bom: boolean): string =>
    bom && encoding === 'utf-8' ? t('document.encoding.utf8WithBom') : TEXT_ENCODING_NAMES[encoding];
  const [mineFormat, theirFormat] = [format(edit.encoding, edit.bom), format(theirs.encoding, theirs.bom)];
  if (mineFormat !== theirFormat) {
    notes.push(t('document.compare.encodingDiffers', { mine: mineFormat, theirs: theirFormat }));
  }
  const said = notes.join(' ');
  useEffect(() => {
    announce(said);
  }, [said]);

  // --- the toolbar ------------------------------------------------------------------------
  const total = view?.hunks.length ?? 0;
  const current = view?.hunks[Math.min(at, total - 1)];
  const currentKept = !!view && !!current && isKept(view.answers, current);
  const rest = (): Hunk[] => (view ? view.hunks.filter((h) => !isKept(view.answers, h)) : []);
  const button = (
    id: string,
    label: string,
    title: string,
    can: boolean,
    run: () => void,
    more: React.ButtonHTMLAttributes<HTMLButtonElement> = {}
  ): React.JSX.Element => (
    <button
      type="button"
      className="doc-btn"
      data-testid={id}
      title={title}
      // not `disabled`: the button just pressed would drop the keyboard on the page
      aria-disabled={!can || undefined}
      onClick={() => {
        if (can) run();
      }}
      {...more}
    >
      {label}
    </button>
  );
  const free = !edit.saving;

  return (
    <div
      ref={rootRef}
      className="doc-compare"
      role="region"
      aria-label={t('document.compare.region')}
      tabIndex={-1}
      data-testid="doc-compare"
      onKeyDownCapture={(e) => {
        const to = diffNavKey(e);
        const answer = answerKey(e);
        if (!to && !answer) return;
        e.preventDefault();
        e.stopPropagation();
        if (to) step(to === 'next' ? 1 : -1);
        else if (answer === 'theirs') useTheirs([current]);
        else keepMine([current], true);
      }}
    >
      <div className="compare-toolbar" role="group" aria-label={t('document.compare.region')}>
        <span className="diff-group" role="group" aria-label={t('diff.navLabel')}>
          {button('compare-prev', t('diff.prevChangeIcon'), t('diff.prevChange'), total > 0, () => step(-1), {
            'aria-label': t('diff.prevChange'),
            'aria-keyshortcuts': 'Shift+Alt+F5',
          })}
          {button('compare-next', t('diff.nextChangeIcon'), t('diff.nextChange'), total > 0, () => step(1), {
            'aria-label': t('diff.nextChange'),
            'aria-keyshortcuts': 'Alt+F5',
          })}
          <span className="diff-counter" data-testid="compare-counter">
            {total === 0
              ? t('document.compare.none')
              : t('document.compare.counter', { index: Math.min(at, total - 1) + 1, total, open })}
          </span>
        </span>
        <span className="diff-group">
          {button(
            'compare-theirs',
            t('document.compare.useTheirs'),
            t('document.compare.useTheirsTitle'),
            free && !!current,
            () => useTheirs([current]),
            { 'aria-keyshortcuts': 'Alt+F6' }
          )}
          {button(
            'compare-mine',
            t('document.compare.keepMine'),
            t('document.compare.keepMineTitle'),
            free && !!current,
            () => keepMine([current], true),
            { 'aria-pressed': currentKept, 'aria-keyshortcuts': 'Alt+F7' }
          )}
        </span>
        <span className="diff-group" role="group" aria-label={t('document.compare.rest')}>
          <span className="compare-word">{t('document.compare.rest')}</span>
          {button(
            'compare-rest-theirs',
            t('document.compare.restTheirs'),
            t('document.compare.restTheirsTitle'),
            free && open > 0,
            () => useTheirs(rest()),
            { 'aria-label': t('document.compare.restTheirsTitle') }
          )}
          {button(
            'compare-rest-mine',
            t('document.compare.restMine'),
            t('document.compare.restMineTitle'),
            free && open > 0,
            () => keepMine(rest(), false),
            { 'aria-label': t('document.compare.restMineTitle') }
          )}
        </span>
        {/* too narrow, there is one column whatever these say, and the text needs the row */}
        {tooNarrow ? null : (
          <span className="diff-group">
            {(['side-by-side', 'inline'] as const).map((mode: DiffLayout) => (
              <button
                key={mode}
                type="button"
                className="diff-btn"
                data-testid={`compare-layout-${mode}`}
                aria-pressed={layoutPref === mode}
                onClick={() => setDiffLayout(mode)}
              >
                {t(mode === 'side-by-side' ? 'diff.sideBySide' : 'diff.inline')}
              </button>
            ))}
          </span>
        )}
        <span className="diff-group">
          {button(
            'compare-save',
            t('document.compare.save'),
            open > 0 ? t('document.compare.answerFirst') : t('document.compare.saveTitle'),
            true,
            save,
            { 'aria-disabled': open > 0 || !free || undefined }
          )}
          {button('compare-close', t('document.compare.close'), t('document.compare.closeTitle'), true, () =>
            buffer.compare(false)
          )}
        </span>
      </div>
      {again || (asked && open > 0) || notes.length > 0 ? (
        <div className="compare-notes" data-testid="compare-notes">
          {asked && open > 0 ? (
            <p data-testid="compare-asked">{t('document.compare.answerFirst')}</p>
          ) : again ? (
            <p data-testid="compare-again">{t('document.compare.again')}</p>
          ) : null}
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </div>
      ) : null}
      <div className="compare-sides" data-layout={layout}>
        <span className="compare-side-theirs" data-testid="compare-side-theirs" title={theirName}>
          {theirName}
        </span>
        <span className="compare-side-mine" data-testid="compare-side-mine" title={mineName}>
          {mineName}
        </span>
      </div>
      <div ref={hostRef} className="compare-editor" onWheelCapture={readerMoves} onPointerDownCapture={readerMoves} />
    </div>
  );
}
