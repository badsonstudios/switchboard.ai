// The viewer's source body: Monaco, read-only, syntax-highlighted
// (P2-E16-02, §5.30).
//
// READ-ONLY, PERMANENTLY. PHILOSOPHY §5 rejected a built-in editor by name
// ("Monaco stays read-only + diff-only") and §5.30 applies that precedent
// rather than deferring it: this is a document surface, and the escape hatch is
// the header's "Open externally". `readOnly` is set here, on the only editor
// this component ever builds, and there is no prop that turns it off.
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
import { defineDiffThemes, DIFF_THEME } from '../lib/monaco-theme';
import type { FindableEditor } from '../lib/monaco-find';

export interface DocumentSourceProps {
  text: string;
  /** a Monaco language id, from `classifyDocument` */
  language: string;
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
  const initialTop = useRef(props.initialScrollTop ?? 0);

  useEffect(() => {
    if (!hostRef.current) return;
    defineDiffThemes(monaco.editor);
    const editor = monaco.editor.create(hostRef.current, {
      value: '',
      readOnly: true,
      // A read-only editor still shows a caret and lets you select, which is
      // what makes copy work. What it must not show is the "cannot edit in a
      // read-only editor" tooltip on every keystroke.
      readOnlyMessage: { value: '' },
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordWrap: 'off',
      theme: DIFF_THEME[props.colorScheme],
    });
    editorRef.current = editor;
    onEditor.current?.(editor);
    const sub = editor.onDidScrollChange((e) => onScroll.current?.(e.scrollTop));
    return () => {
      sub.dispose();
      editor.getModel()?.dispose();
      editor.dispose();
      editorRef.current = null;
      // Hand back the null too: the mode toggle unmounts this, and a parent
      // still holding a disposed editor would delegate find into nothing.
      onEditor.current?.(null);
    };
    // Built ONCE. Theme and content are applied by the effects below; rebuilding
    // on either would throw away the user's scroll and selection.
  }, []);

  useEffect(() => {
    monaco.editor.setTheme(DIFF_THEME[props.colorScheme]);
  }, [props.colorScheme]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const old = editor.getModel();
    // WHERE THE READER IS, not where they were when this component mounted.
    // The first model install has nowhere to read from, so it takes the offset
    // the parent remembered across the mode toggle; every install after that
    // keeps the position the editor is actually at, which is what P2-E16-04's
    // "re-render on change, preserving scroll position" needs — re-applying the
    // mount-time offset would fight it on every rewrite.
    const keep = old ? editor.getScrollTop() : initialTop.current;
    const model = monaco.editor.createModel(props.text, props.language);
    editor.setModel(model);
    old?.dispose();
    editor.setScrollTop(keep);
  }, [props.text, props.language]);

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
