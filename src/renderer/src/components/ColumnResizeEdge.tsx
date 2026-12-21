// The left column's draggable edge: one element, whichever view is in it.
import React from 'react';
import type { ColumnWidth } from '../lib/use-column-width';

export function ColumnResizeEdge(props: { column: ColumnWidth; title: string }): React.JSX.Element {
  return (
    <div
      className="rail-resize"
      data-dragging={props.column.dragging}
      title={props.title}
      onPointerDown={props.column.startDrag}
      style={{
        position: 'absolute',
        insetInlineEnd: 0,
        insetBlockStart: 0,
        insetBlockEnd: 0,
        inlineSize: 4,
        zIndex: 2,
      }}
    />
  );
}
