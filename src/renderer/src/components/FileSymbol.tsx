// A file's coloured type symbol (E43 step 3, DESIGN §5.37): `C#`, `{}`, `PDF`…
//
// IT DOES NOT KNOW WHERE IT LIVES: a file name in, one fixed-width mark out, no
// margin of its own. The Explorer's rows, editor tabs and quick-open draw it.
// Which symbol and which colour is `lib/file-symbols.ts`'s answer.
import React from 'react';
import { fileSymbolFor, type FileSymbolSet } from '../lib/file-symbols';

/** px. Wide enough for the three-letter symbols, so names line up under each other. */
export const FILE_SYMBOL_WIDTH = 20;

export function FileSymbol(props: {
  /** a file name or a whole path */
  name: string;
  /** another icon set; the app's own when absent */
  set?: FileSymbolSet;
}): React.JSX.Element {
  const { type, symbol, ink } = fileSymbolFor(props.name, props.set);
  return (
    <span
      // decoration: the name beside it already says what the file is (§5.32)
      aria-hidden
      data-file-symbol={type}
      style={{
        display: 'inline-flex',
        justifyContent: 'center',
        flex: '0 0 auto',
        inlineSize: FILE_SYMBOL_WIDTH,
        fontFamily: 'var(--font-mono)',
        fontSize: 10.5,
        fontWeight: 700,
        letterSpacing: -0.5,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        userSelect: 'none',
        color: `var(${ink})`,
      }}
    >
      {symbol}
    </span>
  );
}
