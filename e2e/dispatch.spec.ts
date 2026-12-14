// §5.15's Trigger 1, end to end (P2-E13-03, #948): the ⋯ menu's `Dispatch…`
// spawns a real Code Reviewer whose first turn already carries the briefing.
//
// WHAT ONLY THIS CAN SEE. The units pin the bundle builder (#947), the pending
// registry, the prompt composition, the dialog and the spawn path — each against
// stand-in collaborators. None of them can see `main/index.ts`, which is the file
// with no tests of its own and the place `registerDispatchIpc` is handed the real
// `sessionQueries`, the real workspace store and the real `defaultProviderId`. Nor
// can they see the real preload, the two real broker channels, a real git diff, or
// a briefing actually arriving as another session's first user turn. That gap is
// #763's worst finding — "the units can be tested while the wiring is not" — and
// this is the same answer `context-drop.spec.ts` gives.
//
// THE REPO FIXTURE IS LOAD-BEARING, not scenery. A clean-room bundle is built from
// `get_session_diff`'s own answer (#764), so without an uncommitted change the
// document would say "the working tree is clean" and the spec would prove only that
// a card appeared. The assertion below reads the DIFF's own content out of the
// dispatched session's first turn, which is the whole round trip in one string.
//
// Direct transport, the fake stream CLI: a dispatched session's briefing goes in
// through `SessionManager.submitPrompt`, which needs a typed-message transport —
// main refuses a dispatch on a PTY rather than starting one it cannot brief.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  launchApp,
  LaunchedApp,
  openEventsDrawer,
  persistedLayout,
  pollAsync,
  readWorkspaceFile,
  registerTempDir,
  sessionStatuses,
  writeWorkspaceFile,
  expectSaved,
} from './fixtures/app';

/** The file the fixture edits, and the two versions of it. */
const FILE = 'total.js';
const COMMITTED = 'export function total(items) {\n  return items.length;\n}\n';
/** The uncommitted change under review — the marker the briefing must carry. */
const MARKER = 'BROKEN_TOTAL_MARKER';
const WORKING = `export function total(items) {\n  // ${MARKER}\n  return items.length - 1;\n}\n`;

/**
 * A throwaway git repo with one committed file and an uncommitted edit to it.
 *
 * Local to this spec, like `diff.spec.ts`'s: the content and the assertions are
 * one thought. Registered on the line it is created rather than by the caller once
 * it is built (#180 — specs leaking temp dirs): registering after the `git` calls
 * would leak the folder on any machine where they fail.
 */
function tempGitProject(): string {
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-dispatch-')));
  const git = (args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore', windowsHide: true });
  };
  git(['init', '-b', 'main']);
  // Local identity: a CI runner with no global `user.email` cannot commit at all,
  // and the commit is what makes the working-tree edit a DIFF rather than a new file.
  git(['config', 'user.email', 'e2e@switchboard.test']);
  git(['config', 'user.name', 'switchboard e2e']);
  fs.writeFileSync(path.join(dir, FILE), COMMITTED);
  git(['add', '.']);
  git(['commit', '-m', 'fixture']);
  fs.writeFileSync(path.join(dir, FILE), WORKING);
  return dir;
}

test.describe.configure({ mode: 'serial' });

test.describe('dispatching a Code Reviewer (#948, §5.15)', () => {
  let a: LaunchedApp;

  test.afterEach(async () => {
    await a?.cleanup();
  });

  const dialog = (w: Page) => w.locator('[data-testid="dispatch-dialog"]');

  /** every live session the app knows, as the renderer sees them */
  async function liveSessions(w: Page): Promise<Array<{ id: string; title: string; folder: string }>> {
    return await w.evaluate(async () => {
      const rows = (await window.switchboard.sessions.list()) as Array<{
        id: string;
        identity: { title: string; folder: string; accentColor?: string };
      }>;
      return rows.map((r) => ({ id: r.id, title: r.identity.title, folder: r.identity.folder }));
    });
  }

  /**
   * Compare two paths as the same place, not as the same string.
   *
   * Belt and braces: main never rewrites a session's folder (`sessions:create`
   * validates it with `statSync` and stores it verbatim), so both sides of every
   * comparison below trace back to one `mkdtempSync` return and ought to be
   * byte-identical. The separator normalisation is for the day one of them goes
   * through something that does not agree about slashes; the case fold is
   * WINDOWS-ONLY, because on Linux two paths differing in case are two places
   * and folding them would only ever hide a bug.
   */
  const samePlace = (a: string, b: string): boolean => {
    const norm = (p: string): string => {
      const slashed = path.resolve(p).replace(/\\/g, '/');
      return process.platform === 'win32' ? slashed.toLowerCase() : slashed;
    };
    return norm(a) === norm(b);
  };

  /**
   * Open a collapsed turn the way a person reaches it: wheel the conversation
   * up until the turn's expander is on screen, then click it (issue 1959).
   *
   * ⚠️ A PLAIN `expander.click()` IS NOT THAT, and it is what flaked. The turn
   * sits at the top of a conversation whose long reply has filled the pane, so
   * the feed is following the tail. Playwright brings the button into view with
   * a programmatic scroll, which has no gesture behind it, and the feed's pin
   * rule reads a gesture-less scroll as the layout moving the view and puts a
   * pinned feed back on the tail (`feed-pin.ts`, #112). The click then landed
   * on the reply, or found the button out of the viewport, for 30 seconds. It
   * passed only when it happened to beat the pin's restore. Measured: with the
   * turn settled first and a plain click, 5 of 10 runs failed this way.
   *
   * A real wheel-up over the conversation is a gesture that can scroll up, so
   * the feed takes it as the reader's and lets go of the tail — the path a
   * user takes, which `feed.spec.ts` and `feed-tail-pin.spec.ts` drive the
   * same way. Hovered near the region's top-left corner rather than its centre:
   * the centre can sit over a block with its own scroller, which would take
   * the wheel instead of the conversation.
   */
  async function openTurn(w: Page, region: Locator, turn: Locator): Promise<void> {
    const expander = turn.locator('[data-feed-expander]').first();
    await region.hover({ position: { x: 12, y: 12 } });
    await w.mouse.wheel(0, -100_000);
    if ((await expander.count()) === 0) {
      await expect(turn).toBeInViewport({ timeout: 10_000 });
      await turn.click();
      return;
    }
    await expect(expander).toBeInViewport({ timeout: 10_000 });
    await expander.click();
  }

  test('spawns a peer whose first turn carries the diff, the task and the role', async () => {
    test.setTimeout(240_000);
    const folder = tempGitProject();
    a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    const project = path.basename(folder);

    await expect(w.getByText(project).first()).toBeVisible({ timeout: 25_000 });
    // LIVE, not merely present: a dispatch is resolved by LIVE session id, and an
    // unstarted card has none — the ⋯ row is absent for exactly that reason.
    await pollAsync(async () => {
      const s = await sessionStatuses(a);
      return s.size >= 1 && [...s.values()].every((v) => v !== 'suspended');
    }, 'the author session never came up live — a dispatch is resolved by LIVE id', 60_000);

    const before = await liveSessions(w);
    expect(before).toHaveLength(1);

    // ── the gesture: ⋯ → Dispatch… ─────────────────────────────────────────
    // By its title, like `slash-commands.spec.ts` — the ⋯ button's accessible name
    // is the one stable handle on it.
    await w.getByTitle('Session menu').click();
    const row = w.getByTestId('card-menu').getByTestId('card-dispatch');
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click();

    // ── the dialog: the three built-ins, Code Reviewer preselected ─────────
    await expect(dialog(w)).toBeVisible({ timeout: 20_000 });
    for (const id of ['builtin:code-reviewer', 'builtin:doc-writer', 'builtin:pr-author']) {
      await expect(w.locator(`[data-dispatch-template="${id}"]`)).toBeVisible();
    }
    // #946 put the built-ins first and Code Reviewer first among them, and that
    // order is the default a user should not have to choose.
    expect(
      await w.locator('[data-dispatch-template="builtin:code-reviewer"]').getAttribute('data-selected')
    ).toBe('yes');

    // ── WHERE IT WILL RUN, SAID BEFORE THE TURN IS SPENT (#949) ───────────
    // Dispatch v1 ships one workspace policy and the dialog names it, with the
    // real path — main's own resolve, which is the same call that decides where
    // the card actually lands. The basename rather than the whole string: a temp
    // dir round-trips through the app and the separators need not survive.
    await expect(w.getByTestId('dispatch-runs-in')).toContainText(project);

    // THE TASK LINE — the reason this dialog exists (#947's measurement: a session
    // started from a slash command reports its task as `"do it."`). Typed here, and
    // asserted below inside the briefing that actually reached the reviewer.
    const TASK = 'Rewrite total() as an index loop over items.';
    const CRITERIA = 'Every item is counted, including the last one.';
    await w.locator('[data-testid="dispatch-task"]').fill(TASK);
    await w.locator('[data-testid="dispatch-criteria"]').fill(CRITERIA);
    await w.locator('[data-testid="dispatch-go"]').click();
    await expect(dialog(w)).toBeHidden({ timeout: 20_000 });

    // ── A SECOND, LIVE SESSION: a full peer, not a subagent (§5.15) ────────
    await pollAsync(
      async () => (await liveSessions(w)).length >= 2,
      'the dispatch never produced a second live session',
      90_000
    );
    const after = await liveSessions(w);
    const reviewer = after.find((s) => !before.some((b) => b.id === s.id));
    expect(reviewer, 'a dispatched session must be its own session').toBeTruthy();
    // Named for its ROLE, so it is visibly not the author — the done-when's phrase.
    // Not simply "different from the author's title": a basename-titled second card
    // in the same folder would pass that and be indistinguishable on screen.
    expect(reviewer!.title).toContain('Code Reviewer');
    // ⚠️ AND IT RUNS IN THE AUTHOR'S OWN FOLDER — #949's done-when, and the only
    // place it can be proved rather than inferred: the unit suites see main's
    // answer and the renderer's call separately, never the folder a real card
    // ended up with. `same-folder` is the one workspace policy v1 carries out,
    // and the reason the other two are refused instead of quietly becoming this.
    const author = before[0];
    expect(samePlace(reviewer!.folder, author.folder)).toBe(true);
    expect(samePlace(reviewer!.folder, folder)).toBe(true);

    // ── THE BRIEFING IS ITS FIRST TURN, not a message awaiting a keypress ──
    //
    // SCOPED TO THE DISPATCHED CARD'S OWN PANEL. `[data-feed-block]` is
    // document-wide and two cards can render feeds side by side, so a bare
    // `.first()` would work today only because the author happens to have no user
    // turns — and would silently start asserting against the wrong feed the moment
    // a future version of this spec typed into the author first.
    // The handle is the feed region's own `aria-label`, which carries the session's
    // title (`feedView.regionLabelNamed`) — the same hook `feed-restore-position`
    // uses to tell two cards' feeds apart.
    const reviewerRegion = w.locator('[data-feed-region][aria-label*="Code Reviewer"]');
    const reviewerFeed = reviewerRegion.locator('[data-feed-block="user"]');
    await pollAsync(
      async () => (await reviewerFeed.count()) >= 1,
      'the dispatched session never received a first turn',
      60_000
    );
    const first = reviewerFeed.first();
    // LET THE REVIEWER'S TURN SETTLE FIRST (issue 1959). The fake answers the
    // briefing at once with the whole briefing echoed back, a reply thousands of
    // characters long under the turn this spec is about to open. Two real
    // conditions: main has filed the reviewer's result on the author (it does
    // that when, and only when, the reviewer's turn closes), and the reply is
    // rendered in the reviewer's own feed. After both, nothing else arrives in
    // this feed until the inject below. Settling alone did NOT fix the flake —
    // see `openTurn` for the part that did.
    await pollAsync(
      async () =>
        await w.evaluate(async (reviewerId) => {
          const list = (await window.switchboard.events.list()) as Array<{
            kind: string;
            dispatch?: { reviewer?: string };
          }>;
          return list.some((e) => e.kind === 'dispatch-result' && e.dispatch?.reviewer === reviewerId);
        }, reviewer!.id),
      "the reviewer's turn never closed — no result was filed for it",
      90_000
    );
    await expect(reviewerRegion.locator('[data-feed-block="assistant"]')).not.toHaveCount(0, {
      timeout: 30_000,
    });
    // A briefing is thousands of characters, so the feed collapses the turn and the
    // body is not in the DOM until it is opened — `context-drop.spec.ts` learned
    // this by asserting against `▸…click to expand`.
    await openTurn(w, reviewerRegion, first);

    const text = (await first.innerText()).replace(/\s+/g, ' ');
    // 1. It knows it is clean-room, which is the honesty rule stated to the reader
    //    that acts on it (#947's preamble).
    expect(text).toContain('clean-room');
    // 2. THE REAL DIFF, from the real repo, through the real git service. This is
    //    the assertion that would fail if the bundle were built from an empty
    //    package, a second git call, or nothing at all.
    expect(text).toContain(MARKER);
    // 3. THE TASK THE USER TYPED — not the transcript's opening prompt. The
    //    override's whole justification.
    expect(text).toContain(TASK);
    // 4. …and the criteria, which no transcript could have supplied.
    expect(text).toContain(CRITERIA);
    // 5. The ROLE, under its own heading, after the document — the order that keeps
    //    an unclosed fence in a template from swallowing the briefing.
    expect(text).toContain('Your instructions');
    expect(text).toContain('You are reviewing a change you did not write');

    // ══ THE LINEAGE (P2-E13-06, #951) — §5.15's "↳ Review of X" ══════════
    //
    // WHAT ONLY THIS CAN SEE. The units pin the nesting rule on `railOrder`, the
    // depth on the row, and the lineage's persistence — each against a map a test
    // wrote. None of them can see the one step that actually makes the parentage
    // TRUE: the dispatch gesture resolving the author's CARD id from its live id
    // and recording it. That join is two lines in `SessionGrid`'s `onDispatch` and
    // it is the whole feature if it is wrong.
    const reviewerCard = await pollAsync(async () => {
      const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        cardId: string;
        liveId?: string;
      }>;
      return cards.find((c) => c.liveId === reviewer!.id)?.cardId ?? null;
    }, 'the reviewer card never reported a live id');
    const reviewerRow = w
      .locator(`[data-rail-open="${reviewerCard}"]`)
      .locator('xpath=ancestor::*[contains(@class,"rail-row")][1]');
    await expect(reviewerRow).toHaveAttribute('data-rail-depth', '1', { timeout: 30_000 });
    // ...and the connector is on that row and only that row. The author is a root.
    await expect(w.locator(`[data-rail-lineage="${reviewerCard}"]`)).toHaveCount(1);

    // ══ THE ROUND-TRIP (P2-E13-05, #950) — Phase 2 exit criterion 5 ═══════
    //
    // WHAT ONLY THIS CAN SEE. The units pin the extraction, the feed's second
    // family, the inject's refusals and the row — each against stand-ins. None
    // of them can see the join: a status change on a real session reaching the
    // real `DispatchResults`, a real `StreamFeed` answering with the blocks a
    // real card is showing, a real `SiblingDelivery` putting them in a real
    // composer. That join is assembled in `main/index.ts`, the file with no
    // tests of its own, which is the same gap this spec's header is about.
    await openEventsDrawer(w);

    // The reviewer's turn ends and the row lands on the AUTHOR — which is the
    // first done-when and the whole point. The handle carries the REVIEWER's
    // live id, so a row that had been filed on the reviewer's own card, or
    // built from the wrong session's feed, would not match.
    const resultRow = w.locator(`[data-event-dispatch="${reviewer!.id}"]`);
    await expect(resultRow).toBeVisible({ timeout: 90_000 });
    const authorRow = w.locator(`.event-row[data-event-kind="dispatch-result"]`).first();
    // ⚠️ THE ROW IS THE AUTHOR'S. The title a row prints is its SESSION's, and
    // this one's session is the author — so the card named here is the one that
    // asked for the review, not the one that wrote it.
    await expect(authorRow).toContainText(author.title);
    await expect(authorRow).toContainText('Code Reviewer');
    // §5.15's example row says "3 findings". Four probe runs of one prompt
    // enumerated four different ways and the one self-reported count in them
    // pointed at the wrong thing, so the row counts nothing — see
    // `spike/findings/e13-950-review-last-turn.md`.
    await expect(authorRow).not.toContainText(/\d+ findings/);

    // ── ONE CLICK, AND IT LANDS IN THE AUTHOR'S COMPOSER ─────────────────
    await w.locator(`[data-event-inject="${reviewer!.id}"]`).click();
    // THE ROW ITSELF CARRIES THE OUTCOME, not one surface's component state:
    // main re-raises it `delivered`, so the button is gone on every Events
    // surface and the row says where the block went — WAITING, not sent, which
    // is §5.4's rule read back to the user who just pressed the button.
    // On the ROW, not on `resultRow` — that handle is the actions box; the
    // sentence is the row's own status line, one level up.
    await expect(authorRow).toContainText('waiting in this session', { timeout: 30_000 });
    await expect(w.locator(`[data-event-inject="${reviewer!.id}"]`)).toHaveCount(0);

    // ⚠️ THE RAIL IS WHERE IT IS VISIBLE FIRST, and that is not a detour. Both
    // cards are in one folder, so E12-05 auto-groups them into one STACKED
    // dockview group and only the active tab's panel is mounted — the author's
    // composer does not exist in the DOM while the reviewer is on top. That is
    // exactly #765's "a card that is collapsed" case, which is why the ack
    // carries `shown` at all, and the rail's waiting mark is the app's answer
    // to it. Asserting it here also makes the next step honest: the block has
    // to survive being placed on a card nobody is looking at.
    const authorCard = await pollAsync(async () => {
      const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
        cardId: string;
        liveId?: string;
      }>;
      return cards.find((c) => c.liveId === author.id)?.cardId ?? null;
    }, 'the author card never reported a live id');
    await expect(w.locator(`[data-rail-waiting="${authorCard}"]`)).toHaveText('1', { timeout: 30_000 });

    // Now go and look, which is what the user does next.
    await w.locator(`[data-rail-open="${authorCard}"]`).click();

    // §5.4's rule, on the real app: an attributed block WAITING, not a turn that
    // ran. The fake echoes every submitted turn into the feed, so a submit would
    // put this text in a user block — and the assertion below that it does not
    // is the safety property, not a detail.
    const held = w.locator('[data-sibling-message]');
    await expect(held).toBeVisible({ timeout: 30_000 });
    // THE REVIEWER'S OWN WORDS, carried the whole way: the fake answers a prompt
    // with `FAKE-REPLY: <the prompt>`, so the marker from the real git diff that
    // went out in the briefing has come back through the reviewer's last turn.
    // A stub, an empty report or the wrong session's feed all fail here.
    await expect(held).toContainText(MARKER, { timeout: 30_000 });
    // Attributed to the session that wrote it — `formatSiblingPrompt`'s header,
    // unchanged, because an injected finding IS an ordinary sibling message.
    await expect(held).toContainText('From @');

    // NOTHING RAN. The author's session is still idle and no user turn carries
    // the report: the human's Enter is still owed, which is the exit criterion's
    // own last clause.
    //
    // SCOPED TO THE AUTHOR'S FEED, which is the one on screen now — the click
    // above made its panel the active tab of the stacked group, so the
    // reviewer's briefing turn (which also carries the marker) is no longer in
    // the DOM to be counted by accident. The fake echoes every submitted turn
    // into the feed, so a submit would put this text in a user block here.
    //
    // COUNTED, NOT MATCHED ON TEXT. A report is thousands of characters, so the
    // Feed collapses the turn and its body is not in the DOM until it is opened
    // — the same lesson the briefing assertion above learned. A `hasText` filter
    // would therefore find nothing whether or not the turn had run, which is a
    // safety assertion that cannot fail. The author has had no user turn at all
    // up to this point, so the honest test is the count.
    await w.waitForTimeout(1_500);
    const authorFeed = w.locator(`[data-feed-region][aria-label*="${project}"]`);
    await expect(authorFeed).toHaveCount(1);
    const authorTurns = authorFeed.locator('[data-feed-block="user"]');
    await expect(authorTurns).toHaveCount(0);
    expect((await sessionStatuses(a)).get(project)).toBe('idle');

    // ── AND THE HUMAN'S ENTER IS WHAT SENDS IT ───────────────────────────
    //
    // The positive control for the zero above, and the exit criterion's last
    // clause: the findings reach the author's CONVERSATION, but only because a
    // person pressed a key. Without this, the zero would also pass on a build
    // where the block never arrived at all.
    const box = w
      .locator('[data-composer-dropzone]', { has: w.locator('[data-sibling-message]') })
      .locator('textarea');
    await box.click();
    await box.press('Enter');
    await expect(authorTurns).toHaveCount(1, { timeout: 30_000 });
    const sent = authorTurns.first();
    // The same settle as the briefing's: the fake echoes this long turn back at
    // once, and it is the only reply the author has had.
    await expect(authorFeed.locator('[data-feed-block="assistant"]')).not.toHaveCount(0, {
      timeout: 30_000,
    });
    if ((await sent.locator('[data-feed-expander]').count()) > 0) await openTurn(w, authorFeed, sent);
    const sentText = (await sent.innerText()).replace(/\s+/g, ' ');
    // The reviewer's words, in the author's conversation.
    expect(sentText).toContain(MARKER);
    // …wearing `formatSiblingPrompt`'s header, which tells the author's agent
    // that a person reviewed this before letting it through.
    expect(sentText).toContain('The user reviewed it and sent it on to you');
    await expect(held).toHaveCount(0);

    // ══ EPHEMERAL BY DEFAULT (#951) ══════════════════════════
    //
    // ⚠️ ASSERTED LAST, AND AGAINST THE REAL DEFAULT. The shipped policy is
    // `linger` — thirty seconds after the report is handed over — and this is the
    // only place the timer, the store subscription and dockview's own removal all
    // run for real, so pinning it against a shortened setting would test a
    // configuration nobody has. The wait is long, which is why it is at the END:
    // every assertion above has already spent wall-clock on the same click.
    //
    // ORDERING IS THE POINT rather than a detail. The retire is triggered BY the
    // delivery, so the reviewer was alive while `SiblingDelivery` resolved the
    // sender — which is why the injected block above says `From @<name>` and not
    // "(unknown session)". #950's own header left that warning for this item.
    await expect(w.locator(`[data-rail-open="${reviewerCard}"]`)).toHaveCount(0, {
      timeout: 60_000,
    });
    // ...and it took nothing with it: the author is still here, still a root, and
    // the findings are in its conversation where step above put them.
    await expect(w.locator(`[data-rail-open="${authorCard}"]`)).toHaveCount(1);
    await expect(w.locator('[data-rail-lineage]')).toHaveCount(0);
    await expect(authorTurns).toHaveCount(1);
  });

  // ── #1378: A BRIEFING THAT EXPIRED BEFORE ITS CARD STARTED ────────────────
  //
  // The real lifetime is 15 minutes; `SWITCHBOARD_DISPATCH_TTL_MS` (unpackaged
  // builds only) shrinks it to 1 ms, so the card's FIRST start finds the briefing
  // already expired — the same state a card that sat hidden for 15 minutes, or a
  // Try again after them, reaches. It used to start an ordinary session on the
  // default AI with no briefing. It must say so instead, and offer Dispatch again.
  test('an expired briefing is refused in plain words, and Dispatch again reopens the dialog (#1378)', async () => {
    test.setTimeout(180_000);
    const folder = tempGitProject();
    a = await launchApp({
      seedFolder: folder,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_DISPATCH_TTL_MS: '1' },
    });
    const w = a.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await pollAsync(async () => {
      const s = await sessionStatuses(a);
      return s.size >= 1 && [...s.values()].every((v) => v !== 'suspended');
    }, 'the author session never came up live', 60_000);
    const before = await liveSessions(w);
    expect(before).toHaveLength(1);

    await w.getByTitle('Session menu').click();
    await w.getByTestId('card-menu').getByTestId('card-dispatch').click();
    await expect(dialog(w)).toBeVisible({ timeout: 20_000 });
    await w.locator('[data-testid="dispatch-go"]').click();
    await expect(dialog(w)).toBeHidden({ timeout: 20_000 });

    // THE CARD SAYS SO — the briefing expired, plainly, with no Try again
    const card = w.locator('[data-testid="card-overlay"]', { hasText: 'expired' });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText('15 minutes');
    await expect(card).toContainText("won't start without its briefing");
    await expect(card.getByRole('button', { name: 'Try again' })).toHaveCount(0);

    // ...and NOTHING STARTED on any AI: still exactly the author's one session
    await w.waitForTimeout(1_500);
    expect(await liveSessions(w)).toHaveLength(1);

    // Dispatch again: the same dialog, from the same session, on the same role
    const again = card.getByTestId('card-dispatch-again');
    await expect(again).toBeVisible();
    await again.click();
    await expect(dialog(w)).toBeVisible({ timeout: 20_000 });
    expect(
      await w.locator('[data-dispatch-template="builtin:code-reviewer"]').getAttribute('data-selected')
    ).toBe('yes');
  });

  // ── #1400: A DISPATCHED CARD THAT NEVER STARTED BEFORE A QUIT ─────────────
  //
  // A card starts the moment it is on screen, so "never tried to start before
  // the quit" cannot be driven directly. It is the same saved state as a card
  // that DID start, minus its session record: the panel params (dispatchId,
  // dispatchedAs) are in the layout and main has no record of the card. So the
  // spec dispatches for real, quits, deletes that one record, and relaunches.
  // The real wiring this pins, which the units cannot: the facts the renderer
  // wrote into the SAVED LAYOUT survive the quit and carry no briefing, and the
  // relaunch starts nothing on the card's behalf — measured 2026-10-21, such a
  // card is pruned from the restored layout, not started plain.
  test('a dispatched card with no record never starts plain after a relaunch; its saved facts carry no briefing (#1400); the loss is announced, a plain dropped card is not (#1417)', async () => {
    test.setTimeout(240_000);
    const folder = tempGitProject();
    const first = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    a = first;
    const w = first.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await pollAsync(async () => {
      const s = await sessionStatuses(first);
      return s.size >= 1 && [...s.values()].every((v) => v !== 'suspended');
    }, 'the author session never came up live', 60_000);

    await w.getByTitle('Session menu').click();
    await w.getByTestId('card-menu').getByTestId('card-dispatch').click();
    await expect(dialog(w)).toBeVisible({ timeout: 20_000 });
    await w.locator('[data-testid="dispatch-go"]').click();
    await expect(dialog(w)).toBeHidden({ timeout: 20_000 });
    await pollAsync(
      async () => (await liveSessions(w)).length >= 2,
      'the dispatch never produced a second live session',
      90_000
    );
    // let the layout save land with the new panel in it — waited for on disk,
    // not for a fixed 2 s (issue 1677)
    await expectSaved(
      first.home,
      (ws) =>
        Object.values(persistedLayout(ws).panels ?? {}).some((p) => typeof p.params?.dispatchId === 'string'),
      'the dispatched card in the layout'
    );
    await first.close();

    // THE FACTS ARE IN THE SAVED LAYOUT — the AI, the role, the sender; no briefing
    const ws = readWorkspaceFile(first.home);
    const panels = persistedLayout(ws).panels ?? {};
    const dispatched = Object.values(panels).filter((p) => typeof p.params?.dispatchId === 'string');
    expect(dispatched, 'the saved layout holds exactly one dispatched card').toHaveLength(1);
    const params = dispatched[0].params ?? {};
    const facts = params.dispatchedAs as Record<string, unknown> | undefined;
    expect(facts?.templateId).toBe('builtin:code-reviewer');
    expect(typeof facts?.aiName).toBe('string');
    expect(typeof facts?.fromId).toBe('string');
    expect(JSON.stringify(params)).not.toContain(MARKER);
    expect(JSON.stringify(params)).not.toContain('clean-room');

    // ...and the card is made to look as if it never started: no record
    const cardId = params.cardId as string;
    const records = ws.sessions ?? [];
    expect(records.some((r) => r.id === cardId), 'the dispatched card had a record to remove').toBe(true);
    ws.sessions = records.filter((r) => r.id !== cardId);
    // #1417's negative, in the SAME restore: a second dropped card that was NOT
    // a dispatch — the dispatched panel's definition minus its dispatch params,
    // under a card id with no record, shown in the same group. It is pruned by
    // the same verdict in the same synchronous step as the dispatched one, so
    // the moment the notice is up this card has already been judged.
    const layout = persistedLayout(ws) as unknown as {
      grid: { root: unknown };
      panels: Record<string, { id: string; params?: Record<string, unknown> }>;
    };
    const dispatchedPanelId = `session-${cardId}`;
    const ghostId = 'e2e-ghost-plain-card';
    const plainParams: Record<string, unknown> = { ...params, cardId: ghostId };
    delete plainParams.dispatchId;
    delete plainParams.dispatchedAs;
    layout.panels[`session-${ghostId}`] = {
      ...layout.panels[dispatchedPanelId],
      id: `session-${ghostId}`,
      params: plainParams,
    };
    const holder = (function find(n: unknown): { views: string[] } | null {
      const node = n as { type?: string; data?: unknown };
      if (node?.type === 'leaf') {
        const g = node.data as { views?: string[] };
        return g?.views?.includes(dispatchedPanelId) ? (g as { views: string[] }) : null;
      }
      for (const c of Array.isArray(node?.data) ? node.data : []) {
        const hit = find(c);
        if (hit) return hit;
      }
      return null;
    })(layout.grid.root);
    expect(holder, 'the dispatched card sits in a grid group').not.toBeNull();
    holder!.views.push(`session-${ghostId}`);
    writeWorkspaceFile(first.home, ws);

    a = await launchApp({ home: first.home, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w2 = a.window;
    await expect(w2.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });

    // THE CARD IS NOT RESTORED AT ALL — a session panel with no record behind it
    // is dropped from the restored layout — and above all nothing starts in its
    // place: no Code Reviewer session on the default AI, briefed or not. (Main's
    // named refusal for the facts is for the one restore that keeps such a
    // panel, when the known-cards read is refused; the units pin that.)
    await w2.waitForTimeout(3_000);
    await expect(w2.locator('.dv-tab', { hasText: 'Code Reviewer' })).toHaveCount(0);
    const live = await liveSessions(w2);
    expect(live.filter((s) => s.title.includes('Code Reviewer'))).toHaveLength(0);

    // #1417: ...BUT THE LOSS IS SAID. The Events drawer's notice slot names the
    // AI and the sender, from the card's saved facts — one row, for the one
    // dispatch (NOT for the plain card dropped beside it), and no briefing
    // anywhere in it.
    expect(typeof facts?.fromName, 'the saved facts name the sender').toBe('string');
    await openEventsDrawer(w2);
    const notice = w2.locator('[data-events-notice="lost-dispatch"]');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    const rows = notice.locator('[data-lost-dispatch]');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-lost-dispatch', cardId);
    await expect(rows.first()).toContainText(
      `A dispatch to ${String(facts?.aiName)} from “${String(facts?.fromName)}” was lost before it started.`
    );
    await expect(notice).not.toContainText(MARKER);
    // ...and the plain card was dropped too, silently, with nothing started for it
    expect(live.some((s) => s.id === ghostId)).toBe(false);
    // dismiss-only: Got it takes the row, and the notice with it
    await rows.first().getByRole('button').click();
    await expect(notice).toHaveCount(0);
  });
});
