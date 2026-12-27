// A minimized session stays minimized (issue 2200), in the real app.
//
// The rules are unit tests (`lib/ladder.test.ts`, `lib/reveal-watch.test.ts`).
// What only the real app shows is the ORDER things reach the window in, which
// is what went wrong: a finished turn's row is pushed, while the session's
// "done" comes with a round trip that the push only starts. Asked in between,
// "is it in the background?" was answered no, and the card came back.
//
// The fake AI and no real turns. `!bg` is a background command, `!bglate` one
// that is listed only after the turn's end, `!monitor` a Monitor whose ticks
// each start a turn, `!wakeup` a scheduled wakeup, `!workers` a background
// subagent.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { findFile, launchApp, LaunchedApp, poll, pollAsync, rungOf, streamPrompter } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { makePm, startJob } from './fixtures/pm-job';

test.afterAll(async () => teardown());

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const JOB = 'Watch the build';

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore', windowsHide: true });
};

/** The reveal lines of the log, oldest first: `[reveal] ...`. */
function revealLines(home: string): string[] {
  const f = findFile(home, 'switchboard.log');
  if (!f) return [];
  return fs
    .readFileSync(f, 'utf8')
    .split('\n')
    .filter((l) => l.includes('[reveal]'))
    .map((l) => {
      const e = JSON.parse(l) as { level: string; message: string };
      expect(e.level).toBe('info');
      return e.message;
    });
}

const tab = (w: Page, title: string): Locator => w.locator('.dv-tabs-container .dv-tab').filter({ hasText: title });

async function palette(w: Page, title: string): Promise<void> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await w.getByPlaceholder('Type a command or a session name…').fill(title);
  await w.keyboard.press('Enter');
}

/** Bring it to the front, then fold it away with the command a user has for it. */
async function minimize(w: Page, title: string): Promise<void> {
  await expect(w.getByPlaceholder(new RegExp(`^Message ${title}`))).toBeVisible();
  await palette(w, 'Collapse session');
  await expect(tab(w, title)).toHaveCount(0);
  await expect.poll(() => rungOf(w, title)).toBe('collapsed');
}

const cardOf = (w: Page, title: string): Promise<{ cardId: string; liveId: string }> =>
  pollAsync(async () => {
    const cards = await w.evaluate(() => window.switchboard.sessions.cards());
    const c = cards.find((x) => x.title === title);
    return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
  }, `no live session for "${title}"`);

const statusOf = (w: Page, title: string): Promise<string | undefined> =>
  w.evaluate(async (t) => (await window.switchboard.sessions.cards()).find((c) => c.title === t)?.status, title);

/** What the session's AI has said so far, whether or not its card is open. */
const saidIn = (w: Page, title: string): Promise<string> =>
  w.evaluate(async (t) => {
    const live = (await window.switchboard.sessions.cards()).find((c) => c.title === t)?.liveId;
    return live ? JSON.stringify(await window.switchboard.transcripts.blocks(live)) : '';
  }, title);

/** Longer than the reveal waits before it acts, with a slow runner in mind. */
const longEnough = (w: Page): Promise<void> => w.waitForTimeout(1_500);

test.describe('a minimized session with work in the background (issue 2200)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  /** Two sessions the user started: `quiet`, minimized, and `front`, which the user is in. */
  const two = async (): Promise<{ w: Page; quiet: string; front: string }> => {
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    const quiet = path.basename(folder);
    await cardOf(w, quiet);
    const other = tempProjectFolder();
    await a.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, other);
    await w.getByRole('button', { name: '+ session' }).click();
    const front = path.basename(other);
    await cardOf(w, front);
    await tab(w, quiet).click();
    await minimize(w, quiet);
    await w.getByPlaceholder(new RegExp(`^Message ${front}`)).click();
    return { w, quiet, front };
  };

  // [what it is, the prompt, what it says when the turn that is held is over, what it says at the very end]
  const kinds: Array<[string, string, string, string]> = [
    ['a background command', `!bg 9 ${JOB}`, 'BACKGROUND-STARTED', 'BACKGROUND-DONE'],
    ['a Monitor, at each tick', `!monitor 12 ${JOB}`, 'MONITOR-TICK 2', 'BACKGROUND-DONE'],
    ['a background subagent', '!workers 9 -', 'WORKERS-STARTED', 'WORKERS-DONE'],
    ['a scheduled wakeup', '!wakeup 9', 'WAKEUP-SCHEDULED', 'WOKEN'],
  ];
  for (const [what, prompt, held, end] of kinds) {
    test(`${what}: it stays minimized while that runs, and comes back when it is finished`, async () => {
      test.setTimeout(120_000);
      const { w, quiet, front } = await two();
      const box = w.getByPlaceholder(new RegExp(`^Message ${front}`));
      await streamPrompter(a!)(quiet, prompt);
      await expect.poll(() => saidIn(w, quiet), { timeout: 20_000 }).toContain(held);
      await expect.poll(() => statusOf(w, quiet)).toBe('done');
      await longEnough(w);
      expect(await saidIn(w, quiet), 'the check must be made while it still runs').not.toContain(end);
      expect(await rungOf(w, quiet)).toBe('collapsed');
      await expect(tab(w, quiet)).toHaveCount(0);

      await expect.poll(() => saidIn(w, quiet), { timeout: 30_000 }).toContain(end);
      // the default setting puts a finished session back, and leaves the keyboard alone
      await expect(tab(w, quiet)).toHaveCount(1, { timeout: 10_000 });
      await expect(box).toBeFocused();

      const { cardId, liveId } = await cardOf(w, quiet);
      const lines = await poll(() => {
        const l = revealLines(a!.home).filter((x) => x.includes(cardId));
        return l.some((x) => x.includes('brought back')) ? l : null;
      });
      expect(lines.filter((l) => l.includes('brought back'))).toHaveLength(1);
      expect(lines.at(-1)).toContain('background=no');
      expect(lines[0]).toContain('left minimized');
      expect(lines[0]).toContain('background=yes');
      for (const l of lines) {
        expect(l).toContain(liveId);
        expect(l).toContain(' done ');
        expect(l).toContain('smart');
        expect(l).not.toContain(JOB);
      }
    });
  }

  test('done first, the background list a moment after it: it stays minimized', async () => {
    test.setTimeout(120_000);
    const { w, quiet } = await two();
    await streamPrompter(a!)(quiet, `!bglate 20 ${JOB}`);
    await expect.poll(() => saidIn(w, quiet), { timeout: 20_000 }).toContain('BACKGROUND-STARTED');
    await expect(w.locator('nav [data-rail-title]').filter({ hasText: quiet })).toBeVisible();
    await expect
      .poll(async () => Object.keys(await w.evaluate(() => window.switchboard.sessions.backgroundTasks())).length)
      .toBe(1);
    await longEnough(w);
    expect(await rungOf(w, quiet)).toBe('collapsed');
    await expect(tab(w, quiet)).toHaveCount(0);
  });
});

interface Answer {
  ok: boolean;
  reason?: string;
}

test.describe('a minimized worker of a PM session (issue 2200)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  /**
   * Its row, in the list on the left or in the strip across the top. Under a PM
   * session the word in the left list is its item's stage (issue 2198), so there
   * the session's own state is read off the row and off what it says on hover.
   */
  const row = (w: Page, title: string): Locator =>
    w
      .locator('nav .rail-row, [data-strip-pill]')
      // a worker session's row is its item's line, by the item's title: its own name is in what it says aloud
      .filter({ has: w.locator(`[data-rail-open][aria-label*="${title}"], [data-strip-pill-title]:has-text("${title}")`) });
  /** What the PM session's board says of the item right now. */
  const boardSays = (w: Page): Locator => w.locator('[data-pm-row="77"] [data-pm-now]');
  const frontTabs = (w: Page): Locator => w.locator('.dv-tabs-container .dv-active-tab');
  const askedInWorker = (w: Page): Locator => w.locator('[data-question-index="0"]:visible');
  const askedInPm = (w: Page): Locator => w.locator('[data-worker-asks]:visible [data-worker-asks-who]');

  const call = async (seam: string, from: string, ...args: unknown[]): Promise<void> => {
    const r = await a!.app.evaluate(
      (_e, [name, caller, rest]) =>
        (globalThis as unknown as Record<string, (c: string, ...r: unknown[]) => Answer | Promise<Answer>>)[name](
          caller,
          ...rest
        ),
      [seam, from, args] as const
    );
    expect(r.ok, r.reason).toBe(true);
  };

  /**
   * A PM session with one worker, which the user has opened once and minimized;
   * and a session of the user's own. Each was in a pane of its own, so what
   * comes back can be SEEN: in one pane it would be a tab behind the others.
   */
  const running = async (place: 'left' | 'top'): Promise<{ w: Page; pm: string; mine: string }> => {
    const base = tempProjectFolder();
    const repo = path.join(base, 'quiet-pm');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    const tree = path.join(base, 'quiet-wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/one', tree);
    a = await launchApp({ seedFolder: repo, env: { SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' } });
    const w = a.window;
    const pm = await cardOf(w, 'quiet-pm');
    await makePm(a, pm.cardId);
    await startJob(a, pm, { words: 'Do the tickets', typed: true });
    // The job's first turn ends at once, and half a second later the setting
    // takes the user to that session: it is on screen. That must be over before
    // anything here goes by which session is in front ("Collapse session").
    await poll(() => (revealLines(a!.home).some((l) => l.includes(pm.cardId) && l.includes('gone to')) ? true : null));
    const added = await a.app.evaluate(
      (_e, caller) =>
        (
          globalThis as unknown as { __switchboardPm: { addItems: (c: string, i: Record<string, unknown>) => Answer } }
        ).__switchboardPm.addItems(caller, { items: [{ id: '77', title: 'The save button' }] }),
      pm.liveId
    );
    expect(added.ok, added.reason).toBe(true);
    await call('__switchboardStartSession', pm.liveId, { folder: tree, prompt: 'Do it', name: 'W-quiet', item: '77' });
    await cardOf(w, 'W-quiet');
    await expect.poll(() => statusOf(w, 'W-quiet'), { timeout: 20_000 }).toBe('done');

    const other = tempProjectFolder();
    await a.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [dir] });
    }, other);
    await w.getByRole('button', { name: '+ session' }).click();
    const mine = path.basename(other);
    await cardOf(w, mine);

    if (place === 'top') await w.locator('[data-placement="top"]').click();
    // opened once, by its row, as the user did; then folded away again
    await palette(w, 'W-quiet');
    await w.locator('[data-layout-preset="columns3"]').click();
    await expect(frontTabs(w)).toHaveCount(3);
    await minimize(w, 'W-quiet');
    return { w, pm: 'quiet-pm', mine };
  };

  for (const place of ['left', 'top'] as const) {
    test(`sessions list ${place}: its own turns never bring it back; a question brings the PM session`, async () => {
      test.setTimeout(180_000);
      const { w, pm, mine } = await running(place);
      const prompt = streamPrompter(a!);
      const box = w.getByPlaceholder(new RegExp(`^Message ${mine}`));

      await tab(w, pm).click();
      await w.locator('[data-vtab="pm-board"]').click();
      await expect(boardSays(w)).toHaveAttribute('data-pm-now', 'turnEnded');

      // ── a background command: the turn is over and it runs on ─────────────────
      await prompt('W-quiet', `!bg 6 ${JOB}`);
      await expect.poll(() => saidIn(w, 'W-quiet'), { timeout: 20_000 }).toContain('BACKGROUND-STARTED');
      await expect(row(w, 'W-quiet')).toHaveAttribute('data-session-status', 'background');
      if (place === 'left') {
        await expect(row(w, 'W-quiet').locator('[data-rail-state]')).toHaveAttribute('title', `Waiting on: ${JOB}`);
      } else {
        await expect(row(w, 'W-quiet').locator('[data-strip-pill-state]')).toHaveText('background');
      }
      await expect(boardSays(w)).toHaveAttribute('data-pm-now', 'background');
      await longEnough(w);
      expect(await rungOf(w, 'W-quiet')).toBe('collapsed');

      // ── it finishes for real ──────────────────────────────────────────────────
      await expect.poll(() => saidIn(w, 'W-quiet'), { timeout: 30_000 }).toContain('BACKGROUND-DONE');
      await expect.poll(() => statusOf(w, 'W-quiet')).toBe('done');
      await longEnough(w);
      expect(await rungOf(w, 'W-quiet')).toBe('collapsed');
      await expect(tab(w, 'W-quiet')).toHaveCount(0);
      // it is the row and the board that say so
      await expect(row(w, 'W-quiet')).toHaveAttribute('data-session-status', 'waiting');
      if (place === 'top') {
        await expect(row(w, 'W-quiet').locator('[data-strip-pill-state]')).toHaveText('waiting for you');
      }
      await expect(boardSays(w)).toHaveAttribute('data-pm-now', 'turnEnded');

      // ── the PM session is minimized as well, so that it can be seen to come ───
      await w.locator('[data-vtab="feed"]:visible').first().click();
      await palette(w, pm);
      await minimize(w, pm);
      await box.click();
      await w.keyboard.type('half a sentence');

      // ── nothing else brings it back either ────────────────────────────────────
      const worker = await cardOf(w, 'W-quiet');
      await w.evaluate((id) => window.switchboard.sessions.setTaskLabel(id, 'Renamed'), worker.cardId);
      await prompt('W-quiet', 'a message from somebody else');
      await expect.poll(() => saidIn(w, 'W-quiet'), { timeout: 20_000 }).toContain('a message from somebody else');
      await expect.poll(() => statusOf(w, 'W-quiet')).toBe('done');
      await longEnough(w);
      expect(await rungOf(w, 'W-quiet')).toBe('collapsed');

      // ── a question: the PM session comes, the worker does not ──────────────────
      await prompt('W-quiet', '!ask1');
      await expect(tab(w, pm)).toHaveCount(1, { timeout: 10_000 });
      expect(await rungOf(w, 'W-quiet')).toBe('collapsed');
      await expect(tab(w, 'W-quiet')).toHaveCount(0);
      // and the keyboard is where it was
      await expect(box).toBeFocused();
      await w.keyboard.type(' more');
      await expect(box).toHaveValue('half a sentence more');
      // the request can be read there, with nothing clicked
      await expect(askedInPm(w)).toHaveText('77 The save button: 1 question');

      const lines = await poll(() => {
        const l = revealLines(a!.home).filter((x) => x.includes(worker.cardId));
        return l.some((x) => x.includes('needs-')) ? l : null;
      });
      expect(lines.filter((l) => l.includes(' done ')).every((l) => l.includes('left minimized'))).toBe(true);
      expect(lines.filter((l) => l.includes('needs-'))).toHaveLength(1);
      expect(lines.find((l) => l.includes('needs-'))).toMatch(/left minimized, the PM session .* shows it and was brought back/);
    });
  }

  // Review round 1: with the PM session a tab behind the one that is typed in,
  // the question was on no screen at all.
  test('a PM session behind another tab: the worker comes back with its question, and the tab that is typed in stays', async () => {
    test.setTimeout(180_000);
    const { w, pm, mine } = await running('left');
    await palette(w, 'Arrange: one place, every session as a tab');
    await tab(w, mine).click();
    await expect(frontTabs(w)).toHaveText([new RegExp(mine)]);
    const box = w.getByPlaceholder(new RegExp(`^Message ${mine}`));
    await box.click();
    await w.keyboard.type('half a sentence');

    await streamPrompter(a!)('W-quiet', '!ask1');
    await expect(askedInWorker(w)).toBeVisible({ timeout: 10_000 });
    await expect(frontTabs(w)).toHaveCount(2);
    await expect(frontTabs(w).filter({ hasText: mine })).toHaveCount(1);
    await expect(frontTabs(w).filter({ hasText: 'W-quiet' })).toHaveCount(1);
    await expect(tab(w, pm)).toHaveCount(1);
    await w.keyboard.type(' more');
    await expect(box).toHaveValue('half a sentence more');
    const { cardId } = await cardOf(w, 'W-quiet');
    await expect
      .poll(() => revealLines(a!.home).filter((l) => l.includes(cardId) && l.includes('needs-')))
      .toEqual([expect.stringMatching(/: brought back$/)]);
  });

  test('...and under "Always jump to it" its tab comes to the front when nobody is typing', async () => {
    test.setTimeout(180_000);
    const { w, pm, mine } = await running('left');
    await palette(w, 'When any session needs you: always jump to it');
    await palette(w, 'Arrange: one place, every session as a tab');
    await tab(w, mine).click();
    await expect(frontTabs(w)).toHaveText([new RegExp(mine)]);
    await w.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    await streamPrompter(a!)('W-quiet', '!ask1');
    await expect(askedInPm(w)).toHaveText('77 The save button: 1 question', { timeout: 10_000 });
    await expect(frontTabs(w)).toHaveText([new RegExp(pm)]);
    expect(await rungOf(w, 'W-quiet')).toBe('collapsed');
  });

  test('a PM session that has ended cannot show the question, so the worker comes back itself', async () => {
    test.setTimeout(180_000);
    const { w, pm } = await running('left');
    await streamPrompter(a!)(pm, '!exit 0');
    await expect.poll(() => statusOf(w, pm), { timeout: 20_000 }).toBe('ended');
    await streamPrompter(a!)('W-quiet', '!ask1');
    await expect(tab(w, 'W-quiet')).toHaveCount(1, { timeout: 10_000 });
  });
});
