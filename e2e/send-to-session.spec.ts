// P2-E11-05 (#765): one session's message lands in ANOTHER's composer, and it
// does not submit until a person presses Enter.
//
// WHAT THIS PROVES THAT NOTHING ELSE CAN. The unit tests pin the delivery
// policy (`sessions/delivery.test.ts`), the inbox and the composer against a
// stub bridge (`FeedView.sibling.test.tsx`), and `check:bus` drives the real bus
// child through the real pipe into the real policy. What none of them can see is
// `main/index.ts` — the file with no tests that hands `SiblingDelivery` every
// one of its dependencies — nor the real preload, the real `App.tsx` listener
// and the real acknowledgement coming back over IPC. #763's worst finding was
// exactly this gap: "the units can be tested while the wiring is not".
//
// So this enters at `SiblingDelivery.send` through a non-packaged-only seam (the
// fake provider declares no `mcp` capability, so no bus child runs here) and
// asserts everything from the resolver to the screen and back again.
//
// Direct transport throughout: auto-accept is Direct-only by design, and the
// fake stream CLI echoes a submitted turn back into the feed, which is what
// makes "it was sent" and "it was NOT sent" observable on screen.
import { test, expect, type Page } from '@playwright/test';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync, sessionStatuses, tempProjectFolder } from './fixtures/app';

test.describe.configure({ mode: 'serial' });

interface Receipt {
  ok: boolean;
  value?: { outcome: string; shown?: boolean; exited?: boolean; session: { name: string } };
  reason?: string;
}

test.describe('send_to_session — the delivery policy, end to end (#765)', () => {
  let a: LaunchedApp;

  test.afterEach(async () => {
    await a?.cleanup();
  });

  async function twoDirectSessions(): Promise<{ w: Page; alpha: string; beta: string }> {
    test.setTimeout(120_000);
    const folderA = tempProjectFolder();
    const folderB = tempProjectFolder();
    a = await launchApp({
      seedFolder: folderA,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' },
    });
    const w = a.window;
    const alpha = path.basename(folderA);
    const beta = path.basename(folderB);
    await expect(w.getByText(alpha).first()).toBeVisible({ timeout: 25_000 });
    await a.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, folderB);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(w.getByText(beta).first()).toBeVisible({ timeout: 25_000 });
    // both LIVE before anything is sent — an unstarted card has no live id
    // for the resolver to find
    await pollAsync(async () => {
      const s = await sessionStatuses(a);
      return s.get(alpha) === 'idle' && s.get(beta) === 'idle' ? true : null;
    }, 'both sessions to be up and idle');
    return { w, alpha, beta };
  }

  async function cardOf(title: string): Promise<{ cardId: string; liveId: string }> {
    return pollAsync(async () => {
      const cards = (await a.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        cardId: string;
        title: string;
        liveId?: string;
      }>;
      const c = cards.find((x) => x.title === title);
      return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
    }, `no live session for "${title}"`);
  }

  /** `SiblingDelivery.send`, through the seam — i.e. what the bus host calls. */
  function send(fromLiveId: string, to: string, message: string): Promise<Receipt> {
    return a.app.evaluate(
      (_electron, [from, ref, text]) =>
        (
          globalThis as unknown as {
            __switchboardSendToSession: (c: string, r: string, m: string) => Promise<Receipt>;
          }
        ).__switchboardSendToSession(from, ref, text),
      [fromLiveId, to, message] as const
    );
  }

  /**
   * AT CI'S WINDOW SIZE (#1634): Windows CI opens at about 1008 wide, and the
   * exited card is half of that — its waiting note must fit under the panel's
   * buttons. Reads back the size it got rather than assuming it.
   */
  async function atCiWindowSize(w: Page): Promise<void> {
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
    });
    const size = await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    console.log(`window ${size.width}x${size.height}`);
    test.info().annotations.push({ type: 'window', description: `${size.width}x${size.height}` });
    expect(size.width).toBeLessThan(1100);
  }

  const heldBlock = (w: Page, text: string) => w.locator('[data-sibling-message]', { hasText: text });
  const userTurn = (w: Page, text: string) => w.locator('[data-feed-block="user"]', { hasText: text });

  test('lands in the target composer as an attributed block, and does NOT submit until Enter', async () => {
    const { w, alpha, beta } = await twoDirectSessions();
    const from = await cardOf(alpha);
    const MESSAGE = `sibling-note-${Date.now()}: the regulator is the fault`;

    const receipt = await send(from.liveId, beta, MESSAGE);
    expect(receipt).toMatchObject({ ok: true, value: { outcome: 'held', session: { name: beta } } });

    // On screen, attributed to the SENDER by its card title.
    const block = heldBlock(w, MESSAGE);
    await expect(block).toBeVisible({ timeout: 15_000 });
    await expect(block).toContainText(`From @${alpha}`);

    // THE SAFETY PROPERTY, on the real app: nothing reached Beta's CLI. The
    // fake echoes every submitted turn into the feed, so a submit would put the
    // text in a user block; and a submit moves the session to working.
    await w.waitForTimeout(1_500);
    await expect(userTurn(w, MESSAGE)).toHaveCount(0);
    expect((await sessionStatuses(a)).get(beta)).toBe('idle');

    // …and the SIDEBAR says something is waiting (#774). The unit tests pin the
    // mark against a stubbed store; what only this can see is that the count
    // survives the real push, the real ack and the real rail — and that the
    // card whose composer is NOT on screen is the one wearing it.
    const to = await cardOf(beta);
    const railMark = w.locator(`[data-rail-waiting="${to.cardId}"]`);
    await expect(railMark).toHaveText('1', { timeout: 10_000 });
    await expect(w.locator(`[data-rail-waiting="${from.cardId}"]`)).toHaveCount(0);

    // The user's Enter is the keypress §5.4 requires.
    const box = w.locator('[data-composer-dropzone]', { has: w.locator('[data-sibling-message]') }).locator('textarea');
    await box.click();
    await box.press('Enter');
    await expect(userTurn(w, MESSAGE)).toBeVisible({ timeout: 20_000 });
    await expect(userTurn(w, MESSAGE)).toContainText(`"${alpha}"`);
    // the attribution is in the header, folded away until opened (#717)
    await userTurn(w, MESSAGE).locator('[data-feed-expander]').click();
    await expect(userTurn(w, MESSAGE)).toContainText('The user reviewed it and sent it on to you');
    await expect(heldBlock(w, MESSAGE)).toHaveCount(0);
    // the mark goes with the message it was about
    await expect(railMark).toHaveCount(0, { timeout: 10_000 });
  });

  test('with "accept automatically" on, it goes straight in — and says nobody reviewed it', async () => {
    const { w, alpha, beta } = await twoDirectSessions();
    const from = await cardOf(alpha);
    const to = await cardOf(beta);
    const on = await w.evaluate(
      (cardId) => window.switchboard.sessions.setAcceptFromSiblings(cardId, true),
      to.cardId
    );
    expect(on).toBe(true);
    const MESSAGE = `pipeline-step-${Date.now()}`;

    const receipt = await send(from.liveId, beta, MESSAGE);
    expect(receipt).toMatchObject({ ok: true, value: { outcome: 'submitted' } });
    await expect(userTurn(w, MESSAGE)).toBeVisible({ timeout: 20_000 });
    // the attribution is in the header, folded away until opened (#717)
    await userTurn(w, MESSAGE).locator('[data-feed-expander]').click();
    await expect(userTurn(w, MESSAGE)).toContainText('delivered automatically');
    // …and it never passed through the composer.
    await expect(heldBlock(w, MESSAGE)).toHaveCount(0);
  });

  // #1634 — Dan: "A message to a closed session waits on its card; nothing is
  // sent and nothing resumes by itself." Accept-automatically is ON for the
  // target, so this also proves the switch does not apply to an exited session.
  test('to a session that has EXITED: it waits on the card, survives the Restart, and still needs Enter (#1634)', async () => {
    const { w, alpha, beta } = await twoDirectSessions();
    const from = await cardOf(alpha);
    const to = await cardOf(beta);
    expect(
      await w.evaluate((cardId) => window.switchboard.sessions.setAcceptFromSiblings(cardId, true), to.cardId)
    ).toBe(true);
    await atCiWindowSize(w);
    // Beta's own CLI exits cleanly (the stream fake's `!exit <code>`)
    const betaBox = w.getByPlaceholder(`Message ${beta}…`);
    await betaBox.click();
    await betaBox.fill('!exit 0');
    await betaBox.press('Enter');
    const overlay = w.getByTestId('card-overlay');
    await expect(overlay.getByText('Session ended')).toBeVisible({ timeout: 25_000 });

    const MESSAGE = `while-you-were-out-${Date.now()}`;
    const receipt = await send(from.liveId, beta, MESSAGE);
    expect(receipt).toMatchObject({ ok: true, value: { outcome: 'held', exited: true, session: { name: beta } } });

    // the card says what is waiting, and nothing reached the dead CLI or resumed it
    const note = overlay.getByTestId('card-waiting-messages');
    await expect(note).toContainText(`1 message waiting from ${alpha}`, { timeout: 10_000 });
    await expect(w.locator(`[data-rail-waiting="${to.cardId}"]`)).toHaveText('1', { timeout: 10_000 });
    await w.waitForTimeout(1_500);
    await expect(overlay).toBeVisible();
    expect((await cardOf(beta)).liveId).toBe(to.liveId);

    // The user's Restart brings the message into the composer — still NOT sent
    await overlay.getByRole('button', { name: 'Restart' }).click();
    await expect(overlay).toHaveCount(0, { timeout: 25_000 });
    await expect(heldBlock(w, MESSAGE)).toBeVisible({ timeout: 15_000 });
    await expect(heldBlock(w, MESSAGE)).toContainText(`From @${alpha}`);
    await pollAsync(async () => ((await sessionStatuses(a)).get(beta) === 'idle' ? true : null), 'beta idle after restart');
    await w.waitForTimeout(1_500);
    await expect(userTurn(w, MESSAGE)).toHaveCount(0);

    // …and the user's Enter is what sends it, under the "reviewed" header
    const box = w.locator('[data-composer-dropzone]', { has: w.locator('[data-sibling-message]') }).locator('textarea');
    await box.click();
    await box.press('Enter');
    await expect(userTurn(w, MESSAGE)).toBeVisible({ timeout: 20_000 });
    await userTurn(w, MESSAGE).locator('[data-feed-expander]').click();
    await expect(userTurn(w, MESSAGE)).toContainText('The user reviewed it and sent it on to you');
  });

  test('a message waiting on an exited card can be discarded from the card (#1634)', async () => {
    const { w, alpha, beta } = await twoDirectSessions();
    const from = await cardOf(alpha);
    const betaBox = w.getByPlaceholder(`Message ${beta}…`);
    await betaBox.click();
    await betaBox.fill('!exit 0');
    await betaBox.press('Enter');
    const overlay = w.getByTestId('card-overlay');
    await expect(overlay.getByText('Session ended')).toBeVisible({ timeout: 25_000 });
    await atCiWindowSize(w);
    await send(from.liveId, beta, 'one');
    await send(from.liveId, beta, 'two');
    const note = overlay.getByTestId('card-waiting-messages');
    await expect(note).toContainText(`2 messages waiting from ${alpha}`, { timeout: 10_000 });
    await expect(note.getByTestId('card-waiting-discard')).toBeInViewport();
    await note.getByTestId('card-waiting-discard').click();
    await expect(note).toHaveCount(0);
    const to = await cardOf(beta);
    await expect(w.locator(`[data-rail-waiting="${to.cardId}"]`)).toHaveCount(0, { timeout: 10_000 });
  });

  test('to a card that ended before a RESTART: named by its name or card id, it waits on the card (issue 2002)', async () => {
    test.setTimeout(180_000);
    const { w, alpha, beta } = await twoDirectSessions();
    const betaCard = (await cardOf(beta)).cardId;
    // Beta ends, and Alpha is the card in view when the app quits, so on the
    // next launch Alpha starts up again and Beta comes back with NO session
    // (a card starts only when it is on screen) — the state the issue is about.
    const betaBox = w.getByPlaceholder(`Message ${beta}…`);
    await betaBox.click();
    await betaBox.fill('!exit 0');
    await betaBox.press('Enter');
    await expect(w.getByTestId('card-overlay').getByText('Session ended')).toBeVisible({ timeout: 25_000 });
    await w.locator('nav').getByText(alpha).first().click();
    await expect(w.getByPlaceholder(`Message ${alpha}…`)).toBeVisible({ timeout: 20_000 });

    const home = a.home;
    await a.close();
    a = await launchApp({ home, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1' } });
    const w2 = a.window;
    await expect(w2.locator('nav').getByText(alpha).first()).toBeVisible({ timeout: 25_000 });
    const from = await cardOf(alpha);
    const cardsNow = async () =>
      (await w2.evaluate(() => window.switchboard.sessions.cards())) as Array<{ cardId: string; liveId?: string; status: string }>;
    // Beta's card is there, with no session under it
    expect((await cardsNow()).find((c) => c.cardId === betaCard)).toMatchObject({ status: 'suspended' });
    expect((await cardsNow()).find((c) => c.cardId === betaCard)?.liveId).toBeUndefined();
    await atCiWindowSize(w2);

    // by NAME, then by the card's own id — both held, both on Beta's card
    const one = `after-the-restart-${Date.now()}`;
    expect(await send(from.liveId, beta, one)).toMatchObject({
      ok: true,
      value: { outcome: 'held', exited: true, session: { name: beta, id: betaCard, suspended: true } },
    });
    const two = `by-card-id-${Date.now()}`;
    expect(await send(from.liveId, betaCard, two)).toMatchObject({
      ok: true,
      value: { outcome: 'held', exited: true, session: { id: betaCard } },
    });
    await expect(w2.locator(`[data-rail-waiting="${betaCard}"]`)).toHaveText('2', { timeout: 10_000 });
    await expect(w2.locator(`[data-rail-waiting="${betaCard}"]`)).toBeInViewport();
    // nothing started Beta
    await w2.waitForTimeout(1_500);
    expect((await cardsNow()).find((c) => c.cardId === betaCard)?.liveId).toBeUndefined();

    // Opening Beta starts it as any card on screen starts; the messages are in
    // its prompt box, and NOT sent
    await w2.locator('nav').getByText(beta).first().click();
    await expect(heldBlock(w2, one)).toBeVisible({ timeout: 25_000 });
    await expect(heldBlock(w2, two)).toBeVisible();
    await expect(heldBlock(w2, one)).toContainText(`From @${alpha}`);
    await pollAsync(async () => ((await sessionStatuses(a)).get(beta) === 'idle' ? true : null), 'beta idle after it starts');
    await w2.waitForTimeout(1_500);
    await expect(userTurn(w2, one)).toHaveCount(0);
    await expect(userTurn(w2, two)).toHaveCount(0);
  });

  test('the refusals reach the sender with a reason — self, and a session that does not exist', async () => {
    const { alpha } = await twoDirectSessions();
    const from = await cardOf(alpha);
    expect(await send(from.liveId, alpha, 'hi me')).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/cannot send a message to itself/),
    });
    expect(await send(from.liveId, 'NoSuchSession', 'hi')).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/no session named "NoSuchSession"/),
    });
  });
});
