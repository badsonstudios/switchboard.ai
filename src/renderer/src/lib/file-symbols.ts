// Which small coloured symbol a file wears (E43 step 3, DESIGN §5.37).
//
// "Your mix": a short text symbol per file type, with no box behind it, beside
// a folder icon that follows the theme (`components/TreeIcons.tsx`). The tree,
// the editor tabs and quick-open all draw it through `components/FileSymbol.tsx`.
//
// A SET IS DATA, so another icon style can ship later as a choice: a second
// `FileSymbolSet` handed to the component, and nothing in the tree changes.
//
// THE COLOUR IS A TOKEN NAME AND NEVER A VALUE (§5.20). Each theme gives the
// inks its own values, deeper on a light one, and `tokens.drift.test.ts` holds
// every one to 4.5:1 on every surface a symbol is drawn on, because a symbol is
// text. The symbol is decoration all the same: the file's name is always beside
// it and carries the extension, so nothing here is said by colour alone.
import { baseName, extensionOf } from './document-kind';

export interface FileSymbol {
  /** which type this is, for tests and for whoever styles one later */
  readonly type: string;
  /** what is drawn: one to three characters */
  readonly symbol: string;
  /** the themeable token that colours it */
  readonly ink: string;
}

export interface FileSymbolSet {
  /** lower-case extension, no dot → symbol */
  readonly byExtension: ReadonlyMap<string, FileSymbol>;
  /** whole lower-case file name → symbol; asked first */
  readonly byName: ReadonlyMap<string, FileSymbol>;
  /** what every other file wears */
  readonly other: FileSymbol;
}

const s = (type: string, symbol: string): FileSymbol => ({ type, symbol, ink: `--file-${type}-ink` });

/** [symbol, the extensions that wear it, the whole names that wear it] */
const MIX: ReadonlyArray<readonly [FileSymbol, readonly string[], (readonly string[])?]> = [
  [s('csharp', 'C#'), ['cs', 'csx']],
  [s('python', 'py'), ['py', 'pyi', 'pyw']],
  [s('powershell', '>_'), ['ps1', 'psm1', 'psd1']],
  [s('html', '<>'), ['html', 'htm']],
  [s('css', '#'), ['css', 'scss', 'less']],
  [s('json', '{}'), ['json', 'jsonc', 'jsonl', 'ndjson', 'webmanifest']],
  [s('markdown', 'M'), ['md', 'markdown', 'mdown', 'mkd', 'mdx']],
  [s('pdf', 'PDF'), ['pdf']],
  [s('csv', 'csv'), ['csv', 'tsv', 'tab']],
  [
    s('image', 'img'),
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'icns', 'tif', 'tiff', 'avif', 'svg'],
  ],
  // named files: a dotfile has no extension, so `.gitignore` cannot be one
  [s('git', 'git'), [], ['.gitignore', '.gitattributes', '.gitmodules', '.gitkeep']],
];

export const YOUR_MIX: FileSymbolSet = {
  byExtension: new Map(MIX.flatMap(([symbol, exts]) => exts.map((e) => [e, symbol] as const))),
  byName: new Map(MIX.flatMap(([symbol, , names]) => (names ?? []).map((n) => [n, symbol] as const))),
  other: s('other', '•'),
};

/** The symbol for a file name or a path. Never throws; an unknown type is `other`. */
export function fileSymbolFor(file: string, set: FileSymbolSet = YOUR_MIX): FileSymbol {
  return (
    set.byName.get(baseName(file).toLowerCase()) ?? set.byExtension.get(extensionOf(file)) ?? set.other
  );
}
