// Types for monaco's `edcore.main` entry point (#191).
//
// monaco-editor ships declarations for two entries only — the package root
// (`editor.main.d.ts`, the editor PLUS the four rich language services) and
// `editor.api.d.ts` (the API surface alone). `edcore.main.js` — the core
// editor with no languages, which is the entry this app deliberately uses so
// those services never load — has no `.d.ts` beside it, so TypeScript cannot
// resolve the import at all.
//
// Its runtime exports are exactly `editor.api2.js`'s, which is what
// `editor.api.d.ts` describes: the same `editor`/`languages` namespaces, the
// same `Environment`, minus the css/html/json/typescript service namespaces we
// are not importing and must not use. Re-exporting `editor.api` is therefore
// not an approximation — it is the honest shape, and it is narrower than the
// package root's in exactly the right place.
declare module 'monaco-editor/esm/vs/editor/edcore.main' {
  // `.js` on purpose: monaco's package `exports` map is a literal `"./*":
  // "./*"`, so an extensionless specifier substitutes to a path that is not on
  // disk and resolves to nothing — quietly, as an empty module rather than an
  // error. With the extension it substitutes to `editor.api.js`, which TS then
  // pairs with `editor.api.d.ts`.
  export * from 'monaco-editor/esm/vs/editor/editor.api.js';
}

// Monaco's own line-diff computer (issue 1652) — the algorithm the diff editor
// runs in its worker, called directly so "Hide comment-only changes" classifies
// exactly the hunks the editor draws. No `.d.ts` ships beside it; this is the
// part of `linesDiffComputer.d.ts`'s shape that `lib/line-diff.ts` reads, and
// nothing more.
declare module 'monaco-editor/esm/vs/editor/common/diff/linesDiffComputers.js' {
  interface LineRangeLike {
    readonly startLineNumber: number;
    readonly endLineNumberExclusive: number;
  }
  interface LineRangeMappingLike {
    readonly original: LineRangeLike;
    readonly modified: LineRangeLike;
  }
  interface LinesDiffLike {
    readonly changes: readonly LineRangeMappingLike[];
    readonly hitTimeout: boolean;
  }
  interface LinesDiffComputerLike {
    computeDiff(
      originalLines: string[],
      modifiedLines: string[],
      options: { ignoreTrimWhitespace: boolean; maxComputationTimeMs: number; computeMoves: boolean }
    ): LinesDiffLike;
  }
  export const linesDiffComputers: {
    getDefault(): LinesDiffComputerLike;
  };
}

// Where Monaco reports what it did not expect: by default it throws in a timer.
// `lib/line-diff.ts` swaps the handler for the length of one diff.
declare module 'monaco-editor/esm/vs/base/common/errors.js' {
  export const errorHandler: { unexpectedErrorHandler: (error: unknown) => void };
}

// The hidden text box Monaco takes keys through. `lib/monaco-popout.ts` changes
// how it decides it is focused; this is the part of it that file touches.
declare module 'monaco-editor/esm/vs/editor/browser/controller/editContext/textArea/textAreaEditContextInput.js' {
  export class TextAreaWrapper {
    constructor(actual: HTMLTextAreaElement);
    hasFocus(): boolean;
  }
}
