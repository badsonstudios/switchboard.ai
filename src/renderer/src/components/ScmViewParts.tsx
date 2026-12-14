// The flat-or-folders control and the folder row, shared by the two file lists
// that offer them: the Changes tab (E24 Git v2 item 8) and an opened commit in the
// History tab (#1794).
//
// ⚠️ **MOVED HERE FROM `ScmSidebar.tsx` UNCHANGED, AND ONLY SO THERE IS ONE OF
// EACH.** The issue's rule was "reuse the Changes tab's toggle, do not write a
// second one", and a component cannot be reused from inside another component's
// file without exporting its private parts. The markup, classes and test ids the
// Changes tab draws are exactly what it drew before; History passes its own
// test-id prefix so the two lists' handles never collide.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ScmTreeFolder } from '../lib/scm-tree';
import type { ScmViewMode } from '../lib/scm-view-mode';

/**
 * ☰ / ⊟ — flat list or folder tree.
 *
 * ⚠️ **A RADIO GROUP, NOT TWO BUTTONS AND NOT A CHECKBOX.** Two buttons would
 * leave a screen reader with no way to hear which one is in force, and §5.32 rule
 * 1 is that a composite role goes on only where it is true — this is exactly one
 * of two, which is what `radiogroup` means. `aria-checked` is the state; the lit
 * background is the same fact drawn.
 */
export function ScmModeToggle(props: {
  mode: ScmViewMode;
  onChange: (mode: ScmViewMode) => void;
  /** `scm-mode` in the Changes tab, so its buttons are `scm-mode-flat` / `scm-mode-tree` */
  testIdPrefix?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const prefix = props.testIdPrefix ?? 'scm-mode';
  return (
    <span
      className="scm-mode"
      role="radiogroup"
      aria-label={t('scm.modeLabel')}
      style={{ display: 'flex', flexShrink: 0, gap: 1 }}
    >
      {(['flat', 'tree'] as const).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          className="scm-mode-btn"
          data-testid={`${prefix}-${m}`}
          aria-checked={props.mode === m}
          title={t(`scm.mode.${m}`)}
          aria-label={t(`scm.mode.${m}`)}
          onClick={() => props.onChange(m)}
          style={{
            background: props.mode === m ? 'var(--rail-row-selected)' : 'transparent',
            border: '1px solid var(--control-edge)',
            borderRadius: 3,
            color: props.mode === m ? 'var(--text)' : 'var(--muted)',
            cursor: 'pointer',
            fontSize: 10,
            lineHeight: 1,
            padding: '3px 4px',
          }}
        >
          {t(`scm.modeIcon.${m}`)}
        </button>
      ))}
    </span>
  );
}

/**
 * How far in a row at this depth sits.
 *
 * ⚠️ **CAPPED, because a tree in a 240px rail runs out of room before a monorepo
 * runs out of nesting.** Past the cap the rows stop moving right rather than
 * squeezing the filename — which is the thing design §1.2 cause 2 says must never
 * be the part that is lost. The folder row above still says where you are.
 */
const INDENT_PX = 9;
const MAX_INDENT_DEPTH = 6;
export function indentPx(depth: number | undefined): number {
  if (depth === undefined) return 0;
  return Math.min(depth, MAX_INDENT_DEPTH) * INDENT_PX;
}

/**
 * One folder, in tree mode.
 *
 * A real `<button>` with `aria-expanded`, for the reason the file row gives at
 * length: a clickable `div` means reimplementing Enter, Space, focus and the
 * announcement, and the group headings already learned that lesson.
 *
 * ⚠️ **IT CARRIES ITS COUNT, which is what makes folding it safe** — a collapsed
 * folder still says how much is hidden, so a folded tree never understates a
 * change set. And the LABEL is the compressed path, which can be several segments:
 * `src/renderer/src/components` is one row here rather than four.
 */
export function ScmFolderRow(props: { node: ScmTreeFolder; onToggle: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const node = props.node;
  return (
    <button
      type="button"
      className="scm-tree-folder"
      data-path={node.path}
      data-depth={node.depth}
      aria-expanded={node.open}
      aria-label={t('scm.folderLabel', { path: node.path, count: node.count })}
      title={node.path}
      onClick={props.onToggle}
      style={{
        display: 'flex',
        gap: 5,
        alignItems: 'center',
        inlineSize: '100%',
        background: 'transparent',
        border: 'none',
        borderRadius: 4,
        color: 'var(--text)',
        cursor: 'pointer',
        padding: '3px 4px',
        paddingInlineStart: 4 + indentPx(node.depth),
        fontSize: 10.5,
        textAlign: 'left',
        minInlineSize: 0,
      }}
    >
      <span aria-hidden="true" style={{ flexShrink: 0, color: 'var(--muted)' }}>
        {node.open ? t('scm.caretOpen') : t('scm.caretClosed')}
      </span>
      {/* The compressed path, truncated from the FRONT — the tail of
          `src/renderer/src/components` is the part that locates you, exactly as
          with a file row's directory. */}
      <span
        className="scm-tree-name"
        style={{
          flex: 1,
          minInlineSize: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          direction: 'rtl',
          textAlign: 'left',
        }}
      >
        {t('diff.pathIsolated', { path: node.label })}
      </span>
      <span
        className="scm-tree-count"
        style={{ flexShrink: 0, color: 'var(--muted)', fontFamily: 'var(--font-mono)', fontSize: 10 }}
      >
        {node.count}
      </span>
    </button>
  );
}

/** Fold or unfold one folder key — the same toggle both lists keep in component state. */
export function toggleKey(prev: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(prev);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
