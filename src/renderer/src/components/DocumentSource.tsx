// The editor panel's source body: Monaco, syntax-highlighted (P2-E16-02, §5.30;
// E43 step 2, §5.37).
//
// READ-ONLY IS THE PANEL'S DECISION, not this file's: `readOnly` arrives as a
// prop so the one flag that says it also reaches the status bar.
//
// SEPARATE FILE, loaded lazily by the viewer, for a reason that is not bundle
// size (Monaco is already in the bundle for DiffPane): it keeps the ~4 MB of
// editor out of the viewer's unit tests, which run in jsdom and only care about
// the header, the dispatch and the rendered body.
//
// The entry point is `edcore.main` for the reason DiffPane's header explains at
// length — the bare `monaco-editor` entry registers rich language services that
// demand their own workers and throw against the single plain worker below.
import React, { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';
import '../lib/monaco-languages';
// The single worker, assigned on import so it is in place whichever surface
// mounts first. Was declared and assigned here and in `DiffPane`, identically;
// #972 needed it a third time and moved it instead of copying it again.
import '../lib/monaco-worker';
import '../lib/monaco-selection';
import { defineDiffThemes, DIFF_THEME } from '../lib/monaco-theme';
import { EDITING } from '../lib/monaco-editing';
import { letPoppedOutEditorsType } from '../lib/monaco-popout';
import { whenReadOnlyRefuses } from '../lib/monaco-refused-key';
import type { FindableEditor } from '../lib/monaco-find';
import type { EditBuffer } from '../lib/edit-buffer';
import type { EditorCursor } from './EditorStatusBar';

export interface DocumentSourceProps {
  text: string;
  /**
   * The file being edited (E43 step 5), when it can be. The text model is then
   * the BUFFER's: this shows it, and leaves it alone on the way out, so unsaved
   * text and its undo history outlive the editor. `text` is only for display
   * decisions then. Fixed for the life of this component; the parent keys on it.
   */
  buffer?: EditBuffer;
  /** a Monaco language id, from `detectLanguage` */
  language: string;
  readOnly: boolean;
  colorScheme: 'light' | 'dark';
  /** where this document was last left, so the mode toggle round-trips */
  initialScrollTop?: number;
  /** reported on every scroll, so the parent can hand it back on remount */
  onScrollTop?: (top: number) => void;
  /**
   * The editor, as it is built and again (as `null`) as it is disposed (#533).
   *
   * The viewer's find provider needs it — §5.31 delegates the SOURCE body's
   * find to Monaco's own widget rather than reimplementing it — and the viewer
   * cannot reach in and take it: this component is lazily imported precisely so
   * the ~4 MB of editor stays out of the viewer's jsdom unit tests. So the
   * editor is handed UP, structurally typed (`lib/monaco-find`), and the parent
   * never imports monaco to hold it.
   */
  onEditor?: (editor: FindableEditor | null) => void;
  /** a key that would have changed the text of a buffer that is read-only for now (step 6c) */
  onRefusedKey?: () => void;
  /** where the cursor is and how the file is indented; null as the editor goes */
  onCursor?: (cursor: EditorCursor | null) => void;
  /**
   * Put this line in view and the cursor on it (#1384 — the diff panel's Open
   * file), at `column` when one was named (#1795 — a compiler's
   * `Program.cs(12,25)` in a reply). `seq` makes a second request for the SAME
   * line a new request; each is applied once, after the text it refers to is in.
   */
  revealLine?: { line: number; column?: number; seq: number } | null;
  /**
   * Told once a reveal has been applied, so the parent can DROP it. The
   * parent holds the request, not this component: a Rendered/Source toggle
   * unmounts this, and a remount must not apply the same old line a second
   * time over the reader's remembered scroll (found in review).
   */
  onRevealed?: (seq: number) => void;
}

export default function DocumentSource(props: DocumentSourceProps): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  // Read inside effects that must not re-run when only the callback identity
  // changes — a parent that passes an inline arrow would otherwise rebuild the
  // editor on every render, which is the bug DiffPane's header warns about.
  const onScroll = useRef(props.onScrollTop);
  onScroll.current = props.onScrollTop;
  const onEditor = useRef(props.onEditor);
  onEditor.current = props.onEditor;
  const onCursor = useRef(props.onCursor);
  onCursor.current = props.onCursor;
  const onRefusedKey = useRef(props.onRefusedKey);
  onRefusedKey.current = props.onRefusedKey;
  const initialTop = useRef(props.initialScrollTop ?? 0);
  const readOnly = useRef(props.readOnly);
  /** the text the read-only model was made from */
  const shownText = useRef<string | null>(null);
  const buffer = useRef(props.buffer).current;

  const reportCursor = useRef((): void => {
    const at = editorRef.current?.getPosition();
    const options = editorRef.current?.getModel()?.getOptions();
    if (!at || !options) return;
    onCursor.current?.({
      line: at.lineNumber,
      column: at.column,
      insertSpaces: options.insertSpaces,
      tabSize: options.tabSize,
    });
  });

  useEffect(() => {
    if (!hostRef.current) return;
    defineDiffThemes(monaco.editor);
    if (buffer) letPoppedOutEditorsType();
    const editor = monaco.editor.create(hostRef.current, {
      // no model until the effect below brings the file's: a default empty one
      // would pass for a document already on screen, and the remembered scroll
      // would never be applied
      model: null,
      readOnly: readOnly.current,
      // A read-only editor still shows a caret and lets you select, which is
      // what makes copy work. What it must not show is the "cannot edit in a
      // read-only editor" tooltip on every keystroke.
      readOnlyMessage: { value: '' },
      automaticLayout: true,
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      wordWrap: 'off',
      theme: DIFF_THEME[props.colorScheme],
      ...(buffer ? EDITING : {}),
    });
    editorRef.current = editor;
    onEditor.current?.(editor);
    const subs = [
      editor.onDidScrollChange((e) => onScroll.current?.(e.scrollTop)),
      editor.onDidChangeCursorPosition(() => reportCursor.current()),
      whenReadOnlyRefuses(editor, () => onRefusedKey.current?.()),
    ];
    return () => {
      for (const s of subs) s.dispose();
      if (buffer) {
        buffer.viewState = editor.saveViewState();
        buffer.keepPlace = null;
      } else {
        editor.getModel()?.dispose();
      }
      editor.dispose();
      editorRef.current = null;
      // Hand back the null too: the mode toggle unmounts this, and a parent
      // still holding a disposed editor would delegate find into nothing.
      onEditor.current?.(null);
      onCursor.current?.(null);
    };
    // Built ONCE. Theme and content are applied by the effects below; rebuilding
    // on either would throw away the user's scroll and selection.
  }, [buffer]);

  useEffect(() => {
    monaco.editor.setTheme(DIFF_THEME[props.colorScheme]);
  }, [props.colorScheme]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly: props.readOnly });
  }, [props.readOnly]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const old = editor.getModel();
    const same = shownText.current === props.text;
    shownText.current = props.text;
    if (buffer) {
      // the text is the buffer's to change, never this effect's
      const model = buffer.modelFrom((text) => monaco.editor.createModel(text, props.language));
      if (model.getLanguageId() !== props.language) monaco.editor.setModelLanguage(model, props.language);
      if (old === model) return;
      editor.setModel(model);
      const was = buffer.viewState as monaco.editor.ICodeEditorViewState | null;
      if (was) editor.restoreViewState(was);
      else editor.setScrollTop(initialTop.current);
      // the file changed on disk and nothing here was unsaved
      buffer.keepPlace = (reload) => {
        const at = { scrollTop: editor.getScrollTop(), scrollLeft: editor.getScrollLeft() };
        const selection = editor.getSelection();
        reload();
        if (selection) editor.setSelection(selection);
        editor.setScrollPosition(at);
      };
      reportCursor.current();
      return;
    }
    if (old && same) {
      // only the language is new (issue 2096): recoloured where it is, with the
      // reader's place, selection and folds
      monaco.editor.setModelLanguage(old, props.language);
      return;
    }
    // WHERE THE READER IS, not where they were when this component mounted.
    // The first model install has nowhere to read from, so it takes the offset
    // the parent remembered across the mode toggle; every install after that
    // keeps the position the editor is actually at, which is what P2-E16-04's
    // "re-render on change, preserving scroll position" needs — re-applying the
    // mount-time offset would fight it on every rewrite.
    const keep = old
      ? { scrollTop: editor.getScrollTop(), scrollLeft: editor.getScrollLeft() }
      : { scrollTop: initialTop.current };
    // ...and their cursor, which a new model puts back at the top. Clamped by
    // `setSelection` to whatever the rewrite left.
    const selection = old ? editor.getSelection() : null;
    const model = monaco.editor.createModel(props.text, props.language);
    editor.setModel(model);
    old?.dispose();
    if (selection) editor.setSelection(selection);
    editor.setScrollPosition(keep);
    reportCursor.current();
  }, [buffer, props.text, props.language]);

  // AFTER the model effect above, which restores the remembered scroll on every
  // install — this one has to win the first time it applies, and only then.
  const revealed = useRef(0);
  const revealFrame = useRef<number | null>(null);
  const onRevealed = useRef(props.onRevealed);
  onRevealed.current = props.onRevealed;
  const reveal = props.revealLine;
  useEffect(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    // an empty text is the viewer still loading: wait for the real one
    if (!editor || !model || !reveal || reveal.seq === revealed.current || props.text.length === 0) return;
    revealed.current = reveal.seq;
    const line = Math.max(1, Math.min(reveal.line, model.getLineCount()));
    // a column past the line's end lands at its end, as Monaco's own Go to Line does
    const column = Math.max(1, Math.min(reveal.column ?? 1, model.getLineMaxColumn(line)));
    const apply = (): void => {
      editor.setPosition({ lineNumber: line, column });
      editor.revealLineInCenter(line);
    };
    apply();
    // ...and once more a frame later: a viewer that has just mounted has not been
    // laid out yet, and "centre" of a zero-height viewport is the top. The
    // parent is told after THAT, since telling it is what ends the request.
    //
    // NOT cancelled when the deps change — only on unmount (below). The text
    // re-reading in that frame would otherwise cancel the one call that ends the
    // request, and the parent would hold it for ever.
    const seq = reveal.seq;
    revealFrame.current = requestAnimationFrame(() => {
      revealFrame.current = null;
      if (editorRef.current !== editor) return; // disposed in between
      apply();
      onRevealed.current?.(seq);
    });
  }, [reveal, props.text, props.language]);
  useEffect(() => {
    return () => {
      if (revealFrame.current !== null) cancelAnimationFrame(revealFrame.current);
    };
  }, []);

  return <div ref={hostRef} className="doc-source" style={{ inlineSize: '100%', blockSize: '100%' }} />;
}
