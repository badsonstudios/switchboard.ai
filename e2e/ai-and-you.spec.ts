// The AI and the user in one file, while it is happening and afterwards (E43 step
// 6c, issue 2108, §5.37): "ledger-core is editing this file", and the note that
// tells a session what the user changed.
//
// The rules have unit tests (`stream-file-edits`, `file-knowers`, `edit-buffer`,
// `edit-note`). What only the real app can show is all of it joined up: a tool call
// on the CLI's stream, the notice in the panel, Monaco taking no keys and taking
// them again, and the note in the real prompt box.
//
// The fake CLI's `!slowedit <file> <text>` is one Edit that runs until `<file>.go`
// is there, so nothing here waits for a time; `!askedit` asks for permission first.
//
// Every test runs at 1008x700, the size the Windows CI screen really gives, and in a
// short window, 1008x560.
import { test, expect, Page, Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  clickClosingItsWindow,
  closeSettings,
  launchApp,
  LaunchedApp,
  LaunchOptions,
  openSettingsTab,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const FILE = 'ledger.txt';
const LOADED = 'one\r\ntwo\r\nthree\r\n';

const treeRow = (w: Page, name: string): Locator =>
  w.locator('[data-testid^="file-tree-row-"]').filter({ hasText: name });
const tab = (w: Page, name = FILE): Locator => w.locator('.dv-tab').filter({ hasText: name });
const dot = (w: Page): Locator => tab(w).getByTestId('editor-tab-dirty');
const editor = (w: Page): Locator =>
  w
    .locator('[data-testid="document-viewer"]')
    .filter({ has: w.locator('[data-testid="doc-name"]', { hasText: FILE }) });
const lines = (pane: Locator): Locator => pane.locator('[data-testid="doc-source"] .view-lines');
const busy = (pane: Locator): Locator => pane.getByTestId('doc-session-editing');
const why = (pane: Locator): Locator => pane.getByTestId('doc-save-problem');
const note = (pane: Locator): Locator => pane.getByTestId('doc-note');
const save = (page: Page): Promise<void> => page.keyboard.press('Control+s');
const onDisk = (file: string): string => fs.readFileSync(file, 'utf8');

for (const height of [700, 560]) {
  test.describe(`the AI and the user in one file, 1008x${height} (issue 2108)`, () => {
    let a: LaunchedApp | undefined;
    test.afterEach(async () => {
      const launched = a;
      a = undefined;
      await launched?.cleanup();
    });

    interface Booted {
      w: Page;
      file: string;
      /** the card's name, which is the folder's */
      session: string;
      prompt: (text: string) => Promise<void>;
      /** let the fake's open edit finish */
      finish: () => void;
    }

    async function boot(opts: LaunchOptions = {}): Promise<Booted> {
      const folder = tempProjectFolder();
      const file = path.join(folder, FILE);
      fs.writeFileSync(file, LOADED);
      a = await launchApp({
        seedFolder: folder,
        ...opts,
        env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', ...opts.env },
      });
      const w = a.window;
      await a.app.evaluate(({ BrowserWindow }, h) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win.isMaximized()) win.unmaximize();
        win.setContentSize(1008, h);
      }, height);
      await expect(w.locator('[data-testid="view-tabs"]').first()).toBeVisible({ timeout: 25_000 });
      await w.locator('[data-activity-view="explorer"]').click();
      await expect(w.locator('[data-testid="file-tree"]')).toHaveAttribute('data-root', folder, { timeout: 15_000 });
      const session = path.basename(folder);
      const send = streamPrompter(a);
      return {
        w,
        file,
        session,
        prompt: (p) => send(session, p),
        finish: () => fs.writeFileSync(`${file}.go`, ''),
      };
    }

    async function open(w: Page): Promise<Locator> {
      await treeRow(w, FILE).first().click();
      const pane = editor(w);
      await expect(lines(pane)).toBeVisible({ timeout: 15_000 });
      return pane;
    }

    async function typeAt(page: Page, pane: Locator, text: string, typed: string): Promise<void> {
      await pane.locator('.view-line', { hasText: text }).click();
      await page.keyboard.press('Home');
      await page.keyboard.type(typed);
      await expect(lines(pane)).toContainText(typed);
    }

    const insideOf = async (pane: Locator, parts: Locator[]): Promise<void> => {
      const box = (await pane.boundingBox())!;
      for (const part of parts) {
        const b = (await part.boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(box.x - 1);
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
        expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height + 1);
      }
    };

    test('an ordinary start of the app: a file is edited and saved, with nothing switched on', async () => {
      const { w, file } = await boot();
      const pane = await open(w);
      await expect(pane.getByTestId('doc-read-only')).toHaveCount(0);
      await typeAt(w, pane, 'two', 'MINE ');
      await expect(dot(w)).toBeVisible();
      await save(w);
      await expect(dot(w)).toHaveCount(0);
      expect(onDisk(file)).toBe('one\r\nMINE two\r\nthree\r\n');
      // no session has read it: nothing to tell anybody
      await expect(note(pane)).toHaveCount(0);
    });

    test('while a session writes the file no key changes it and nothing is saved, and it says so; then it does again', async () => {
      const { w, file, session, prompt, finish } = await boot();
      const pane = await open(w);
      await typeAt(w, pane, 'two', 'MINE ');
      await prompt(`!slowedit ${FILE} the AI wrote this`);
      await expect(busy(pane)).toContainText(`${session} is editing this file`, { timeout: 15_000 });
      await insideOf(pane, [busy(pane)]);

      await pane.locator('.view-line', { hasText: 'three' }).click();
      await w.keyboard.type('x');
      await expect(why(pane)).toContainText('nothing can be typed here');
      await w.keyboard.press('Control+z');
      await expect(lines(pane)).toContainText('MINE two');
      await expect(lines(pane)).not.toContainText('x');
      await save(w);
      await expect(why(pane)).toContainText('Not saved yet');
      await insideOf(pane, [why(pane)]);
      await expect(dot(w)).toBeVisible();
      expect(onDisk(file)).toBe(LOADED);

      finish();
      await expect(busy(pane)).toHaveCount(0, { timeout: 15_000 });
      await expect(why(pane)).toHaveCount(0);
      await expect(pane.getByTestId('doc-clash')).toContainText(session, { timeout: 15_000 });
      await expect(lines(pane)).toContainText('MINE two');
      await typeAt(w, pane, 'three', 'MORE ');
    });

    test('a file with nothing unsaved follows what the session wrote, and can be typed in again', async () => {
      const { w, prompt, finish } = await boot();
      const pane = await open(w);
      await prompt(`!slowedit ${FILE} the AI wrote this`);
      await expect(busy(pane)).toBeVisible({ timeout: 15_000 });
      finish();
      await expect(lines(pane)).toHaveText('the AI wrote this', { timeout: 15_000 });
      await expect(busy(pane)).toHaveCount(0);
      await typeAt(w, pane, 'the AI', 'MINE ');
    });

    test('opened, popped out and brought back in the middle of it: it is said each time', async () => {
      skipPopoutOnLinux();
      const { w, session, prompt, finish } = await boot();
      await prompt(`!slowedit ${FILE} the AI wrote this`);
      await expect(w.getByText(FILE).first()).toBeVisible();
      const pane = await open(w);
      await expect(busy(pane)).toContainText(session, { timeout: 15_000 });
      const button = pane.getByTestId('doc-popout');
      if (await button.isVisible()) await button.click();
      else {
        await pane.getByTestId('doc-more').click();
        await w.getByRole('menu', { name: 'More document options' }).getByText(/own window/i).click();
      }
      const popouts = (): Page[] => a!.app.windows().filter((p) => p.url().includes('popout.html'));
      await expect.poll(() => popouts().length, { timeout: 15_000 }).toBe(1);
      const page = popouts()[0];
      const out = editor(page);
      await expect(busy(out)).toContainText(session, { timeout: 15_000 });
      await out.locator('.view-line', { hasText: 'three' }).click();
      await page.keyboard.type('x');
      await expect(why(out)).toContainText('nothing can be typed here');
      await clickClosingItsWindow(out.getByTestId('doc-popout'));
      const back = editor(w);
      await expect(busy(back)).toContainText(session, { timeout: 15_000 });
      finish();
      await expect(busy(back)).toHaveCount(0, { timeout: 15_000 });
      await expect(lines(back)).toHaveText('the AI wrote this');
    });

    test('interrupted: the file is free again, as it was', async () => {
      const { w, file, session, prompt } = await boot();
      const pane = await open(w);
      await typeAt(w, pane, 'two', 'MINE ');
      await prompt(`!slowedit ${FILE} the AI wrote this`);
      await expect(busy(pane)).toBeVisible({ timeout: 15_000 });
      const live = await w.evaluate(async (title) => {
        const cards = (await window.switchboard.sessions.cards()) as Array<{ title: string; liveId?: string }>;
        return cards.find((c) => c.title === title)!.liveId!;
      }, session);
      await w.evaluate((id) => window.switchboard.sessions.interrupt(id), live);
      await expect(busy(pane)).toHaveCount(0, { timeout: 15_000 });
      await typeAt(w, pane, 'three', 'MORE ');
      await save(w);
      await expect(dot(w)).toHaveCount(0);
      expect(onDisk(file)).toBe('one\r\nMINE two\r\nMORE three\r\n');
    });

    test('the session ends in the middle of it: the file is free again', async () => {
      const { w, session, prompt } = await boot();
      const pane = await open(w);
      await prompt(`!slowedit ${FILE} the AI wrote this`);
      await expect(busy(pane)).toBeVisible({ timeout: 15_000 });
      await w.evaluate(async (title) => {
        const cards = (await window.switchboard.sessions.cards()) as Array<{ cardId: string; title: string }>;
        await window.switchboard.sessions.closeCard(cards.find((c) => c.title === title)!.cardId);
      }, session);
      await expect(busy(pane)).toHaveCount(0, { timeout: 15_000 });
    });

    test('a write waiting for approval locks nothing; approved, it does until it is done', async () => {
      const { w, file, prompt, finish } = await boot();
      const pane = await open(w);
      await prompt(`!askedit ${FILE} the AI wrote this`);
      await expect(w.getByRole('button', { name: 'Allow', exact: true }).first()).toBeVisible({ timeout: 15_000 });
      await typeAt(w, pane, 'two', 'MINE ');
      await expect(busy(pane)).toHaveCount(0);
      await save(w);
      await expect(dot(w)).toHaveCount(0);
      expect(onDisk(file)).toContain('MINE two');
      const allow = w.getByRole('button', { name: 'Allow', exact: true }).first();
      if (height === 560) {
        // beside the document the card has no room for a line of the change, so
        // Allow waits until it has been read (issue 2216), as a person would
        await expect(allow).toBeDisabled();
        await w.locator('[data-approval-bar] [data-approval-read-all]').click();
        const reader = w.getByTestId('approval-reader');
        await expect(reader).toContainText('the AI wrote this');
        await expect(busy(pane)).toHaveCount(0); // reading it locks nothing either
        await reader.getByRole('button', { name: 'Allow', exact: true }).click();
        await expect(reader).toHaveCount(0);
      } else await allow.click();
      await expect(busy(pane)).toBeVisible({ timeout: 15_000 });
      finish();
      await expect(busy(pane)).toHaveCount(0, { timeout: 15_000 });
      await expect(lines(pane)).toHaveText('the AI wrote this', { timeout: 15_000 });
    });

    test('after a save, the session that knows the file can be told: in its prompt box, behind what is typed', async () => {
      const { w, session, prompt, finish } = await boot();
      finish(); // the edit ends at once: this is about afterwards
      await prompt(`!slowedit ${FILE} one`);
      const pane = await open(w);
      await expect(lines(pane)).toHaveText('one', { timeout: 15_000 });
      // the card is beside the file, so the box is on screen
      const box = w.locator('[data-composer-dropzone] textarea').first();
      await box.fill('half a sentence');

      await typeAt(w, pane, 'one', 'MINE ');
      await save(w);
      await expect(note(pane)).toBeVisible({ timeout: 15_000 });
      const button = note(pane).getByRole('button', { name: `Tell ${session}` });
      await insideOf(pane, [note(pane), button, note(pane).getByTestId('doc-note-no')]);
      await button.click();
      await expect(note(pane)).toHaveCount(0);
      const said = `half a sentence\n\nI edited \`${FILE}\`: line 1. Read it again before you change it.`;
      await expect(box).toHaveValue(said);
      // the keyboard stayed with the text, and nothing was sent
      await w.keyboard.press('Home');
      await w.keyboard.type('MORE\n');
      await save(w);
      // still unsent, so it is brought up to date, and nobody is asked again
      await expect(box).toHaveValue(said.replace('line 1', 'lines 1-2'));
      await expect(note(pane)).toHaveCount(0);
      await expect(w.getByText('FAKE-REPLY')).toHaveCount(0);

      // No: it stays away
      await box.fill('');
      await lines(pane).click();
      await w.keyboard.type('AGAIN ');
      await save(w);
      await note(pane).getByTestId('doc-note-no').click();
      await w.keyboard.type('AND AGAIN ');
      await save(w);
      await expect(dot(w)).toHaveCount(0);
      await expect(note(pane)).toHaveCount(0);
    });

    test('with "send without asking" on, the note goes by itself, and only when the session is free', async () => {
      const { w, file, prompt, finish } = await boot();
      finish();
      await prompt(`!slowedit ${FILE} one`);
      const pane = await open(w);
      await expect(lines(pane)).toHaveText('one', { timeout: 15_000 });
      // the real tick box, which starts off
      const settings = await openSettingsTab(w, 'sessions');
      const tick = settings.getByLabel('Send the note without asking');
      await expect(tick).not.toBeChecked();
      await tick.check();
      await closeSettings(w);

      fs.rmSync(`${file}.go`);
      fs.writeFileSync(path.join(path.dirname(file), 'other.txt'), '');
      await prompt('!slowedit other.txt x');
      await typeAt(w, pane, 'one', 'MINE ');
      await save(w);
      await expect(note(pane)).toContainText("when it isn't busy", { timeout: 15_000 });
      await expect(w.getByText(/FAKE-REPLY: I edited/)).toHaveCount(0);
      fs.writeFileSync(path.join(path.dirname(file), 'other.txt.go'), '');
      await expect(w.getByText(/FAKE-REPLY: I edited/).first()).toBeVisible({ timeout: 30_000 });
      await expect(note(pane)).toHaveCount(0);
    });
  });
}
