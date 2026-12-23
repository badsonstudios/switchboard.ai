// @vitest-environment jsdom
// `findCommentOnlyHunks` on Monaco's real line diff and its real TypeScript grammar
// (issue 2123).
import { describe, expect, it } from 'vitest';
import { hunkSize, planCommentFolds } from './comment-only';
import { LEFT_OUT, leftOut, randomPairs } from './line-diff.samples';

// what Monaco asks of a browser and jsdom has not got; it reads both while loading
window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined })) as never;
globalThis.CSS ??= { escape: (s: string) => s } as never;

const monaco = await import('monaco-editor/esm/vs/editor/edcore.main');
await import('monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js');
const { findCommentOnlyHunks } = await import('./comment-only-monaco');
// the grammar loads at its first use: here, and not on the first test's clock
await monaco.editor.colorize('', 'typescript', {});

const find = (o: string[], m: string[], ignoreWhitespace: boolean) =>
  findCommentOnlyHunks(o.join('\n'), m.join('\n'), 'typescript', ignoreWhitespace);
/** for texts whose only comments are `//` */
const isCode = (line: string): boolean => line.trim() !== '' && !line.trim().startsWith('//');

/** what must hold of any answer, going by the texts alone */
async function check(o: string[], m: string[]): Promise<void> {
  for (const ignore of [false, true]) {
    const answer = await find(o, m, ignore);
    if (answer === null) continue; // folds nothing, tags nothing
    const folded = answer.hunks.filter((_h, i) => answer.commentOnly[i]);
    const hidden = folded.flatMap((h) => [
      ...o.slice(h.originalStart - 1, h.originalEnd - 1),
      ...m.slice(h.modifiedStart - 1, h.modifiedEnd - 1),
    ]);
    const codeChanged = JSON.stringify(o.filter(isCode)) !== JSON.stringify(m.filter(isCode));
    expect({
      o,
      m,
      ignore,
      left: leftOut(o, m, answer.hunks, ignore),
      hiddenCode: hidden.filter(isCode),
      wronglyTagged: answer.wholeFile && codeChanged,
    }).toEqual({ o, m, ignore, left: [], hiddenCode: [], wronglyTagged: false });
  }
}

describe('no real change is called comment-only', () => {
  it.each(LEFT_OUT)('beside blank lines, where Monaco leaves a line out: %s', (_name, o, m) => check(o, m));

  it('whatever the two texts are', async () => {
    for (const [o, m] of randomPairs(3000)) await check(o, m);
  });
});

it('a comment and a blank line added at the end: one fold, of those two lines, and nothing left showing', async () => {
  const [o, m] = [['// b', '    ', ''], ['// b', '    ', '  ', '// b', '']];
  const answer = (await find(o, m, false))!;
  expect(answer).toMatchObject({ commentOnly: [true], wholeFile: true });
  expect(answer.hunks.map(hunkSize)).toEqual([2]);
  expect(planCommentFolds(o, m, answer.hunks, answer.commentOnly, new Set()).displayOriginal).toEqual(m);
});

describe('where Monaco leaves a line out, a file of comment changes still folds and has its tag', () => {
  // before, the two sides did not pair up: nothing folded with whitespace counted,
  // and no tag either way, because the tag is always judged with it counted
  it.each([
    ['a `//` line', ['x();', 'y();', '    ', '// a', ''], ['x();', 'y();', '']],
    ['a block comment on one line', ['x();', 'y();', '    ', '/* a */', ''], ['x();', 'y();', '']],
    ['a block comment over three', ['x();', 'y();', '    ', '/*', ' * a', ' */', ''], ['x();', 'y();', '']],
  ])('%s removed with the blank line above it', async (_name, o, m) => {
    for (const ignore of [false, true]) {
      const answer = await find(o, m, ignore);
      expect(answer).toMatchObject({ commentOnly: [true], wholeFile: true });
      expect(answer!.hunks.map(hunkSize)).toEqual([o.length - m.length]);
      const plan = planCommentFolds(o, m, answer!.hunks, answer!.commentOnly, new Set());
      expect(plan.displayOriginal).toEqual(m);
    }
  });

  it('but not when taking the comment marks away brings code back', async () => {
    const [o, m] = [['x();', '/*', 'y();', '*/', '    ', ''], ['x();', 'y();', '']];
    for (const ignore of [false, true]) {
      const answer = await find(o, m, ignore);
      expect(answer?.wholeFile ?? false).toBe(false);
      expect(answer?.commentOnly.includes(true) ?? false).toBe(false);
    }
  });
});
