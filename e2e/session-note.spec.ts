// A session's sticky note (#1544, part 1): the card's 📝 button, the strip
// above the prompt (placement A), Enter/Esc, quick picks, × deletes, and the
// note surviving a relaunch. Unit tests pin each decision; this proves the
// whole path through main and the workspace file, in the real window.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import {
  closeSettings,
  launchApp,
  LaunchedApp,
  openSettingsTab,
  sessionStatuses,
  skipPopoutOnLinux,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const noteButton = (w: Page) => w.getByTestId('card-note');
const strip = (w: Page) => w.locator('[data-session-note]');
const noteBox = (w: Page) => w.locator('[data-note-input]');
const noteText = (w: Page) => w.locator('[data-note-text]');

test.describe('session sticky note (#1544)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('add, edit, cancel, delete, and it survives a relaunch', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const first = a;
    const w = first.window;

    // no note: no strip, and the button offers to add one
    await expect(noteButton(w)).toBeVisible({ timeout: 25_000 });
    await expect(noteButton(w)).toHaveAttribute('data-has-note', 'false');
    await expect(strip(w)).toHaveCount(0);

    // add one through a quick pick, finished by typing, saved with Enter
    await noteButton(w).click();
    await expect(noteBox(w)).toBeFocused();
    await w.locator('[data-note-pick="sessionNote.pick.waiting"]').click();
    await expect(noteBox(w)).toHaveValue('Waiting on ');
    await noteBox(w).press('End');
    await noteBox(w).pressSequentially('Tanner');
    await noteBox(w).press('Enter');
    await expect(noteText(w)).toHaveText('Waiting on Tanner');
    await expect(w.locator('[data-note-meta]')).toContainText('You');
    await expect(noteButton(w)).toHaveAttribute('data-has-note', 'true');

    // the strip sits above the composer (placement A)
    const noteBottom = await strip(w).evaluate((el) => el.getBoundingClientRect().bottom);
    const composerTop = await w
      .locator('textarea')
      .last()
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(noteBottom).toBeLessThanOrEqual(composerTop);

    // Esc cancels an edit; the session keeps running
    await noteText(w).click();
    await noteBox(w).fill('something else');
    await noteBox(w).press('Escape');
    await expect(noteText(w)).toHaveText('Waiting on Tanner');

    // the header button edits the note that is there
    await noteButton(w).click();
    await expect(noteBox(w)).toHaveValue('Waiting on Tanner');
    await noteBox(w).fill('Need a PR review');
    await noteBox(w).press('Enter');
    await expect(noteText(w)).toHaveText('Need a PR review');

    // AND IT STICKS: a relaunch, so it reached main and the workspace file
    await first.close();
    a = await launchApp({ home: first.home });
    const w2 = a.window;
    await expect(noteText(w2)).toHaveText('Need a PR review', { timeout: 25_000 });

    // × deletes it for good
    await w2.locator('[data-note-delete]').click();
    await expect(strip(w2)).toHaveCount(0);
    await expect(noteButton(w2)).toHaveAttribute('data-has-note', 'false');
  });

  test('the button works from the Changes tab, and focus comes back to it', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(noteButton(w)).toBeVisible({ timeout: 25_000 });
    await w.getByRole('tab', { name: 'Changes' }).first().click();
    await noteButton(w).click();
    // the card switches to the Session tab, where the note lives
    await expect(noteBox(w)).toBeVisible();
    await expect(noteBox(w)).toBeFocused();
    await noteBox(w).fill('from the Changes tab');
    await noteBox(w).press('Enter');
    await expect(noteText(w)).toHaveText('from the Changes tab');
    await expect(noteButton(w)).toBeFocused();
  });

  test('the placement setting moves the note; the rail marks it (part 2)', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const first = a;
    const w = first.window;
    await noteButton(w).click({ timeout: 25_000 });
    await noteBox(w).fill('Need a PR review');
    await noteBox(w).press('Enter');
    await expect(strip(w)).toHaveAttribute('data-note-placement', 'band');

    // the rail marks the session, with the note on hover
    const marker = w.locator('[data-rail-note]').first();
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute('title', 'Note: Need a PR review');

    const pick = async (p: string): Promise<void> => {
      await w.keyboard.press('Control+,');
      const dialog = w.getByRole('dialog', { name: 'Settings' });
      await expect(dialog).toBeVisible();
      await dialog.locator(`[data-note-placement-option="${p}"]`).check();
      await w.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    };

    // B: under the title bar, and still there on the Changes tab
    await pick('header');
    await expect(strip(w)).toHaveCount(1);
    await expect(strip(w)).toHaveAttribute('data-note-placement', 'line');
    await w.getByRole('tab', { name: 'Changes' }).first().click();
    await expect(strip(w)).toBeVisible();
    await w.getByRole('tab', { name: 'Session' }).first().click();

    // C: the corner sticky over the conversation
    await pick('corner');
    await expect(strip(w)).toHaveAttribute('data-note-placement', 'corner');
    await expect(strip(w)).toBeVisible();

    // D: a chip in the title bar that opens the note
    await pick('chip');
    await expect(strip(w)).toHaveCount(0);
    const chip = w.locator('[data-note-chip]');
    await expect(chip).toHaveText('Need a PR review');
    await chip.click();
    await expect(strip(w)).toHaveAttribute('data-note-placement', 'popover');
    await noteText(w).click();
    await noteBox(w).fill('Need more research');
    await noteBox(w).press('Enter');
    await expect(chip).toHaveText('Need more research');

    // the choice survives a relaunch
    await first.close();
    a = await launchApp({ home: first.home });
    await expect(a.window.locator('[data-note-chip]')).toHaveText('Need more research', { timeout: 25_000 });
  });

  test('saving empty text deletes the note', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await noteButton(w).click({ timeout: 25_000 });
    await noteBox(w).fill('temporary');
    await noteBox(w).press('Enter');
    await expect(noteText(w)).toHaveText('temporary');
    await noteText(w).click();
    await noteBox(w).fill('');
    await noteBox(w).press('Enter');
    await expect(strip(w)).toHaveCount(0);
  });
});

// The editor's Save and Cancel buttons (#1713): Enter and Esc were the only
// ways to finish. Unit tests pin the calls; this proves the clicks in the real
// window, where they sit on a narrow card, that they read on a dark picked
// colour, and that they work in a popped-out window (a second document).
test.describe('Save and Cancel buttons in the note editor (#1713)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  const save = (p: Page) => p.locator('[data-note-save]');
  const cancel = (p: Page) => p.locator('[data-note-cancel]');
  // a live session, so the row also holds "Let Claude write it": the crowded case
  const LIVE = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_NOTE_BUS: '1' };

  async function placeNotes(w: Page, p: string): Promise<void> {
    const dialog = await openSettingsTab(w, 'appearance');
    await dialog.locator(`[data-note-placement-option="${p}"]`).check();
    await closeSettings(w);
  }

  /** Save and Cancel share one line, and Save ends the row at the right */
  async function expectActionsAtRowEnd(p: Page): Promise<void> {
    await expect(save(p)).toBeVisible();
    const box = (sel: string) =>
      p.locator(sel).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, right: r.right };
      });
    const s = await box('[data-note-save]');
    const c = await box('[data-note-cancel]');
    const editor = await box('[data-note-editor]');
    // the same line: their vertical extents overlap
    expect(c.top).toBeLessThan(s.bottom);
    expect(s.top).toBeLessThan(c.bottom);
    expect(c.right).toBeLessThanOrEqual(s.right);
    expect(Math.abs(editor.right - s.right)).toBeLessThanOrEqual(2);
  }

  test('Save and Cancel finish an edit by mouse, at the right end of the row in every placement', async () => {
    a = await launchApp({ seedFolder: tempProjectFolder(), env: LIVE });
    const w = a.window;

    // Save: the note is saved and the editor closes, as with Enter
    await noteButton(w).click({ timeout: 25_000 });
    await expect(w.locator('[data-note-ask-ai]')).toBeVisible();
    await expect(save(w)).toHaveAttribute('title', 'Save (Enter)');
    await noteBox(w).fill('saved by the button');
    await save(w).click();
    await expect(noteText(w)).toHaveText('saved by the button');
    await expect(noteBox(w)).toHaveCount(0);

    // Cancel: closes without saving, as with Esc
    await noteText(w).click();
    await noteBox(w).fill('thrown away');
    await cancel(w).click();
    await expect(noteBox(w)).toHaveCount(0);
    await expect(noteText(w)).toHaveText('saved by the button');

    // every placement, the narrow ones included
    for (const p of ['prompt', 'header', 'corner', 'chip']) {
      await placeNotes(w, p);
      await noteButton(w).click();
      await expect(noteBox(w)).toBeFocused();
      await expectActionsAtRowEnd(w);
      await noteBox(w).fill(`saved in ${p}`);
      await save(w).click();
      await expect(noteBox(w)).toHaveCount(0);
      if (p === 'chip') await expect(w.locator('[data-note-chip]')).toHaveText(`saved in ${p}`);
      else await expect(noteText(w)).toHaveText(`saved in ${p}`);
    }
  });

  test('on a dark picked note colour the Save button still reads', async () => {
    a = await launchApp({ seedFolder: tempProjectFolder() });
    const w = a.window;
    await expect(noteButton(w)).toBeVisible({ timeout: 25_000 });
    const contrastOfSave = async (): Promise<number> =>
      save(w).evaluate((el) => {
        const cs = getComputedStyle(el);
        const rgb = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
        const lum = ([r, g, b]: number[]): number => {
          const ch = (v: number): number => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
        };
        const [hi, lo] = [lum(rgb(cs.backgroundColor)), lum(rgb(cs.color))].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      });
    // the theme's own mint note
    await noteButton(w).click();
    expect(await contrastOfSave()).toBeGreaterThanOrEqual(4.5);
    await noteBox(w).press('Escape');
    // a dark navy and a mid grey, picked in Settings
    for (const [colour, rgb] of [
      ['#1b2a4a', 'rgb(27, 42, 74)'],
      ['#808080', 'rgb(128, 128, 128)'],
    ]) {
      const dialog = await openSettingsTab(w, 'appearance');
      await dialog.locator('[data-note-colour="session"]').fill(colour);
      await closeSettings(w);
      await noteButton(w).click();
      // the pick took: the paper is that colour
      await expect(strip(w)).toHaveCSS('background-color', rgb);
      expect(await contrastOfSave()).toBeGreaterThanOrEqual(4.5);
      await noteBox(w).press('Escape');
    }
  });

  test('Save works in a popped-out window, from the title-bar popover', async () => {
    skipPopoutOnLinux();
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: LIVE });
    const w = a.window;
    await expect(noteButton(w)).toBeVisible({ timeout: 25_000 });
    // the popover: the placement that closes on a click elsewhere
    await placeNotes(w, 'chip');
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible();
    await w.getByTitle('Pop out into its own window').click();
    await expect.poll(() => a.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = a.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');

    await noteButton(popout).click({ timeout: 15_000 });
    await expect(noteBox(popout)).toBeFocused();
    await expectActionsAtRowEnd(popout);
    await noteBox(popout).fill('saved in the popout');
    await save(popout).click();
    await expect(noteBox(popout)).toHaveCount(0);
    await expect(popout.locator('[data-note-chip]')).toHaveText('saved in the popout');

    // and Cancel there leaves it as it was
    await noteButton(popout).click();
    await noteBox(popout).fill('not this');
    await cancel(popout).click();
    await expect(noteBox(popout)).toHaveCount(0);
    await expect(popout.locator('[data-note-chip]')).toHaveText('saved in the popout');
  });
});

// Part 3 (#1544): the session's AI writes the note through its switchboard
// tool, and "Let Claude write it" asks it to. The fake AI has no bus, so the
// spec plays the tool call through the production handler (a non-packaged
// seam), and the seam's flag tells the button the session has the tools.
test.describe('the AI writes the note (#1544 part 3)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  async function liveIdOf(app: LaunchedApp): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const cards = (await app.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        liveId?: string;
      }>;
      if (cards[0]?.liveId) return cards[0].liveId;
      await app.window.waitForTimeout(200);
    }
    throw new Error('no live session');
  }

  const aiSets = (app: LaunchedApp, liveId: string, text: string): Promise<unknown> =>
    app.app.evaluate(
      (_e, [id, t]) =>
        (globalThis as unknown as { __switchboardSetSessionNote: (i: string, t: string) => unknown }).__switchboardSetSessionNote(
          id,
          t
        ),
      [liveId, text] as const
    );

  test("an AI's note shows as the AI's, in blue, on the card and the rail; editing makes it yours", async () => {
    a = await launchApp({
      seedFolder: tempProjectFolder(),
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_NOTE_BUS: '1' },
    });
    const w = a.window;
    const liveId = await liveIdOf(a);
    await aiSets(a, liveId, 'Blocked: need your call on the retry limit');
    await expect(noteText(w)).toHaveText('Blocked: need your call on the retry limit');
    await expect(strip(w)).toHaveAttribute('data-note-by', 'ai');
    await expect(w.locator('[data-note-meta]')).toContainText('✦');
    await expect(w.locator('[data-rail-note]').first()).toHaveAttribute('data-note-by', 'ai');
    await expect(w.locator('[data-rail-note]').first()).toHaveAttribute(
      'title',
      'Note from the AI: Blocked: need your call on the retry limit'
    );
    // edit it, and it becomes the user's
    await noteText(w).click();
    await noteBox(w).fill('Decided: keep it at three');
    await noteBox(w).press('Enter');
    await expect(strip(w)).toHaveAttribute('data-note-by', 'user');
    // and the AI can clear it
    await aiSets(a, liveId, '');
    await expect(strip(w)).toHaveCount(0);
  });

  // issue 1987: the AI's note describes the turn it was written in, so the
  // next prompt takes it down; the user's own note stays. Sent from the real
  // composer, by Enter and by the send arrow. (The fake AI fires no hooks, so
  // the `UserPromptSubmit` trigger is pinned in `note-ipc.test.ts`.)
  test("the AI's note goes when you send a prompt, by Enter or the arrow; yours stays", async () => {
    a = await launchApp({
      seedFolder: tempProjectFolder(),
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_NOTE_BUS: '1' },
    });
    const w = a.window;
    const liveId = await liveIdOf(a);
    // about the Windows CI size, read back rather than assumed
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
    });
    const size = await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    test.info().annotations.push({ type: 'window', description: `${size.width}x${size.height}` });
    const composer = w.getByPlaceholder(/^Message .+…$/);
    const sendArrow = w.getByTitle('Send to the session');

    // Enter
    await aiSets(a, liveId, 'Waiting on CI for PR 1234');
    await expect(strip(w)).toHaveAttribute('data-note-by', 'ai');
    await expect(w.locator('[data-rail-note]').first()).toBeVisible();
    await composer.fill('carry on');
    await composer.press('Enter');
    await expect(strip(w)).toHaveCount(0, { timeout: 25_000 });
    await expect(w.locator('[data-rail-note]')).toHaveCount(0);

    // the send arrow (live once the first turn has finished)
    await expect(sendArrow).toBeVisible({ timeout: 25_000 });
    await aiSets(a, liveId, 'Done; ready for review');
    await expect(strip(w)).toHaveAttribute('data-note-by', 'ai');
    await composer.fill('thanks');
    await sendArrow.click();
    await expect(strip(w)).toHaveCount(0, { timeout: 25_000 });

    // an AI note you edited is yours now, and a prompt leaves it
    await expect(sendArrow).toBeVisible({ timeout: 25_000 });
    await aiSets(a, liveId, 'Blocked: need your call on the retry limit');
    await noteText(w).click();
    await noteBox(w).fill('Decided: keep it at three');
    await noteBox(w).press('Enter');
    await expect(strip(w)).toHaveAttribute('data-note-by', 'user');
    await composer.fill('keep it at three');
    await composer.press('Enter');
    // the prompt went in (main clears before the turn shows) and the note is still there
    await expect(w.locator('[data-feed-block="user"]', { hasText: 'keep it at three' })).toBeVisible({
      timeout: 25_000,
    });
    await expect(sendArrow).toBeVisible({ timeout: 25_000 });
    await expect(noteText(w)).toHaveText('Decided: keep it at three');
    await expect(strip(w)).toHaveAttribute('data-note-by', 'user');
  });

  test('"Let Claude write it" sends the session one prompt that asks for the note', async () => {
    a = await launchApp({
      seedFolder: tempProjectFolder(),
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_NOTE_BUS: '1' },
    });
    const w = a.window;
    await liveIdOf(a);
    await noteButton(w).click({ timeout: 25_000 });
    const ask = w.locator('[data-note-ask-ai]');
    await expect(ask).toBeVisible();
    await ask.click();
    // the editor closes, and the request is a visible turn in the conversation
    await expect(noteBox(w)).toHaveCount(0);
    await expect(w.locator('[data-feed-block="user"]', { hasText: 'set_session_note' })).toBeVisible({
      timeout: 25_000,
    });
  });
});

// Part 4 (#1544): the automatic waiting note. The fake AI has no hooks and no
// bus, so the spec plays the agent's `set_waiting_note` through the production
// handler (the non-packaged seam) and sends a real prompt through the composer
// path to prove the clear.
test.describe('the automatic waiting note (#1544 part 4)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  const waitingSets = (app: LaunchedApp, liveId: string, text: string): Promise<{ ok: boolean }> =>
    app.app.evaluate(
      (_e, [id, t]) =>
        (
          globalThis as unknown as { __switchboardSetWaitingNote: (i: string, t: string) => { ok: boolean } }
        ).__switchboardSetWaitingNote(id, t),
      [liveId, text] as const
    );

  async function liveId(app: LaunchedApp): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const cards = (await app.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{ liveId?: string }>;
      if (cards[0]?.liveId) return cards[0].liveId;
      await app.window.waitForTimeout(200);
    }
    throw new Error('no live session');
  }

  async function setWaitingNotes(app: LaunchedApp, on: boolean): Promise<void> {
    const w = app.window;
    await w.keyboard.press('Control+,');
    const dialog = w.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    const box = dialog.locator('[data-settings-field="waitingNotes"]');
    // wait for main's answer: the box is disabled until it has one
    await expect(box).toBeEnabled();
    if (on) await box.check();
    else await box.uncheck();
    if (on) await expect(box).toBeChecked();
    else await expect(box).not.toBeChecked();
    await w.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }

  test('off by default; on, it shows yellow beside the sticky note, and the next prompt clears it', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({
      seedFolder: folder,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_NOTE_BUS: '1' },
    });
    const w = a.window;
    const id = await liveId(a);
    const waiting = w.locator('[data-waiting-note]');

    // OFF by default: the agent's call is refused and nothing shows
    expect((await waitingSets(a, id, 'Need your call')).ok).toBe(false);
    await expect(waiting).toHaveCount(0);

    await setWaitingNotes(a, true);
    // a sticky note of the user's own, to prove the two are separate
    await noteButton(w).click();
    await noteBox(w).fill('my own note');
    await noteBox(w).press('Enter');

    expect((await waitingSets(a, id, 'Need your call: keep the v1 API or break it?')).ok).toBe(true);
    await expect(waiting).toBeVisible();
    await expect(w.locator('[data-waiting-text]')).toHaveText('Need your call: keep the v1 API or break it?');
    await expect(noteText(w)).toHaveText('my own note');
    await expect(w.locator('[data-rail-waiting-note]').first()).toHaveAttribute(
      'title',
      'Waiting on you: Need your call: keep the v1 API or break it?'
    );

    // the next prompt clears the waiting note, and only it
    await streamPrompter(a)(path.basename(folder), 'keep v1');
    await expect(waiting).toHaveCount(0, { timeout: 25_000 });
    await expect(w.locator('[data-rail-waiting-note]')).toHaveCount(0);
    await expect(noteText(w)).toHaveText('my own note');

    // × dismisses one by hand
    await waitingSets(a, id, 'Need a review');
    await expect(waiting).toBeVisible();
    await w.locator('[data-waiting-dismiss]').click();
    await expect(waiting).toHaveCount(0);

    // and switched off again, the agent is refused
    await setWaitingNotes(a, false);
    expect((await waitingSets(a, id, 'x')).ok).toBe(false);
  });

  // #1717: a question asked and answered INSIDE the turn sends no prompt, so
  // the note the AI left for it outlived the answer ("Need your call: enable
  // autocomplete on PR 795?" on a finished session). The fake raises the CLI's
  // real `can_use_tool` for each; the answer goes through the real panel and
  // bar, `StreamPermissions.decide`, and the production clear.
  test('answering inside the turn (a question, an Allow, a Deny) takes the note down, and the turn ends without it', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({
      seedFolder: folder,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_NOTE_BUS: '1' },
    });
    const w = a.window;
    const id = await liveId(a);
    const waiting = w.locator('[data-waiting-note]');
    const title = path.basename(folder);
    // main's own status: `done` is the end of the turn the clear listens for
    const turnOver = (): Promise<void> =>
      expect.poll(async () => (await sessionStatuses(a)).get(title), { timeout: 15_000 }).toBe('done');
    await setWaitingNotes(a, true);
    const box = w.getByPlaceholder(/^Message .+…$/);
    const send = async (text: string): Promise<void> => {
      await box.click();
      await box.fill(text);
      await box.press('Enter');
    };

    // 1. the CLI's own question, answered in the question panel
    await send('!ask1');
    await expect(w.getByTestId('question-panel')).toBeVisible({ timeout: 30_000 });
    expect((await waitingSets(a, id, 'Need your call: enable autocomplete on PR 795?')).ok).toBe(true);
    await expect(waiting).toBeVisible();
    await w.locator('[data-question-index="0"] [data-question-option="Red"]').click();
    await w.getByTestId('question-submit').click();
    // at once: before the turn has even finished
    await expect(waiting).toHaveCount(0);
    await expect(w.getByText('ANSWERS: Which colour do you prefer?=Red')).toBeVisible({ timeout: 30_000 });
    // ...and the finished turn shows no note
    await turnOver();
    await expect(waiting).toHaveCount(0);
    await expect(w.locator('[data-rail-waiting-note]')).toHaveCount(0);

    // 2. a permission, Allowed
    await send('!perm allowed.sh');
    await expect(w.getByText('Allow Write?')).toBeVisible({ timeout: 30_000 });
    expect((await waitingSets(a, id, 'Need your approval to write allowed.sh')).ok).toBe(true);
    await expect(waiting).toBeVisible();
    await w.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(waiting).toHaveCount(0);
    await expect(w.getByText(/wrote .*allowed\.sh/)).toBeVisible({ timeout: 30_000 });
    await turnOver();
    await expect(waiting).toHaveCount(0);

    // 3. a permission, Denied
    await send('!perm refused.sh');
    await expect(w.getByText('Allow Write?')).toBeVisible({ timeout: 30_000 });
    expect((await waitingSets(a, id, 'Need your approval to write refused.sh')).ok).toBe(true);
    await expect(waiting).toBeVisible();
    await w.getByRole('button', { name: 'Deny', exact: true }).click();
    await expect(waiting).toHaveCount(0);
    await expect(w.getByText(/denied write to/)).toBeVisible({ timeout: 30_000 });
    await turnOver();
    await expect(waiting).toHaveCount(0);

    // 4. a note left AFTER the turn's last answer is the real end-of-turn ask:
    // the end of the turn keeps it, and only the next prompt clears it.
    // `!permhang` asks, runs the tool on Allow and then goes quiet without
    // ending the turn, so the note lands between the answer and the end; the
    // Stop button then ends the turn (the fake closes it on the interrupt).
    await send('!permhang kept.sh');
    await expect(w.getByText('Allow Write?')).toBeVisible({ timeout: 30_000 });
    await w.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(w.getByText('Allow Write?')).toHaveCount(0, { timeout: 15_000 });
    expect((await waitingSets(a, id, 'Need a review of the PR')).ok).toBe(true);
    await expect(waiting).toBeVisible();
    const stop = w.getByTitle(/interrupts the current turn/i);
    await expect(stop).toBeEnabled({ timeout: 10_000 });
    await stop.click();
    await expect(w.getByText('INTERRUPTED', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await turnOver();
    await expect(w.locator('[data-waiting-text]')).toHaveText('Need a review of the PR');
    await send('reviewed, merge it');
    await expect(waiting).toHaveCount(0, { timeout: 25_000 });
  });
});
