// + PM, the job form and the session menu, in the real app (issue 2143, part B).
//
// The units hold the form, the refusals and the menu rules
// (`PmJobHost.test.tsx`, `pm-role.test.ts`, `pm-job-draft.test.ts`). What only
// the real app can show: that the button ends in a real session which main has
// made a PM session, with its job in front of it and every choice on the
// record; that the role is there after a relaunch; and that a popped-out
// session's menu opens the form in ITS window and works there.
import { test, expect, type Locator, type Page } from '@playwright/test';
import path from 'path';
import { expectSaved, launchApp, LaunchedApp, skipPopoutOnLinux } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };

const form = (w: Page): Locator => w.getByTestId('pm-job-dialog');
const row = (w: Page, title: string): Locator => w.locator('nav .rail-row').filter({ hasText: title });
const railItem = (w: Page, id: string): Locator => w.locator(`[data-rail-menu-item="${id}"]`);
const choose = (f: Locator, name: string, value: string): Promise<unknown> =>
  f.locator(`[data-pm-job-choice="${name}"]`).selectOption(value);
const records = (w: Page) => w.evaluate(() => window.switchboard.pm.all());

test.describe('the job form (issue 2143)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('+ PM: from the button to a PM session at work on its job, and after a relaunch', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    const first = (a = await launchApp({ seedFolder: folder, env: ENV }));
    const w = first.window;
    await expect(row(w, path.basename(folder))).toBeVisible({ timeout: 25_000 });

    // ── the short form: focus is in the job, which can be started as it comes (issue 2193) ──
    await w.locator('[data-rail-add-pm]').click();
    const f = form(w);
    await expect(f.locator('[data-pm-job-text]')).toBeFocused({ timeout: 15_000 });
    await expect(f.locator('[data-pm-job-folder]')).toHaveValue(folder);
    await expect(f.locator('[data-pm-job-text]')).toHaveValue(/Wait for my first instruction\.$/);
    await expect(f.locator('[data-pm-job-start]')).toBeEnabled();
    await expect(f.locator('[data-pm-job-choices]')).toHaveCount(0);
    // a long folder path once made the form scroll sideways
    const sideways = (): Promise<boolean> =>
      f.evaluate((el) => [...el.querySelectorAll('*')].some((x) => {
        const o = getComputedStyle(x).overflowX;
        return x.tagName === 'DIV' && (o === 'auto' || o === 'scroll') && x.scrollWidth > x.clientWidth;
      }));
    expect(await sideways()).toBe(false);

    // ── closed by accident, the words are still there ──
    const JOB = `Tickets ${Date.now()}`;
    await w.keyboard.type(JOB);
    await w.keyboard.press('Escape');
    await expect(f).toHaveCount(0);
    await w.locator('[data-rail-add-pm]').click();
    await expect(f.locator('[data-pm-job-text]')).toHaveValue(JOB);

    // ── the job's own choices ──
    await f.locator('[data-pm-job-template]').selectOption('simple');
    await f.locator('[data-pm-job-at-once]').fill('2');
    await f.locator('[data-pm-job-more]').click();
    expect(await sideways()).toBe(false);
    await choose(f, 'merge', 'open-pr');
    await choose(f, 'qa', 'self');
    await choose(f, 'mode', 'plan');
    await choose(f, 'done', 'close-keep');
    await choose(f, 'failed', 'close-keep');
    await choose(f, 'worker-effort', 'medium');
    await choose(f, 'light-effort', 'low');

    // ── started from the keyboard ──
    await f.locator('[data-pm-job-text]').press('Control+Enter');
    await expect(f).toHaveCount(0, { timeout: 15_000 });
    await expect(row(w, JOB)).toBeVisible({ timeout: 25_000 });
    await expect.poll(async () => (await records(w)).length, { timeout: 25_000 }).toBe(1);
    const [pm] = await records(w);
    expect(pm.job).toMatchObject({
      text: JOB,
      state: 'running',
      atOnce: 2,
      template: { id: 'simple' },
      overrides: {
        mergePolicy: 'open-pr',
        qa: { mode: 'self', maxRounds: 3 },
        workerMode: 'plan',
        whenDone: 'close-keep',
        whenFailed: 'close-keep',
        worker: { model: 'opus', effort: 'medium' },
        light: { model: 'sonnet', effort: 'low' },
      },
    });
    // the session itself was handed it: the fake CLI repeats its prompt
    await expect(row(w, JOB)).toHaveAttribute('data-selected', 'true');
    await expect(w.getByRole('region', { name: `Conversation — ${JOB}` })).toContainText(JOB, { timeout: 25_000 });

    // ── at work, the role stays on, and the menu says why ──
    await row(w, JOB).click({ button: 'right' });
    await expect(railItem(w, 'pm-off')).toHaveAttribute('aria-disabled', 'true');
    await expect(railItem(w, 'pm-off')).toHaveAttribute('title', /The job is not finished/);
    await expect(railItem(w, 'pm-make')).toHaveCount(0);
    await w.keyboard.press('Escape');
    // the job is there, so the form is a new one again
    await w.locator('[data-rail-add-pm]').click();
    await expect(f.locator('[data-pm-job-text]')).toHaveValue(/Wait for my first instruction\.$/);
    await w.keyboard.press('Escape');

    await expectSaved(first.home, (ws) => JSON.stringify(ws).includes(JOB), 'the job');
    await first.close();
    a = await launchApp({ home: first.home, env: ENV });
    const w2 = a.window;
    await expect(row(w2, JOB)).toBeVisible({ timeout: 25_000 });
    expect(await records(w2)).toMatchObject([{ cardId: pm.cardId, job: { text: JOB, state: 'running' } }]);
    await row(w2, JOB).click({ button: 'right' });
    await expect(railItem(w2, 'pm-off')).toHaveAttribute('aria-disabled', 'true');
  });

  test('"Make this a PM session" from the list, by keyboard, and off again', async () => {
    const folder = tempProjectFolder();
    const name = path.basename(folder);
    a = await launchApp({ seedFolder: folder, env: ENV });
    const w = a.window;
    await expect(row(w, name)).toBeVisible({ timeout: 25_000 });
    const [card] = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{ cardId: string }>;

    await row(w, name).click({ button: 'right' });
    await railItem(w, 'pm-make').press('Enter');
    const f = form(w);
    await expect(f.locator('[data-pm-job-text]')).toBeFocused({ timeout: 15_000 });
    await expect(f.locator('[data-pm-job-folder]')).toHaveCount(0);
    // the form gives the keyboard back to the row it was asked for from
    await w.keyboard.press('Escape');
    await expect(f).toHaveCount(0);
    await expect
      .poll(() => w.evaluate((n) => document.activeElement?.closest('.rail-row')?.textContent?.includes(n) ?? false, name))
      .toBe(true);

    // the role alone, as a session whose job has finished has it
    expect(await w.evaluate((id) => window.switchboard.pm.setRole(id, true), card.cardId)).toMatchObject({ ok: true });
    await row(w, name).click({ button: 'right' });
    await expect(railItem(w, 'pm-job')).toBeVisible();
    await railItem(w, 'pm-off').click();
    await expect.poll(() => records(w)).toEqual([]);
    await row(w, name).click({ button: 'right' });
    await expect(railItem(w, 'pm-make')).toBeVisible();
  });

  test('from a popped-out session: the form opens in its window and starts the job there', async () => {
    skipPopoutOnLinux();
    const folder = tempProjectFolder();
    const name = path.basename(folder);
    const launched = (a = await launchApp({ seedFolder: folder, env: ENV }));
    const w = launched.window;
    const tabs = (p: Page): Locator => p.locator('.dv-tab .identity-tab').filter({ hasText: name });
    const item = (p: Page, id: string): Locator => p.getByTestId('tab-menu').getByRole('menuitem', { name: id, exact: true });
    await expect(row(w, name)).toBeVisible({ timeout: 25_000 });
    await expect
      .poll(async () => {
        const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{ liveId?: string }>;
        return !!cards[0]?.liveId;
      }, { timeout: 25_000 })
      .toBe(true);

    await tabs(w).click({ button: 'right' });
    await item(w, 'Pop out to a new window').click();
    await expect.poll(() => launched.app.windows().length, { timeout: 15_000 }).toBe(2);
    const popout = launched.app.windows().find((p) => p !== w)!;
    await popout.waitForLoadState('domcontentloaded');
    await expect(tabs(popout)).toHaveCount(1, { timeout: 15_000 });

    await tabs(popout).click({ button: 'right' });
    await item(popout, 'Make this a PM session…').click();
    await expect(form(popout)).toBeVisible({ timeout: 15_000 });
    await expect(form(w)).toHaveCount(0);
    await form(popout).locator('[data-pm-job-text]').fill('A job from out here');
    await form(popout).locator('[data-pm-job-start]').click();
    await expect(form(popout)).toHaveCount(0, { timeout: 15_000 });
    await expect
      .poll(async () => (await records(w))[0]?.job?.text, { timeout: 20_000 })
      .toBe('A job from out here');
  });
});
