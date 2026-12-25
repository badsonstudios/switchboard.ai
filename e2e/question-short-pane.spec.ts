// #1751 — a question or a permission in a SHORT docked pane is still answerable.
//
// What the owner hit: two sessions stacked one above the other, the bottom one
// asked a question, and Send answer / Don't answer were below the bottom of the
// pane with nothing to scroll. The panel would not shrink (it was built never
// to give up height), so the card's column overflowed and the pane clipped the
// part of it the session was blocked on. The only way to answer was to undock.
//
// What only a real window can say is GEOMETRY: whether the buttons are inside
// the pane they belong to and are the topmost thing at their own centre, and
// whether keyboard focus lands somewhere you can see. jsdom has no layout, so
// `QuestionPanel.test.tsx` pins the structure (the button row and the tab
// strip pinned to the panel's edges, outside what scrolls) and this file pins
// what that structure buys.
//
// ⚠️ EVERY SIZE IS READ, NEVER ASSUMED. Windows CI's screen is about 1024 wide
// and Linux CI's fonts run about 5% wider, so the panes each runner gets are
// different. The assertions compare the buttons against the pane actually laid
// out, and the one precondition — "the panel really is scrolling" — is read
// off the panel, so a runner that happened to give a tall pane fails loudly
// instead of passing without testing anything.
import { test, expect, Locator, Page } from '@playwright/test';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  permissionHolderEdit,
  preparedStreamPrompt,
  tempProjectFolder,
} from './fixtures/app';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };

const panel = (w: Page) => w.getByTestId('question-panel');
const option = (w: Page, questionIndex: number, label: string) =>
  w.locator(`[data-question-index="${questionIndex}"] [data-question-option="${label}"]`);
const qtab = (w: Page, i: number) => w.locator(`[data-question-tab="${i}"]`);

/** open one more session in its own folder; its card title */
async function addSession(a: LaunchedApp): Promise<string> {
  const dir = tempProjectFolder();
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);
  const before = await a.window.locator('.dv-tab .identity-tab').count();
  await a.window.getByRole('button', { name: '+ session' }).click();
  await expect(a.window.locator('.dv-tab .identity-tab')).toHaveCount(before + 1, { timeout: 25_000 });
  return path.basename(dir);
}

/**
 * Two sessions, one above the other, in a short window — the owner's layout.
 * Returns the title of the session in the LOWER pane, read off the screen
 * rather than assumed from the order they were opened in.
 *
 * `zoom` above 1 is CI in miniature (#1751, run 48631937646): the first green
 * run here went red on both runners, where Linux's fonts are wider and the
 * panel was left less room than on this desktop. Zooming the page makes every
 * box bigger against the same window — wider text, a taller composer, a
 * shorter panel — which is the same squeeze, reproducible on any machine.
 */
async function stackedShort(a: LaunchedApp, zoom = 1): Promise<string> {
  const w = a.window;
  await a.app.evaluate(({ BrowserWindow }, z) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.unmaximize();
    // The issue's own example: a 700px window, so each pane is about 300px.
    // Whatever the runner actually gives is what gets measured below.
    win.setContentSize(1024, 700);
    win.webContents.setZoomFactor(z);
  }, zoom);
  await addSession(a);
  await w.locator('[data-layout-preset="rows"]').click();
  await expect
    .poll(() => w.locator('.dv-groupview').evaluateAll((gs) => gs.filter((g) => (g as HTMLElement).offsetParent).length))
    .toBe(2);
  // the session whose tab sits in the lower of the two groups
  const lower = await w.evaluate(() => {
    const gs = Array.from(document.querySelectorAll<HTMLElement>('.dv-groupview')).filter((g) => g.offsetParent);
    gs.sort((p, q) => p.getBoundingClientRect().top - q.getBoundingClientRect().top);
    const g = gs[gs.length - 1];
    // tagged, so the lower card's prompt box can be found before anything is
    // docked above it (#1777)
    g.setAttribute('data-test-lower-pane', '');
    const cards = g.querySelectorAll('.dv-tab');
    return { tabs: cards.length, text: g.querySelector('.dv-tab')?.textContent ?? '' };
  });
  expect(lower.tabs).toBe(1);
  const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{ title: string }>;
  const title = cards.map((c) => c.title).find((t) => lower.text.includes(t));
  expect(title, `no card title in the lower tab "${lower.text}"`).toBeTruthy();
  return title!;
}

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The pane (dockview group) an element is docked in, and whether it is the
 * LOWER of the stacked two — the claim is about the bottom pane, so a panel
 * that turned up in the top one would make every other assertion meaningless.
 */
async function paneOf(el: Locator): Promise<Box & { lower: boolean; height: number }> {
  return el.evaluate((node) => {
    const g = node.closest('.dv-groupview');
    if (!g) throw new Error('not inside a dockview group');
    const tops = Array.from(node.ownerDocument.querySelectorAll<HTMLElement>('.dv-groupview'))
      .filter((x) => x.offsetParent)
      .map((x) => x.getBoundingClientRect().top);
    const r = g.getBoundingClientRect();
    return {
      top: r.top,
      bottom: r.bottom,
      left: r.left,
      right: r.right,
      height: r.height,
      lower: r.top >= Math.max(...tops),
    };
  });
}

/**
 * Is this control inside the pane AND the thing a click at its centre would
 * land on? "In the viewport" is not enough (#972 learned that): a button can be
 * on screen and painted over by its neighbour.
 */
async function answerable(el: Locator, pane: Box): Promise<string | null> {
  return el.evaluate((node, p) => {
    const r = node.getBoundingClientRect();
    const name = node.textContent ?? '?';
    if (r.height === 0) return `${name}: no box`;
    // one pixel of slack for borders that snap to device pixels
    if (r.top < p.top - 1 || r.bottom > p.bottom + 1 || r.left < p.left - 1 || r.right > p.right + 1) {
      return `${name}: ${JSON.stringify(r)} is outside the pane ${JSON.stringify(p)}`;
    }
    const hit = node.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (hit !== node && !node.contains(hit)) return `${name}: covered by ${hit?.outerHTML.slice(0, 80)}`;
    return null;
  }, pane);
}

/** whatever has focus right now */
const focused = (w: Page) => w.locator(':focus');

/** the LOWER card's prompt box (its root, which says whether it is folded) — #1777 */
const lowerComposer = (w: Page) => w.locator('[data-test-lower-pane] [data-composer-folded]');
const lowerBox = (w: Page) => lowerComposer(w).locator('textarea');
const heightOf = (el: Locator) => el.evaluate((n) => n.getBoundingClientRect().height);

/**
 * Send a line FROM the lower card's prompt box, the way the owner does: click,
 * type, Enter (#1777 review). Focus stays in the box after a send, which is
 * exactly the case a focus-based fold missed. Returns the box's height and its
 * options row's, unfolded with one line in it, as this runner laid them out.
 */
async function sendFromBox(w: Page, text: string): Promise<{ full: number; options: number }> {
  await lowerBox(w).click();
  await lowerBox(w).fill(text);
  await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'false');
  const sizes = {
    full: await heightOf(lowerComposer(w)),
    options: await heightOf(lowerComposer(w).getByTestId('composer-options')),
  };
  await w.keyboard.press('Enter');
  await expect(lowerBox(w)).toHaveValue('');
  return sizes;
}

test.describe('a question in a short docked pane (#1751)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  // 1.15: the card's column falls between the 168px and 142px measured at
  // 1.1 and 1.2, where the panel sits at its floor and the column itself
  // scrolls: tighter than either CI runner was.
  for (const zoom of [1, 1.15]) {
    test(`the answer buttons stay in the pane, and the options scroll behind them (zoom ${zoom})`, async () => {
      test.setTimeout(120_000);
      a = await launchApp({ seedFolder: tempProjectFolder(), env: DIRECT });
      const w = a.window;
      await expect(w.getByPlaceholder(/^Message .+…$/).first()).toBeVisible({ timeout: 25_000 });
      const lower = await stackedShort(a, zoom);
      const send = await preparedStreamPrompt(a, lower);
      const DRAFT = 'a half-written prompt that must survive the question';

      // ── A TABBED QUESTION (two questions, one of them four options + Other) ──
      // asked for from the lower card's own box (#1777: the box keeps focus)
      const fullBox = await sendFromBox(w, '!ask');
      await expect(panel(w)).toBeVisible({ timeout: 30_000 });
      const pane = await paneOf(panel(w));
      expect(pane.lower, 'the question should be in the LOWER pane').toBe(true);

      // #1777: THE PROMPT BOX HAS FOLDED FOR IT, focus still in it. One line,
      // the options row hidden. Its height is compared with its OWN unfolded
      // height on this runner, never with a number: it gave up at least the
      // whole options row.
      await expect(lowerBox(w)).toBeFocused();
      await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'true');
      await expect(lowerComposer(w).getByTestId('composer-options')).toBeHidden();
      const foldedBox = await heightOf(lowerComposer(w));
      expect(
        foldedBox,
        `folded ${foldedBox}px against ${fullBox.full}px unfolded, options row ${fullBox.options}px`
      ).toBeLessThanOrEqual(fullBox.full - fullBox.options);

      // THE CLAIM: every button the session is waiting on is inside the pane and
      // is what a click there would hit — the moment the question arrives,
      // without moving the pane, the window or the panel.
      for (const id of ['question-next', 'question-submit', 'question-dismiss']) {
        expect(await answerable(w.getByTestId(id), pane)).toBeNull();
      }

      // THE PRECONDITION. The panel does not fit this pane, so it must be the
      // thing scrolling. If a runner ever gives a pane tall enough for all of
      // it, this says so rather than letting the rest pass without exercising
      // anything.
      const overflow = await panel(w).evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(overflow, `the panel should be scrolling in a ${pane.height}px pane`).toBeGreaterThan(0);

      // An option brought into view by focus is in the clear — not under the
      // pinned button row — and answering it walks the panel on to the
      // four-option question, with focus on its first option (#733).
      await option(w, 0, 'Red').focus();
      await expect.poll(() => answerable(option(w, 0, 'Red'), pane)).toBeNull();
      await w.keyboard.press(' ');
      await expect(qtab(w, 1)).toHaveAttribute('aria-selected', 'true');
      await expect(option(w, 1, 'TypeScript')).toBeFocused();

      // KEYBOARD: Tab walks every option in order; each one, once focused, is
      // inside the pane and is the topmost thing at its centre (focus scrolled it
      // into view and clear of the pinned strips); and the walk goes on out of
      // the options to the buttons.
      const seen: string[] = [];
      for (let i = 0; i < 12; i++) {
        const label = await focused(w).getAttribute('data-question-option');
        if (label === null) break;
        await expect
          .poll(() => answerable(focused(w), pane), { message: `option "${label}" focused but not in the clear` })
          .toBeNull();
        seen.push(label);
        await w.keyboard.press('Tab');
      }
      expect(seen).toEqual(['TypeScript', 'Rust', 'Go', 'Python', '__other__']);
      // the panel really did scroll to bring the last ones out
      expect(await panel(w).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      // and Tab carries on to the buttons. Two are dead here and passed over:
      // Next question (no other question is open) and Send answer (this one is)
      await expect(w.getByTestId('question-dismiss')).toBeFocused();
      // nothing in the walk woke the folded box: it is outside the panel
      await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'true');

      // #1777: THE FOLDED BOX IS ONE CLICK AWAY. Clicking it opens it out —
      // options row and all — and the user can write; going back to the
      // question folds it again with every word kept.
      await lowerBox(w).click();
      await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'false');
      await expect(lowerComposer(w).getByTestId('composer-options')).toBeVisible();
      await w.keyboard.type(DRAFT);
      await expect(lowerBox(w)).toHaveValue(DRAFT);

      // answering works where it stands. (A question the panel moved on to takes
      // no pick for half a second, and a quick machine is here before that.)
      await w.waitForTimeout(600);
      await option(w, 1, 'Rust').focus();
      await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'true');
      await expect(lowerBox(w)).toHaveValue(DRAFT);
      await w.keyboard.press(' ');
      await expect(option(w, 1, 'Rust')).toHaveAttribute('aria-checked', 'true');
      expect(await answerable(w.getByTestId('question-submit'), pane)).toBeNull();
      await w.getByTestId('question-submit').click();
      await expect(
        w.getByText('ANSWERS: Which colour do you prefer?=Red | Which of these languages do you use?=Rust')
      ).toBeAttached({ timeout: 30_000 });
      await expect(panel(w)).toHaveCount(0);
      // #1777: answered, the box comes back by itself, with every word typed
      await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'false');
      await expect(lowerComposer(w).getByTestId('composer-options')).toBeVisible();
      await expect(lowerBox(w)).toHaveValue(DRAFT);

      // ── ONE QUESTION (no tab strip) — the common call ──
      await send('!ask1');
      await expect(panel(w)).toBeVisible({ timeout: 30_000 });
      const pane1 = await paneOf(panel(w));
      expect(pane1.lower).toBe(true);
      // asked for from elsewhere (the IPC route), with a draft in the box: it
      // folds all the same, and the draft is still there
      await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'true');
      await expect(lowerBox(w)).toHaveValue(DRAFT);
      for (const id of ['question-submit', 'question-dismiss']) {
        expect(await answerable(w.getByTestId(id), pane1)).toBeNull();
      }
      // the last option is reachable, and lands in the clear
      await option(w, 0, 'Blue').focus();
      await expect.poll(() => answerable(option(w, 0, 'Blue'), pane1)).toBeNull();
      await w.keyboard.press(' ');
      expect(await answerable(w.getByTestId('question-submit'), pane1)).toBeNull();
      await w.getByTestId('question-submit').click();
      await expect(w.getByText('ANSWERS: Which colour do you prefer?=Blue')).toBeAttached({ timeout: 30_000 });
      await expect(panel(w)).toHaveCount(0);
    });
  }

  test('a permission in the same short pane keeps Allow and Deny on screen, even squeezed past its floor', async () => {
    test.setTimeout(120_000);
    a = await launchApp({ seedFolder: tempProjectFolder(), env: DIRECT });
    const w = a.window;
    await expect(w.getByPlaceholder(/^Message .+…$/).first()).toBeVisible({ timeout: 25_000 });
    const lower = await stackedShort(a);

    // An Edit, because it brings the tallest body the bar has: a diff.
    await permissionHolderEdit(a)(lower, 'one');
    const bar = w.locator('[data-approval-bar]');
    await expect(bar).toBeVisible({ timeout: 25_000 });
    const pane = await paneOf(bar);
    expect(pane.lower, 'the approval should be in the LOWER pane').toBe(true);
    // #1777: a permission folds the prompt box the same way a question does
    await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'true');
    await expect(lowerComposer(w).getByTestId('composer-options')).toBeHidden();

    // With only the diff in it, the bar's body is what gives (#972's work, and
    // already true before #1751 — this half is the regression guard).
    const allow = bar.getByRole('button', { name: 'Allow', exact: true });
    const deny = bar.getByRole('button', { name: 'Deny', exact: true });
    expect(await answerable(allow, pane)).toBeNull();
    expect(await answerable(deny, pane)).toBeNull();

    // THE #1751 HALF: open the objection field too, so the bar is asked for
    // more than this pane has even with the diff at nothing. The precondition
    // says the bar really is past its floor and scrolling — without it this is
    // the half above again — and the claim is that the answer row is pinned:
    // still inside the pane and still what a click there hits. (A plain
    // scroller opens at its top, with Allow scrolled out of sight.)
    await bar.locator('[data-approval-deny-feedback]').click();
    await expect(w.locator('[data-deny-feedback-input]')).toBeVisible();
    const overflow = await bar.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(overflow, `the bar should be scrolling in a ${pane.height}px pane`).toBeGreaterThan(0);
    expect(await answerable(allow, pane)).toBeNull();
    expect(await answerable(deny, pane)).toBeNull();

    // THE OWNER'S RULE SINCE ISSUE 2216 (2026-12-25): nobody approves what he
    // cannot read. This test used to press Allow here, beside a diff squeezed to
    // nothing. Now Allow is held back, and the way to answer from this pane,
    // field still open, is the window with all of the change.
    await expect(allow).toHaveAttribute('aria-disabled', 'true');
    await allow.click({ force: true });
    await expect(bar).toBeVisible();
    await bar.locator('[data-approval-read-all]').click();
    const reader = w.getByTestId('approval-reader');
    await expect(reader.locator('[data-approval-reader-field="new_string"] pre')).toHaveText('new-one');
    await expect(reader.getByRole('button', { name: 'Deny', exact: true })).toBeInViewport();
    await reader.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(bar).toHaveCount(0, { timeout: 15_000 });
    await expect(lowerComposer(w)).toHaveAttribute('data-composer-folded', 'false');
  });

  // #1777's other half: in a pane of normal height NOTHING changes. The same
  // window, one session, no stacking — and the question that folded the box in
  // the stacked layout leaves it exactly as it was.
  test('in a pane of normal height the prompt box does not fold (#1777)', async () => {
    test.setTimeout(120_000);
    a = await launchApp({ seedFolder: tempProjectFolder(), env: DIRECT });
    const w = a.window;
    await expect(w.getByPlaceholder(/^Message .+…$/).first()).toBeVisible({ timeout: 25_000 });
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1024, 700);
    });
    const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{ title: string }>;
    const send = await preparedStreamPrompt(a, cards[0].title);
    const composer = w.locator('[data-composer-folded]');
    await expect(composer).toHaveCount(1);
    const before = await heightOf(composer);

    await send('!ask');
    await expect(panel(w)).toBeVisible({ timeout: 30_000 });
    // THE PRECONDITION, read: this pane is taller than the stacked one by a
    // wide margin, so a fold here would be a fold in a normal pane
    const pane = await paneOf(panel(w));
    expect(pane.height, 'a single pane in a 700px window').toBeGreaterThan(400);
    await expect(composer).toHaveAttribute('data-composer-folded', 'false');
    await expect(composer.getByTestId('composer-options')).toBeVisible();
    // and it gave up nothing (a Stop button joining its row is the only change
    // a waiting question makes there, and that does not make it shorter)
    expect(await heightOf(composer)).toBeGreaterThanOrEqual(before);
  });
});
