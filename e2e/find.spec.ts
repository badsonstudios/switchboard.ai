// P2-E17-02: Ctrl+F — the find bar and the `find-provider` seam (§5.31).
//
// The done-when this file exists for: **Ctrl+F searches the FOCUSED session
// and never matches text in another card.** §5.31 rejects Electron's
// `webContents.findInPage` precisely because it searches the whole
// webContents, so on a grid it would match the sessions you are not looking
// at — and the plan says out loud that it is the obvious thing for someone to
// reach for later. So the test puts THE SAME STRING in two cards, a different
// number of times in each, and checks the count follows the focus.
//
// WHAT THE TWO GROUPS ARE FOR (P2-E18-18, #404; rewritten by #952).
//
// They used to be split by TRANSPORT: the first was `[pty]`, because it seeded a
// JSONL file and let the watcher tail it — which was how a PTY session's Feed got
// built and was switched off for a stream one. #952 left one transport, so that
// split is gone and the first group now provokes its conversation through the
// session like everything else.
//
// The second group stays, and the reason it was written is still the reason it
// earns its runtime: it drives TOOL blocks, and the engine has to line the
// transcript up with the view to decide a hit is editable. Blocks on this
// transport carry the moment the message reached us rather than the CLI's
// timestamp, so a timestamp-matching engine came back read-only on every hit
// (#458); it matches on the API's own ids instead, and this group is the proof.
import { test, expect, Page } from '@playwright/test';
import path from 'path';
import {
  launchApp,
  launchDirectToolTurn,
  LaunchedApp,
  registerTempDir,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/**
 * Put a searchable conversation on a card, THROUGH the session (#952).
 *
 * This used to hand-write the CLI's transcript JSONL. Find does read the
 * transcript, so that half still worked — but these tests also assert the text is
 * on SCREEN and that #520's marks land on it, and the Feed has not been built
 * from the transcript since E18-10. It only looked like it was because the
 * shell-in-a-PTY fake made every test session a PTY.
 *
 * Prompting the fake gives both halves at once: it emits the blocks the Feed
 * renders AND mirrors the same turn into a real transcript, the way the real CLI
 * does in stream mode.
 *
 * ⚠️ `matches` IS THE MATCH COUNT, NOT THE NUMBER OF REPLIES, and the difference
 * is worth spelling out. A prompt is itself a Feed block, so a needle inside the
 * prompt text is present `n + 1` times after `!bulk n <prefix>`. Callers ask for
 * the count they want to assert and the arithmetic happens once, here, instead of
 * in every expectation.
 */
async function seedConversation(
  app: LaunchedApp,
  title: string,
  term: string,
  matches: number,
  unique: string
): Promise<void> {
  await streamPrompter(app)(title, `!bulk ${matches - 1} said ${term} while doing ${unique} `);
}

const bar = (w: Page) => w.locator('[data-testid="find-bar"]');
const count = (w: Page) => w.locator('[data-testid="find-count"]');
// #520's marks. The attribute, not the tag: the results list renders a plain
// `<mark>` around each snippet's match, and a bare `mark` locator would count
// the bar's own chrome as feed paint and pass with nothing highlighted at all.
const marks = (w: Page) => w.locator('mark[data-feed-match]');
const currentMark = (w: Page) => w.locator('mark[data-feed-match-current]');

test.describe('Session find (E17-02)', () => {
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('Ctrl+F searches the focused session and NEVER matches text in another card', async () => {
    const folderA = tempProjectFolder();
    const folderB = tempProjectFolder();
    a = await launchApp({ seedFolder: folderA });
    const w = a.window;
    const first = path.basename(folderA);
    const second = path.basename(folderB);
    await expect(w.getByText(first).first()).toBeVisible({ timeout: 25_000 });

    await a.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, folderB);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(w.getByText(second).first()).toBeVisible({ timeout: 25_000 });

    // THE SAME STRING in both, a different number of times. If the search ever
    // reached across cards the count would be 5 on both.
    await seedConversation(a, first, 'SHARED_NEEDLE', 2, 'ONLY_IN_A');
    await seedConversation(a, second, 'SHARED_NEEDLE', 3, 'ONLY_IN_B');
    await expect(w.getByText(/ONLY_IN_B/).first()).toBeVisible({ timeout: 25_000 });

    // the second card is the focused one
    await w.keyboard.press(`${MOD}+f`);
    await expect(bar(w)).toHaveCount(1);
    await w.locator('[data-testid="find-input"]').fill('SHARED_NEEDLE');
    await expect(count(w)).toHaveText('1 of 3', { timeout: 15_000 });

    // ...and a term that exists ONLY in the other card is simply not found
    await w.locator('[data-testid="find-input"]').fill('ONLY_IN_A');
    await expect(count(w)).toHaveText('No results', { timeout: 15_000 });

    // now focus the first card and ask again: its own count, its own text
    await w.locator('[data-testid="find-close"]').click();
    await w.keyboard.press(`${MOD}+1`);
    await w.keyboard.press(`${MOD}+f`);
    await w.locator('[data-testid="find-input"]').fill('SHARED_NEEDLE');
    await expect(count(w)).toHaveText('1 of 2', { timeout: 15_000 });
  });

  test('Enter and Shift+Enter step the matches, and Esc closes and gives focus back', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await seedConversation(a, path.basename(folder), 'STEP_ME', 3, 'ONE_CARD');
    await expect(w.getByText(/ONE_CARD/).first()).toBeVisible({ timeout: 25_000 });

    // focus something identifiable first, so "gives focus back" is checkable
    const composer = w.locator('textarea').first();
    await composer.click();

    await w.keyboard.press(`${MOD}+f`);
    await w.locator('[data-testid="find-input"]').fill('STEP_ME');
    await expect(count(w)).toHaveText('1 of 3', { timeout: 15_000 });

    await w.keyboard.press('Enter');
    await expect(count(w)).toHaveText('2 of 3');
    await w.keyboard.press('Enter');
    await expect(count(w)).toHaveText('3 of 3');
    await w.keyboard.press('Enter'); // wraps
    await expect(count(w)).toHaveText('1 of 3');
    await w.keyboard.press('Shift+Enter');
    await expect(count(w)).toHaveText('3 of 3');

    await w.keyboard.press('Escape');
    await expect(bar(w)).toHaveCount(0);
    await expect(composer).toBeFocused();

    // the term is STICKY: re-opening finds it still there
    await w.keyboard.press(`${MOD}+f`);
    await expect(w.locator('[data-testid="find-input"]')).toHaveValue('STEP_ME');
  });

  // #520, reported by the owner against a shipped build: "stepping through
  // matches scrolls the session up and down, but I just don't see where the
  // word is that I'm searching for." Everything the bar did was correct and
  // nothing on screen pointed at the match, which the Terminal group's real
  // decorations (#516) made read as broken rather than as bounded.
  test('the matched term is MARKED in the feed, and the marks go when the bar does', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await seedConversation(a, path.basename(folder), 'MARK_ME', 3, 'ONE_CARD');
    await expect(w.getByText(/ONE_CARD/).first()).toBeVisible({ timeout: 25_000 });

    await w.keyboard.press(`${MOD}+f`);
    await w.locator('[data-testid="find-input"]').fill('MARK_ME');
    await expect(count(w)).toHaveText('1 of 3', { timeout: 15_000 });

    // every occurrence on screen is marked...
    await expect(marks(w)).toHaveCount(3);
    // ...exactly ONE of them is the current match, and it is the term itself
    // rather than the block it sits in
    await expect(currentMark(w)).toHaveCount(1);
    await expect(currentMark(w)).toHaveText('MARK_ME');
    // and it is where the jump left the viewport — the done-when in one line
    await expect(currentMark(w)).toBeInViewport();

    // stepping moves the current mark and never grows a second one
    await w.keyboard.press('Enter');
    await expect(count(w)).toHaveText('2 of 3');
    await expect(currentMark(w)).toHaveCount(1);
    await expect(currentMark(w)).toBeInViewport();

    // closing puts the conversation back exactly as find found it
    await w.keyboard.press('Escape');
    await expect(bar(w)).toHaveCount(0);
    await expect(marks(w)).toHaveCount(0);
    await expect(w.getByText(/MARK_ME/).first()).toBeVisible();
  });

  // Issue 2027: a match inside a prompt you SENT read "can't be scrolled to" on
  // the fake CLI, and on the real one. Two causes, both measured on CLI 2.1.352
  // (`spike/findings/2027-a-sent-prompt-in-session-find.md`): a prompt had no
  // id to join on, and the offset that should have placed it was refused,
  // because the Feed keeps an empty thinking block the transcript never
  // derives. The fake now streams the same empty thinking AND writes the uuid it
  // was sent, as the real CLI does, so this drives the real shape.
  test('a match inside a sent prompt can be jumped to (issue 2027)', async () => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    // the CI window: read back what we got
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1008, 700);
    });
    await expect.poll(() => w.evaluate(() => window.innerWidth)).toBeLessThan(1100);
    const size = await w.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    test.info().annotations.push({ type: 'window', description: `${size.width}x${size.height}` });

    await streamPrompter(a)(title, 'please look at PROMPT_NEEDLE_2027 for me');
    const prompt = w.locator('[data-feed-block="user"]').filter({ hasText: 'PROMPT_NEEDLE_2027' });
    await expect(prompt).toBeVisible({ timeout: 25_000 });
    // the fake's reply quotes the prompt, so the term is in both blocks
    await expect(w.getByText(/FAKE-REPLY: please look at PROMPT_NEEDLE_2027/).first()).toBeVisible({
      timeout: 25_000,
    });

    await w.keyboard.press(`${MOD}+f`);
    await w.locator('[data-testid="find-input"]').fill('PROMPT_NEEDLE_2027');
    await expect(count(w)).toHaveText('1 of 2', { timeout: 15_000 });
    await expect(w.locator('[data-testid="find-notice"]')).toHaveCount(0);

    // both rows are jumpable buttons; the prompt's used to be the read-only div
    await w.locator('[data-testid="find-results-toggle"]').click();
    await expect(w.locator('[data-find-hit]')).toHaveCount(2);
    await expect(w.locator('[data-find-hit-readonly]')).toHaveCount(0);

    // ...and clicking the prompt's row lands the current mark IN the prompt
    await w.locator('[data-find-hit]').filter({ hasNotText: 'FAKE-REPLY' }).click();
    await expect(prompt.locator('mark[data-feed-match-current]')).toHaveText('PROMPT_NEEDLE_2027', {
      timeout: 15_000,
    });
    await expect(currentMark(w)).toBeInViewport();
  });

  // The Terminal used to be this file's "a tab with no provider greys the bar"
  // case. It has one as of P2-E17-03, and the greyed-bar paths — the reason text,
  // focus landing on the close button, Escape from there — are asserted in
  // `components/FindBar.test.tsx` instead of here.
  //
  // ⚠️ **AND THE REASON THEY WERE NOT ASSERTED HERE HAS JUST EXPIRED.** This said
  // "the only panel left without a provider (History) is deliberately not
  // clickable". History became clickable in E24 Git v2 item 2 and has no find
  // provider, so the end-to-end greyed-bar path is reachable again for the first
  // time since #873. Not asserted here yet — two more Git v2 items change what
  // that tab contains, and a find provider over a commit list is a question worth
  // answering deliberately rather than as a side effect. Noted so the next reader
  // knows the gap is open, not closed.
  // "the Terminal is a group of its own, labelled scrollback-only (E17-03)"
  // stood here, and it was the biggest test in this file: the grouped count,
  // the labelled zero that means "not in the last 5,000 lines" rather than "not
  // in this session", #517's ring-buffer read for a tab never opened, and the
  // "open the Terminal tab" notice for hits with nothing on screen to scroll.
  //
  // All of it described the Terminal find group, and `find-terminal` is no
  // longer registered (#873) — find dispatches to the focused panel's provider
  // and there is no Terminal panel left to focus. A session now has exactly one
  // searchable surface, so there is no second group to label, count or step
  // into. The provider is still exported and still unit-tested directly in
  // `extensibility/find-providers.test.ts`; what is gone is the end-to-end
  // proof, and it returns with the next `bar` registrant.
});

// ---------------------------------------------------------------------------
// #458 — the same gesture on the DEFAULT transport.
//
// §5.31's flagship gesture is "click a hit, land on the block", and until this
// item it did not work on Direct sessions: the engine scans the transcript FILE
// and then has to say which rendered block a hit belongs to, and the join it
// made was on the file's own timestamp — which a stream-built Feed does not
// have. Every row came back read-only, on the transport most sessions use.
//
// One app, `serial`: launching a Direct session and driving a tool turn is most
// of the cost, and both tests read the same conversation.
// ---------------------------------------------------------------------------
test.describe('Session find on a Direct session (#458)', () => {
  test.describe.configure({ mode: 'serial' });

  let a: LaunchedApp;
  let folder: string;

  test.beforeAll(async () => {
    // The whole Direct setup dance — mkdtemp (not `tempProjectFolder()`), the
    // default transport, the it-really-is-Direct probe, and a `!tools` turn
    // whose tool calls reach both the stream and the transcript, which are the
    // two sides find has to line up. See `launchDirectToolTurn` (#497).
    ({ app: a, folder } = await launchDirectToolTurn('sb-find-direct-'));
  });

  test.afterAll(async () => {
    // registered HERE, not at mkdtemp: a registered folder is swept by the
    // first `cleanup()`, which would delete it out from under the second test.
    // Unset only when the setup threw — which cleaned up after itself.
    if (folder) registerTempDir(folder);
    await a?.cleanup();
  });

  test('a hit is jumpable, not merely readable', async () => {
    const w = a.window;
    await w.keyboard.press(`${MOD}+f`);
    await expect(bar(w)).toHaveCount(1);
    await w.locator('[data-testid="find-input"]').fill('STREAM_PROSE');
    await expect(count(w)).toHaveText('1 of 1', { timeout: 20_000 });

    // The regression this whole item is: the bar used to say it could not line
    // this session up, and every row was a read-only div.
    await expect(w.locator('[data-testid="find-notice"]')).toHaveCount(0);
    await w.locator('[data-testid="find-results-toggle"]').click();
    await expect(w.locator('[data-find-hit]')).toHaveCount(1);
    // A jumpable hit is a real `<button>`; one that is not is a plain div with
    // the marker saying why (`FindBar.HitRow`). That asymmetry IS the fix.
    await expect(w.locator('[data-find-hit-readonly]')).toHaveCount(0);
    await expect(w.locator('[data-find-hit]')).toHaveJSProperty('tagName', 'BUTTON');

    await w.keyboard.press('Escape');
    await expect(bar(w)).toHaveCount(0);
  });

  test('clicking a hit opens the block that was hiding it', async () => {
    const w = a.window;
    // `quiet` hides tool calls entirely — and tool OUTPUT is exactly where an
    // error string lives, which is why §5.31 says a find must see through the
    // verbosity filter and jumping to a hit must open what was covering it.
    await w.getByRole('button', { name: 'quiet', exact: true }).click();
    await expect(w.locator('[data-feed-box="bash"]')).toHaveCount(0);

    await w.keyboard.press(`${MOD}+f`);
    // A string that exists ONLY in the hidden tool result — so finding it at
    // all proves the search read the file rather than the screen.
    await w.locator('[data-testid="find-input"]').fill('STREAM_OUT_LINE2');
    await expect(count(w)).toHaveText('1 of 1', { timeout: 20_000 });

    await w.locator('[data-testid="find-results-toggle"]').click();
    await w.locator('[data-find-hit]').first().click();

    // The block the hit belongs to is back on screen, out of the fold the
    // verbosity preset had put it in.
    await expect(w.locator('[data-feed-box="bash"]')).toBeVisible({ timeout: 15_000 });

    // …and it is the RIGHT block, with the fold inside it opened too: the
    // matched line is readable IN THE FEED, not only in the results list.
    // Scoped to the box on purpose — the snippet in the list contains the same
    // string, and an unscoped assertion would pass without a jump at all.
    await expect(
      w.locator('[data-feed-box="bash"]').getByText('STREAM_OUT_LINE2')
    ).toBeVisible({ timeout: 15_000 });

    // …and it is MARKED (#520), on this transport too. The mark is the part
    // that makes the jump legible: without it the block opens and the eye still
    // has to re-read four lines of tool output to find the word.
    await expect(w.locator('[data-feed-box="bash"]').locator('mark[data-feed-match-current]')).toHaveCount(1);
    await expect(currentMark(w)).toHaveText('STREAM_OUT_LINE2');
    await expect(currentMark(w)).toBeInViewport();

    await w.keyboard.press('Escape');
    await w.getByRole('button', { name: 'normal', exact: true }).click();
  });
});
