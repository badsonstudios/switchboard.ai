// The tree's folder pictures (E43 step 3, DESIGN §5.37): the arrow that opens a
// folder and the folder itself, shut and open.
//
// ONE DRAWING, AND THE THEME DECIDES HOW IT LOOKS. Dark themes want a thin
// outlined folder and light themes a filled yellow one; that is two theme
// tokens, a fill and an edge, not a setting and not a branch in here. An
// outlined folder is a filled one whose fill is transparent. So a theme switch
// repaints it with everything else, in a popped-out window too, and a theme map
// can choose either look by naming two colours (`theme/tokens.ts`).
//
// Decoration, both of them: the row carries `aria-expanded` and the name.
import React from 'react';

function Glyph(props: { d: string; style: React.CSSProperties; kind: string }): React.JSX.Element {
  return (
    <svg
      aria-hidden
      data-tree-icon={props.kind}
      width={16}
      height={16}
      viewBox="0 0 16 16"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'block', flex: '0 0 auto', ...props.style }}
    >
      <path d={props.d} />
    </svg>
  );
}

export function FolderArrow(props: { open: boolean }): React.JSX.Element {
  return (
    <Glyph
      kind={props.open ? 'arrow-open' : 'arrow-closed'}
      d={props.open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'}
      style={{ fill: 'none', stroke: 'var(--muted)', strokeWidth: 1.4 }}
    />
  );
}

export function FolderIcon(props: { open: boolean }): React.JSX.Element {
  return (
    <Glyph
      kind={props.open ? 'folder-open' : 'folder-closed'}
      d={
        props.open
          ? // the back of the folder, then its front leaning out
            'M1.5 12.5V3.5h4.5l1.5 1.5h5v2M1.5 12.5l2.5-5.5h10.5l-2.5 5.5z'
          : 'M1.5 3.5h4.5l1.5 1.5h7v7.5h-13z'
      }
      style={{ fill: 'var(--tree-folder-fill)', stroke: 'var(--tree-folder-edge)', strokeWidth: 1.1 }}
    />
  );
}
