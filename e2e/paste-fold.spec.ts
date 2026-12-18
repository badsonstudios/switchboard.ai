// Issue 1661: a long paste folds into a chip in the prompt box and in the sent
// turn, and the CLI still receives the prompt word for word.
//
// What only the real app can show: that a real ClipboardEvent reaches the
// handler and the box gets the token by the browser's own edit; that the
// prompt which crosses the preload, the broker and the stream transport is the
// UNFOLDED one (the fake CLI echoes back exactly what arrived on its stdin, and
// that echo is what the conversation draws, so the text inside the sent turn's
// chip IS what the CLI received); and that the sent turn is still folded after
// a window reload, when the app has only the full text.
//
// The paste is built with Windows line breaks, as a Windows clipboard hands
// them over, so the CRLF-to-LF normalisation is part of what is proved.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { clickInFeed, launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const composer = (w: Page) => w.getByPlaceholder(/^Message .+…$/);
const prompts = (w: Page) => w.locator('.feed-prompt');

const LINES = 30;
const NL = String.fromCharCode(10);
const CRLF = String.fromCharCode(13) + NL;
const pasted = Array.from({ length: LINES }, (_v, i) => `line ${i + 1}: at Object.<anonymous> (app.js:${i + 1}:7)`);

/** Paste plain text into the prompt box through a real ClipboardEvent. */
async function pasteText(w: Page, text: string): Promise<void> {
  await w.evaluate((t) => {
    const box = document.querySelector('textarea')!;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

test.describe('a long paste folds into a chip (issue 1661)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('the box shows a chip, the sent turn folds the same paste, and the CLI got all of it', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    await composer(w).click();
    await composer(w).fill('Why does this fail? ');
    await pasteText(w, pasted.join(CRLF));

    // the box holds the token, not 30 lines; the chip under it names the paste
    const token = `[Pasted text #1 · ${LINES} lines]`;
    await expect(composer(w)).toHaveValue(`Why does this fail? ${token}`);
    await expect(w.locator('[data-composer-paste]')).toHaveCount(1);
    await expect(w.locator('[data-composer-paste]')).toContainText(`Pasted text #1 · ${LINES} lines`);

    await composer(w).press('End');
    await composer(w).pressSequentially(' thanks');
    await composer(w).press('Enter');

    // the sent turn: the typed words in view, the paste as a chip in its place
    await expect(prompts(w)).toHaveCount(1, { timeout: 30_000 });
    const turn = prompts(w).first();
    const chip = turn.locator('[data-pasted-chip]');
    await expect(chip).toHaveText(`[Pasted text · ${LINES} lines]`);
    await expect(turn).toHaveText(`Why does this fail? [Pasted text · ${LINES} lines] thanks`);
    await expect(composer(w)).toHaveValue('');

    // one click: the full text, exactly as the CLI echoed it back
    await chip.click();
    const full = turn.locator('[data-pasted-text]');
    await expect(full).toBeVisible();
    expect(await full.evaluate((el) => el.textContent)).toBe(pasted.join(NL));
    // and the whole prompt that arrived, read off the open turn: typed words,
    // then the paste, then the rest, nothing added and nothing lost
    expect(
      await turn.evaluate((el) => {
        const body = el.querySelector('[data-pasted-text]')!.textContent ?? '';
        const label = el.querySelector('[data-pasted-chip]')!.textContent ?? '';
        return (el.textContent ?? '').replace(label + body, body);
      })
    ).toBe(`Why does this fail? ${pasted.join(NL)} thanks`);

    // a window reload: the app has only the full text now, and still folds it.
    // (The harness's seeded folder opens a second, empty session on a reload;
    // the conversation is the first one, opened from the sessions list.)
    await w.reload();
    const row = w.getByRole('button', { name: /Why does this fail\?/ }).first();
    await expect(row).toBeVisible({ timeout: 25_000 });
    await row.click();
    await expect(prompts(w)).toHaveCount(1, { timeout: 25_000 });
    await expect(prompts(w).first().locator('[data-pasted-chip]')).toHaveText(`[Pasted text · ${LINES} lines]`, {
      timeout: 10_000,
    });
  });

  // The editing path as the real engine runs it: the box's own edits go in
  // through the browser's editing (jsdom has none, so only here), and a paste
  // whose text starts with "[" shares its first character with the token it
  // replaces, which is what a naive diff gets wrong.
  test('editing around chips: a paste before a chip, Expand, Backspace and Ctrl+Z', async () => {
    test.setTimeout(120_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const info = Array.from({ length: 25 }, (_v, i) => `[INFO] step ${i + 1}`).join(NL);
    const warn = Array.from({ length: 25 }, (_v, i) => `[WARN] retry ${i + 1}`).join(NL);
    const one = '[Pasted text #1 · 25 lines]';
    const two = '[Pasted text #2 · 25 lines]';

    await composer(w).click();
    await composer(w).fill('a ');
    await pasteText(w, info);
    await expect(composer(w)).toHaveValue(`a ${one}`);

    // a second paste at the very start, just before the first chip's words
    await w.evaluate(() => document.querySelector('textarea')!.setSelectionRange(0, 0));
    await w.evaluate((t) => {
      const box = document.querySelector('textarea')!;
      const dt = new DataTransfer();
      dt.setData('text/plain', t);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, warn);
    await expect(composer(w)).toHaveValue(`${two}a ${one}`);

    // Expand the first: its text, "[" and all, in its place
    await w.locator('[data-composer-paste="1"] [data-paste-expand]').click();
    await expect(composer(w)).toHaveValue(`${two}a ${info}`);

    // Backspace at the end of the second chip takes all of it; Ctrl+Z brings it back
    await w.evaluate((n) => document.querySelector('textarea')!.setSelectionRange(n, n), two.length);
    await composer(w).press('Backspace');
    await expect(composer(w)).toHaveValue(`a ${info}`);
    await composer(w).press('Control+z');
    await expect(composer(w)).toHaveValue(`${two}a ${info}`);
    await expect(w.locator('[data-composer-paste]')).toHaveCount(1);

    await composer(w).press('Enter');
    await expect(prompts(w)).toHaveCount(1, { timeout: 30_000 });
    const turn = prompts(w).first();
    await clickInFeed(turn.locator('[data-pasted-chip]'));
    expect(
      await turn.evaluate((el) => {
        const body = el.querySelector('[data-pasted-text]')!.textContent ?? '';
        const label = el.querySelector('[data-pasted-chip]')!.textContent ?? '';
        return (el.textContent ?? '').replace(label + body, body);
      })
    ).toBe(`${warn}a ${info}`);
  });
});
