// JSON as a tree, and JSON Lines as a list of them (issue 2089, DESIGN §5.37).
//
// Drawn from an index of the file's text (`lib/json-index`), so every value is on
// screen as it is written. Only the rows in view are on the page, however many
// there are.
//
// A file that is not JSON is shown as its text, with a strip above it that says
// what is wrong and where. One that WAS, and is written again half-finished while
// the tree is being read, keeps the tree: an AI that writes a file in two goes
// must not throw the reader out of it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorViewContext } from '../extensibility/contributions';
import {
  BAD,
  LINES,
  MAX_ROWS,
  OBJECT,
  STRING,
  carryOpen,
  faultOf,
  indexJson,
  indexJsonLines,
  isContainer,
  openAll,
  openAround,
  openAtFirst,
  placeOf,
  rowOf,
  sameNode,
  treeRows,
  type JsonIndex,
  type JsonProblem,
} from '../lib/json-index';
import { searchJson } from '../lib/json-find';
import { runSliced, type Work } from '../lib/sliced-work';
import { useDataFind } from '../lib/use-data-find';
import { useViewPane } from '../lib/use-view-pane';
import { DataText, MAX_SHOWN } from './DataText';

/** `.json-row`'s height, which the stylesheet has too. */
const ROW = 20;
/** Rows drawn above and below the ones in view. */
const SPARE = 10;
/** Levels past this are not moved further in. */
const MAX_INDENT = 60;
/** How long typing has to rest before the strip reads the text again. */
const TYPING_MS = 250;
/** A shut line of JSON Lines shows its beginning. */
const MAX_PREVIEW = 300;

interface Tree {
  readonly index: JsonIndex;
  readonly open: Uint8Array;
  /** the node the keyboard is on, or -1 */
  readonly active: number;
}
interface Fault {
  /** the text it is a fault in */
  readonly text: string;
  readonly problem: JsonProblem;
  readonly line: number;
  readonly column: number;
}
interface Memory {
  readonly tree: Tree;
  readonly top: number;
  readonly left: number;
}

/**
 * The text's tree, as far as it can be open where the one on screen is. That is
 * asked for again at the end: the reader may have opened something meanwhile.
 */
function* readTree(text: string, cut: boolean, lines: boolean, onScreen: () => Tree | null): Work<Tree> {
  const index = yield* lines ? indexJsonLines(text, cut) : indexJson(text, cut);
  for (;;) {
    const was = onScreen();
    if (index.problem || !was) return { index, open: openAtFirst(index), active: -1 };
    const open = yield* carryOpen(was.index, was.open, index);
    if (onScreen() !== was) continue;
    const active = was.active < 0 ? -1 : sameNode(was.index, was.active, index);
    return { index, open, active: index.kind[active] === LINES ? -1 : active };
  }
}

export function JsonView(props: { ctx: EditorViewContext; lines: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const { ctx, lines } = props;
  const { text, truncated, version, beside, memory, showSource, setStatus } = ctx;
  /** the text stops where the file does not: nothing is wrong with a last line cut in half */
  const cut = truncated || ctx.unfinished;
  const id = React.useId();

  // --- the tree -------------------------------------------------------------
  const kept = memory.value as Memory | undefined;
  const [tree, drawTree] = React.useState<Tree | null>(() =>
    kept?.tree.index.text === text && kept.tree.index.cut === cut ? kept.tree : null
  );
  const [fault, setFault] = React.useState<Fault | null>(null);
  /** the newest tree, which is not drawn yet for a moment after it is set */
  const treeNow = React.useRef(tree);
  const setTree = React.useCallback((next: Tree | null): void => {
    treeNow.current = next;
    drawTree(next);
  }, []);
  /** the reading of the file the tree is of */
  const treeVersion = React.useRef(version);
  React.useLayoutEffect(() => {
    const read = (): (() => void) => {
      const onScreen = (): Tree | null => treeNow.current ?? (memory.value as Memory | undefined)?.tree ?? null;
      if (treeNow.current?.index.text === text && treeNow.current.index.cut === cut) {
        treeVersion.current = version;
        setFault(null);
        return () => {};
      }
      return runSliced(readTree(text, cut, lines, onScreen), (next) => {
        const { problem } = next.index;
        setFault(problem ? { text, problem, ...placeOf(text, problem.at) } : null);
        if (!problem) {
          treeVersion.current = version;
          setTree(next);
        }
        // The same reading, so this is what was typed in Source, whose last
        // characters come a moment after the view: it is wanted there.
        else if (treeVersion.current === version) setTree(null);
      });
    };
    if (!beside) return read();
    let stop = (): void => {};
    const later = setTimeout(() => {
      stop = read();
    }, TYPING_MS);
    return () => {
      clearTimeout(later);
      stop();
    };
  }, [text, cut, version, lines, beside, memory, setTree]);

  // Not JSON, and no tree to keep: the text is what there is to show. The fault
  // may be one that has just been mended, with the new text not read yet.
  const toSource = fault !== null && fault.text === text && tree === null && !beside;
  React.useLayoutEffect(() => {
    if (toSource) showSource(fault?.problem.fault === 'empty' ? undefined : fault ?? undefined);
  }, [toSource, fault, showSource]);

  // --- the rows in view -----------------------------------------------------
  const noLines = lines && tree !== null && tree.index.size[0] === 0;
  const shown = tree !== null && !beside && !noLines;
  const box = React.useRef<HTMLDivElement | null>(null);
  const { pane, onScroll } = useViewPane(box, ctx.path, ctx.moved, shown);
  const [{ top, left }, setAt] = React.useState({ top: kept?.top ?? 0, left: kept?.left ?? 0 });
  const rows = React.useMemo(() => (tree ? treeRows(tree.index, tree.open) : null), [tree?.index, tree?.open]);
  const height = pane.height || 600; // not measured yet, or never (jsdom)
  const first = Math.max(0, Math.floor(top / ROW) - SPARE);
  const last = Math.min(rows?.count ?? 0, Math.ceil((top + height) / ROW) + SPARE);

  // back from Source, where it was left
  React.useLayoutEffect(() => {
    const was = memory.value as Memory | undefined;
    if (!shown || !box.current || !was) return;
    box.current.scrollTop = was.top;
    box.current.scrollLeft = was.left;
  }, [shown, memory]);
  React.useEffect(() => {
    if (tree) memory.value = { tree, top, left } satisfies Memory;
  }, [tree, top, left, memory]);

  /** the reader went to a row, so it has to be in view once it is drawn */
  const go = React.useRef(false);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!go.current || !el || !tree || !rows) return;
    go.current = false;
    const at = rowOf(rows, tree.active) * ROW;
    if (at < 0) return;
    if (at < el.scrollTop) el.scrollTop = at;
    else if (at + ROW > el.scrollTop + el.clientHeight) el.scrollTop = at + ROW - el.clientHeight;
  }, [tree, rows]);
  /** What the reader did to the tree that is drawn: nothing, once a newer one is on its way. */
  const change = (open: Uint8Array, active: number): void => {
    if (tree && treeNow.current?.index === tree.index) setTree({ index: tree.index, open, active });
  };
  const moveTo = (node: number, open = tree?.open): void => {
    if (!open) return;
    go.current = true;
    change(open, node);
  };
  const toggled = (node: number): Uint8Array | undefined => {
    if (!tree) return undefined;
    const open = tree.open.slice();
    open[node] = open[node] === 1 ? 0 : 1;
    return open;
  };

  // --- find -----------------------------------------------------------------
  const term = useDataFind({
    setFind: ctx.setFind,
    source: shown ? tree.index : null,
    search: searchJson,
    reveal: (node: number) => {
      if (tree) moveTo(node, openAround(tree.index, tree.open, node));
    },
  });

  // --- what the status bar says ---------------------------------------------
  const count = lines && tree && !beside ? tree.index.size[0] : -1;
  const bad = shown ? tree.index.bad : 0;
  React.useEffect(() => {
    if (count < 0) return;
    setStatus([
      { id: 'lines', text: t(truncated ? 'document.tree.firstLines' : 'document.tree.lines', { count }) },
      ...(bad > 0 ? [{ id: 'bad', text: t('document.tree.badLines', { count: bad }) }] : []),
    ]);
    return () => setStatus([]);
  }, [count, bad, truncated, setStatus, t]);

  const extras = React.useMemo(() => {
    if (!tree) return null;
    const { comment, trailingComma } = tree.index.extras;
    const line = (at: number): number => (at < 0 ? 0 : placeOf(tree.index.text, at).line);
    return { comment: line(comment), trailingComma: line(trailingComma) };
  }, [tree?.index]);

  // --- drawing --------------------------------------------------------------
  const said = (problem: JsonProblem): string => t(`document.tree.fault.${problem.fault}`);
  if (beside) {
    return (
      <div className="data-notice" role="status" data-testid="json-problem" data-ok={fault === null}>
        <span>
          {fault === null
            ? t('document.tree.validNow')
            : fault.problem.fault === 'empty'
              ? said(fault.problem)
              : t('document.tree.invalid', { line: fault.line, column: fault.column, what: said(fault.problem) })}
        </span>
        {fault !== null && fault.problem.fault !== 'empty' ? (
          <button type="button" className="doc-btn" onClick={() => showSource(fault)}>
            {t('document.tree.goToLine', { line: fault.line })}
          </button>
        ) : null}
      </div>
    );
  }
  if (!tree || !rows || !extras) {
    return (
      <div className="doc-body-message" role="status">
        {t('document.loading')}
      </div>
    );
  }
  const { index, open, active } = tree;
  if (noLines) {
    return (
      <div className="doc-body-message" role="status" data-testid="data-empty">
        {t('document.tree.noLines')}
      </div>
    );
  }

  const activeRow = active < 0 ? -1 : rowOf(rows, active);
  const canOpen = (n: number): boolean => isContainer(index.kind[n]) && index.size[n] > 0;
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const page = Math.max(1, Math.floor(height / ROW) - 1);
    const step = (by: number): void =>
      moveTo(rows.node[Math.max(0, Math.min(rows.count - 1, (activeRow < 0 ? (by > 0 ? -1 : 0) : activeRow) + by))]);
    switch (e.key) {
      case 'ArrowDown':
        step(1);
        break;
      case 'ArrowUp':
        step(-1);
        break;
      case 'PageDown':
        step(page);
        break;
      case 'PageUp':
        step(-page);
        break;
      case 'Home':
        moveTo(rows.node[0]);
        break;
      case 'End':
        moveTo(rows.node[rows.count - 1]);
        break;
      case 'ArrowRight':
        if (activeRow < 0) step(1);
        else if (canOpen(active)) moveTo(open[active] === 1 ? active + 1 : active, open[active] === 1 ? open : toggled(active));
        break;
      case 'ArrowLeft':
        if (activeRow < 0) break;
        if (canOpen(active) && open[active] === 1) moveTo(active, toggled(active));
        else if (rows.depth[activeRow] > 0) moveTo(index.parent[active]);
        break;
      case 'Enter':
      case ' ':
        if (activeRow >= 0 && canOpen(active)) moveTo(active, toggled(active));
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const row = (r: number): React.JSX.Element => {
    const n = rows.node[r];
    const kind = index.kind[n];
    const depth = rows.depth[r];
    const parent = index.parent[n];
    const isOpen = open[n] === 1;
    const goesOn = index.unfinished[n] === 1;
    const raw = (from: number, to: number, most = MAX_SHOWN): string => index.text.slice(from, Math.min(to, from + most + 1));
    const moreThan = (chars: number): React.ReactNode =>
      chars > MAX_SHOWN ? (
        <span className="json-count">{t('document.data.moreCharacters', { count: chars - MAX_SHOWN })}</span>
      ) : null;
    let name: React.ReactNode = null;
    if (index.keyStart[n] >= 0) {
      name = (
        <>
          <span className="json-key">
            <DataText text={raw(index.keyStart[n], index.keyEnd[n])} term={term} />
          </span>
          {moreThan(index.keyEnd[n] - index.keyStart[n])}
        </>
      );
    } else if (parent >= 0) {
      const line = index.kind[parent] === LINES;
      name = <span className="json-position">{line ? index.line[rows.position[r]] : rows.position[r]}</span>;
    }
    const colon = index.keyStart[n] >= 0 ? ': ' : ' ';
    const length = index.end[n] - index.start[n];
    let value: React.ReactNode;
    if (isContainer(kind)) {
      const size = index.size[n] === 0 && !goesOn ? '' : `${index.size[n]}${goesOn ? '+' : ''}`;
      const preview = depth === 0 && lines && !isOpen;
      value = (
        <>
          <span className="json-count">{kind === OBJECT ? `{${size}}` : `[${size}]`}</span>
          {preview ? (
            <span className="json-preview">
              <DataText text={raw(index.start[n], index.end[n], MAX_PREVIEW)} term={term} most={MAX_PREVIEW} />
            </span>
          ) : null}
        </>
      );
    } else if (kind === BAD) {
      const problem = faultOf(index, n);
      value = (
        <>
          <span className="json-fault">
            {problem ? t('document.tree.badLine', { column: problem.at - index.start[n] + 1, what: said(problem) }) : null}
          </span>
          <DataText text={raw(index.start[n], index.end[n])} term={term} />
        </>
      );
    } else {
      value = (
        <span className={kind === STRING ? 'json-string' : 'json-other'}>
          <DataText text={raw(index.start[n], index.end[n])} term={term} />
        </span>
      );
    }
    return (
      <div
        key={n}
        id={`${id}-${n}`}
        role="treeitem"
        className="json-row"
        data-testid="json-row"
        data-bad={kind === BAD || undefined}
        aria-level={depth + 1}
        aria-posinset={rows.position[r] + 1}
        aria-setsize={parent < 0 ? 1 : index.unfinished[parent] === 1 ? -1 : index.size[parent]}
        aria-selected={n === active}
        {...(canOpen(n) ? { 'aria-expanded': isOpen } : {})}
        style={{ paddingInlineStart: 4 + Math.min(depth, MAX_INDENT) * 14 }}
        onClick={(e) => {
          // the end of a drag over the text to copy it
          if (e.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) return;
          change((canOpen(n) ? toggled(n) : undefined) ?? open, n);
        }}
      >
        <span className="json-twisty" aria-hidden>
          {canOpen(n) ? t(isOpen ? 'document.tree.icon.open' : 'document.tree.icon.shut') : null}
        </span>
        {name}
        {name ? <span className="json-colon">{colon}</span> : null}
        {value}
        {isContainer(kind) ? null : moreThan(length)}
        {goesOn && !isContainer(kind) ? <span className="json-count">{t('document.data.goesOn')}</span> : null}
      </div>
    );
  };

  return (
    <div className="rich-view" data-testid="json-view">
      <div className="rich-tools" role="group" aria-label={t('document.tree.toolsLabel')}>
        <button type="button" className="doc-btn" onClick={() => change(openAll(index), active)}>
          {t('document.tree.expandAll')}
        </button>
        <button type="button" className="doc-btn" onClick={() => change(openAtFirst(index), -1)}>
          {t('document.tree.collapseAll')}
        </button>
      </div>
      {fault ? (
        <div className="data-notice" role="status" data-testid="json-problem">
          <span>
            {fault.problem.fault === 'empty'
              ? t('document.tree.staleEmpty')
              : t('document.tree.stale', { line: fault.line, column: fault.column, what: said(fault.problem) })}
          </span>
          <button type="button" className="doc-btn" onClick={() => showSource(fault)}>
            {t('document.tree.showInSource')}
          </button>
        </div>
      ) : null}
      {extras.comment > 0 || extras.trailingComma > 0 ? (
        <div className="data-notice" role="status" data-testid="json-extras">
          <span>
            {extras.comment > 0 ? t('document.tree.comments', { line: extras.comment }) : null}
            {extras.comment > 0 && extras.trailingComma > 0 ? ' ' : null}
            {extras.trailingComma > 0 ? t('document.tree.trailingComma', { line: extras.trailingComma }) : null}
          </span>
        </div>
      ) : null}
      {rows.more ? (
        <div className="data-notice" role="status" data-testid="json-more">
          <span>{t('document.tree.moreRows', { count: MAX_ROWS })}</span>
        </div>
      ) : null}
      <div
        ref={box}
        className="data-scroll json-tree"
        data-testid="json-tree"
        role="tree"
        aria-label={t('document.tree.label')}
        aria-activedescendant={activeRow >= first && activeRow < last ? `${id}-${active}` : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          onScroll();
          const { clientHeight, scrollTop, scrollLeft } = e.currentTarget;
          if (clientHeight > 0) setAt({ top: scrollTop, left: scrollLeft });
        }}
      >
        <div className="data-sheet" role="none" style={{ blockSize: rows.count * ROW }}>
          <div className="json-window" role="none" style={{ insetBlockStart: first * ROW }}>
            {Array.from({ length: Math.max(0, last - first) }, (_, i) => row(first + i))}
          </div>
        </div>
      </div>
    </div>
  );
}
