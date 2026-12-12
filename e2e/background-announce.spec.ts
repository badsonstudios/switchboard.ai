// A finished turn with a background job still running is not announced as
// finished (#1764).
//
// #1752 made the window say "background" for such a session; the notifier in
// main went on announcing its `done` (the beep, the taskbar flash, every rule).
// `BackgroundDoneHold` now holds that `done` back. The CLI's own wake turn,
// when the job ends, is what gets announced, once; a job whose end starts no
// turn is announced after a quiet window instead.
//
// What reaches the notifier is read off the per-session SOUND rule's log line:
// with session sounds on, that rule fires for every `done` at every visibility
// (`rules.ts`'s `defaultRules`), so no OS focus games are needed. The hold's
// own lines say why nothing went out. The state machine is
// `background-done-hold.test.ts`'s; this proves the wiring in a real app.
//
// Driven by the fake stream CLI's `!bg` (job ends, the CLI wakes the session:
// the shape #1752's probe measured) and `!bgquiet` (job ends, nothing follows).
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  findFile,
  launchApp,
  LaunchedApp,
  openEventsDrawer,
  poll,
  streamPrompter,
  tempProjectFolder,
} from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

interface CueLine {
  cardId: string;
  kind: string;
}

function lines<T>(home: string, msg: string): T[] {
  const f = findFile(home, 'switchboard.log');
  if (!f) return [];
  return fs
    .readFileSync(f, 'utf8')
    .split('\n')
    .filter((l) => l.includes(`"${msg}"`))
    .map((l) => JSON.parse(l) as T);
}

const doneCues = (home: string): CueLine[] =>
  lines<CueLine>(home, 'sound rule fired').filter((c) => c.kind === 'done');
const HELD = 'finished turn held: a background job is still running';
const QUIET_RELEASE = 'background job ended and no turn followed: releasing the finished turn';
// the wake turn's first frame stopped the quiet window: no second announcement
// can come from it, which is what makes "exactly one" below a final count
const TALKING = 'background job ended and the session is talking: no quiet-window release';

const tab = (w: Page, title: string) =>
  w.locator('.dv-tabs-container .dv-tab').filter({ hasText: title }).locator('.identity-tab');

const JOB = 'Build the release bundle';

test.describe('a background session is not announced as finished (#1764)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await launched?.cleanup();
  });

  async function start(): Promise<{ w: Page; title: string; cardId: () => Promise<string> }> {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const title = path.basename(folder);
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
    // per-session sounds on: the rule whose line we read
    await w.locator('[data-testid="session-sounds"]').click();
    const cardId = async (): Promise<string> => {
      const cards = await w.evaluate(() => window.switchboard.sessions.cards());
      return cards.find((c) => c.title === title)!.cardId;
    };
    return { w, title, cardId };
  }

  test('held while the job runs; the wake turn after it is announced once', async () => {
    test.setTimeout(120_000);
    const { w, title, cardId } = await start();
    const home = a!.home;

    await streamPrompter(a!)(title, `!bg 8 ${JOB}`);
    await expect(w.getByText(`BACKGROUND-STARTED: ${JOB}`)).toBeVisible({ timeout: 30_000 });
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('background', { timeout: 15_000 });
    // the turn's end reached the hold, and nothing went to the notifier
    await poll(() => (lines(home, HELD).length > 0 ? true : null), 15_000);
    expect(doneCues(home)).toEqual([]);

    // the job ends; the session reports back by itself and finishes
    await expect(w.getByText(`BACKGROUND-DONE: ${JOB}`)).toBeVisible({ timeout: 40_000 });
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('waiting for you', { timeout: 15_000 });
    const fired = await poll(() => {
      const c = doneCues(home);
      return c.length > 0 ? c : null;
    }, 15_000);
    expect(fired).toHaveLength(1);
    expect(fired[0].cardId).toBe(await cardId());
    // announced by the wake turn; the fallback was stopped, not merely not yet run
    expect(lines(home, TALKING)).toHaveLength(1);
    expect(lines(home, QUIET_RELEASE)).toEqual([]);
  });

  test('a job whose end starts no turn is announced once, after the quiet window', async () => {
    test.setTimeout(120_000);
    const { w, title, cardId } = await start();
    const home = a!.home;
    // The user is in ANOTHER session. A finished card in front of someone using
    // the window counts as looked at (`lib/seen`, way 3), and a looked-at row is
    // deliberately not called out after the job ends.
    const other = tempProjectFolder();
    await a!.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, other);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(w.getByText(path.basename(other)).first()).toBeVisible({ timeout: 25_000 });
    await w.getByRole('tab', { name: new RegExp(path.basename(other)) }).click();

    await streamPrompter(a!)(title, `!bgquiet 8 ${JOB}`);
    // its card is the tab BEHIND the other session, so its Feed is not in the
    // page; its tab label is
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('background', { timeout: 30_000 });
    await poll(() => (lines(home, HELD).length > 0 ? true : null), 15_000);
    expect(doneCues(home)).toEqual([]);

    // the list empties and nothing follows: "waiting for you", and one announcement
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('waiting for you', { timeout: 30_000 });
    await poll(() => (lines(home, QUIET_RELEASE).length > 0 ? true : null), 20_000);
    const fired = await poll(() => {
      const c = doneCues(home);
      return c.length > 0 ? c : null;
    }, 15_000);
    expect(fired).toHaveLength(1);
    expect(fired[0].cardId).toBe(await cardId());
  });

  // #1773: the Events panel and the Ctrl+Space queue read the feed, which still
  // files the held `done` row; they used to list it while the job ran.
  test('the Events panel and Ctrl+Space leave it out while the job runs', async () => {
    test.setTimeout(120_000);
    const { w, title } = await start();
    const home = a!.home;
    // the user is in ANOTHER session, for the reason the quiet-window test
    // gives: the finished row must stay unlooked-at, the case the queue walks to
    const folder = tempProjectFolder();
    await a!.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, folder);
    const otherTitle = path.basename(folder);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(w.getByText(otherTitle).first()).toBeVisible({ timeout: 25_000 });
    await w.getByRole('tab', { name: new RegExp(otherTitle) }).click();
    await openEventsDrawer(w);
    const rows = w.locator('aside [data-event-kind]');
    await expect(rows).toHaveCount(0);

    // long enough to look at the panel and press the hotkey under full-suite load
    await streamPrompter(a!)(title, `!bgquiet 20 ${JOB}`);
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('background', { timeout: 30_000 });
    // the turn's end has been filed by now: the hold's line is written as the
    // feed's row reaches the notifier
    await poll(() => (lines(home, HELD).length > 0 ? true : null), 15_000);
    await expect(rows).toHaveCount(0);
    await expect(w.locator('aside [data-next="true"]')).toHaveCount(0);
    await w.keyboard.press(`${MOD}+Space`);
    await expect(w.locator('.dv-active-tab')).toContainText(otherTitle);
    // still mid-job: everything above was read while it ran
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('background');

    // the job ends and nothing follows: the finished row is listed after all
    await expect(tab(w, title).locator('[data-tab-state]')).toHaveText('waiting for you', { timeout: 40_000 });
    await expect(rows).toHaveCount(1, { timeout: 15_000 });
    await expect(rows.first()).toContainText(title);
  });
});
