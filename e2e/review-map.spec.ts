// The Review map tab (issue 1116, DESIGN §5.36) — the spike's done-when, end to
// end: a real multi-folder change in a real repository renders as the tree,
// and a click on a function opens the Changes tab at that file, scrolled to the
// change.
//
// THE WHOLE PIPE: real git → real main → `git.status` and `git.fileVersions`
// over the real IPC → a real Web Worker running Monaco's line diff and the
// Babel parser → the tree. Nothing is stubbed; the provider is the fake one only
// because no conversation is needed.
//
// WHY THE FIXTURE PADS `math.ts` TO 120 LINES. "Opens at the hunk" is only
// proved when the hunk would be OFF screen without the scroll: Monaco renders
// the viewport's lines and no others, so the changed line being drawn at all is
// the proof that the Changes tab opened where the map said.
import { test, expect, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, onTestDisplay, registerTempDir } from './fixtures/app';

const NL = String.fromCharCode(10);
const PAD = Array.from({ length: 100 }, (_, i) => `export function pad${i}(): number { return ${i}; }`);

const MATH_BEFORE = [
  "import { log } from './log';",
  ...PAD,
  'export function sub(a: number, b: number): number {',
  '  const r = a - b;',
  '  return r;',
  '}',
  'export function mul(a: number, b: number): number {',
  '  return a * b;',
  '}',
  '',
].join(NL);

const MATH_AFTER = [
  "import { log, warn } from './log';",
  ...PAD,
  'export function sub(a: number, b: number): number {',
  '  const RESULT_E2E_SUB = a - b;',
  '  return RESULT_E2E_SUB;',
  '}',
  'export const div = (a: number, b: number): number => a / b;',
  '',
].join(NL);

function write(dir: string, rel: string, text: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

/**
 * A repository with one commit and an uncommitted change across three folders:
 * a modified script (one function changed, one removed, one added, an import
 * edited), a deleted script, a new script, and a modified Markdown file.
 */
function changedRepo(dirty: boolean): string {
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-rmap-')));
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore', windowsHide: true });
  };
  git('init', '-b', 'main');
  git('config', 'user.email', 'e2e@switchboard.test');
  git('config', 'user.name', 'switchboard e2e');
  git('config', 'commit.gpgsign', 'false');
  write(dir, 'src/lib/math.ts', MATH_BEFORE);
  write(dir, 'src/lib/old.ts', ['export function gone(): void {}', ''].join(NL));
  write(dir, 'docs/guide.md', ['# Guide', '', 'One.', ''].join(NL));
  git('add', '.');
  // the global hooks path is neutralised: a developer machine's commit-msg hook
  // must not run against the fixture (history-tab.spec.ts has the story)
  git('-c', 'core.hooksPath=', 'commit', '-m', 'fixture');
  if (dirty) {
    write(dir, 'src/lib/math.ts', MATH_AFTER);
    fs.rmSync(path.join(dir, 'src/lib/old.ts'));
    write(dir, 'src/ui/fresh.tsx', ['export function Fresh() {', '  return <div />;', '}', ''].join(NL));
    write(dir, 'docs/guide.md', ['# Guide', '', 'One.', 'Two.', ''].join(NL));
  }
  return dir;
}

const mapTab = (w: Page) => w.locator('[data-testid="view-tabs"] [data-vtab="review-map"]').first();
const box = (w: Page, node: string) => w.locator(`[data-testid="rmap-box"][data-node="${node}"]`);

test.describe('the Review map tab (issue 1116)', () => {
  let a: LaunchedApp | undefined;

  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function boot(folder: string): Promise<Page> {
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await a.app.evaluate(
      ({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]?.setBounds(b),
      onTestDisplay(a, { x: 20, y: 20, width: 1400, height: 950 })
    );
    await expect(mapTab(w)).toBeVisible({ timeout: 25_000 });
    return w;
  }

  test('a clean folder: the tab is shown, greyed, and says why', async () => {
    const w = await boot(changedRepo(false));
    await expect(mapTab(w)).toHaveText('Review map');
    await expect(mapTab(w)).toHaveAttribute('aria-disabled', 'true');
    await expect(mapTab(w)).toHaveAttribute('title', /Nothing to map yet/);
  });

  test('⚠️ a real change renders as the tree, and a function opens the Changes tab at its hunk', async () => {
    const w = await boot(changedRepo(true));
    // enabled once the card's own git poll has counted the change
    await expect(mapTab(w)).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
    await mapTab(w).click();
    await expect(mapTab(w)).toHaveAttribute('aria-selected', 'true');

    // THE TREE: change → folders → files → functions, each saying its kind
    await expect(box(w, 'change')).toBeVisible({ timeout: 20_000 });
    await expect(w.getByTestId('rmap-summary')).toHaveText('4 files in 3 folders, 5 functions');
    for (const g of ['docs', 'src/lib', 'src/ui']) await expect(box(w, `group:${g}`)).toBeVisible();
    const kinds: Record<string, string> = {
      'file:docs/guide.md': 'modified',
      'file:src/lib/math.ts': 'modified',
      'file:src/lib/old.ts': 'removed',
      'file:src/ui/fresh.tsx': 'added',
      'fn:src/lib/math.ts#sub': 'modified',
      'fn:src/lib/math.ts#mul': 'removed',
      'fn:src/lib/math.ts#div': 'added',
      'fn:src/lib/old.ts#gone': 'removed',
      'fn:src/ui/fresh.tsx#Fresh': 'added',
    };
    for (const [node, kind] of Object.entries(kinds)) {
      await expect(box(w, node)).toHaveAttribute('data-kind', kind);
      await expect(box(w, node)).toContainText(kind);
    }
    // the import edit is outside every function, and still has a box to open
    await expect(box(w, 'other:src/lib/math.ts')).toBeVisible();
    // Markdown stops at the file: no function level under it
    await expect(w.locator('[data-testid="rmap-box"][data-node^="fn:docs/"]')).toHaveCount(0);
    // the 100 untouched pad functions are NOT on the map
    await expect(w.locator('[data-testid="rmap-box"][data-node^="fn:src/lib/math.ts#pad"]')).toHaveCount(0);

    // FOLDING: a folder folds to a count and back
    const toggle = box(w, 'group:src/lib').locator('.rmap-toggle');
    await toggle.click();
    await expect(box(w, 'file:src/lib/math.ts')).toHaveCount(0);
    await toggle.click();
    await expect(box(w, 'file:src/lib/math.ts')).toBeVisible();

    // THE CLICK-THROUGH: `sub` changed at line 103, far below the first screen
    await box(w, 'fn:src/lib/math.ts#sub').locator('button.rmap-open').click();
    const changes = w.locator('[data-testid="view-tabs"] [data-vtab="diff"]').first();
    await expect(changes).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
    // the file is the one selected in the list…
    await expect(w.locator('[aria-current="true"]', { hasText: 'math.ts' }).first()).toBeVisible({
      timeout: 15_000,
    });
    // …and the changed line is DRAWN, which Monaco only does for lines in view
    const modified = w.locator('.monaco-diff-editor .editor.modified');
    await expect(modified.locator('.view-line', { hasText: 'RESULT_E2E_SUB' }).first()).toBeVisible({
      timeout: 15_000,
    });
    // and the top of the file is not: the view really scrolled
    await expect(modified.locator('.view-line', { hasText: 'warn' })).toHaveCount(0);
  });
});
