// The one automatic upgrade (issues 2260 and 2356), in the real app: an invented
// data folder of version 0.8.167 with every kind in it that DESIGN 5.40 part J has
// a row for, opened twice; and one that 0.9.0 had upgraded, with its copy.
//
// The units hold each row, each count and a stop at each write
// (`src/main/upgrade`). What only the real app can show: that it happens in the
// real first start before anything else reads the file, also beside the two steps
// the window does there (the workspace split, the pins); that the list, the
// boards and the message boxes say it; that no session was started for it and
// nothing was sent; and that the summary is there once, and again when asked for.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { expectSaved, findFile, launchApp, launchSecondInstance, type LaunchedApp, poll, pollAsync, readWorkspaceFile, sessionStatuses, tempProjectFolder, workspaceJsonPath, writeWorkspaceFile } from './fixtures/app';
import { holdFile } from './fixtures/held-file';
import { teardown } from './fixtures/stream-session';
import { addSession, makeRepo, openPm, palette, project, row, savedBeforeTheUpdate, tabsOn } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
const at = (minute: number): string => new Date(Date.UTC(2026, 11, 20, 9, minute)).toISOString();

type Raw = Record<string, unknown>;
interface OldFile extends Raw {
  version: number;
  sessions: (Raw & { id: string; identity: { title: string; folder: string } })[];
  projects: (Raw & { id: string; name: string; pm?: string; pms?: string[]; primaryPath: string })[];
  pmRecords: (Raw & { cardId: string })[];
  ui: Raw;
}
const read = (home: string): OldFile => readWorkspaceFile(home) as unknown as OldFile;
const dataDir = (home: string): string => path.dirname(workspaceJsonPath(home));
const backups = (home: string): string[] => fs.readdirSync(dataDir(home)).filter((n) => n.startsWith('backup-before-0.9.1-'));

const STAGES = { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] };
const job = (id: string, text: string, folder: string, more: Raw = {}): Raw => ({
  id,
  text,
  folder,
  template: STAGES,
  atOnce: 1,
  overrides: { mergePolicy: 'open-pr' },
  state: 'running',
  startedAt: at(1),
  items: [],
  ...more,
});
const item = (title: string, worker: string): Raw => ({
  id: '12',
  title,
  stage: 'Working',
  history: [{ stage: 'Queued', at: at(1) }, { stage: 'Working', at: at(2) }],
  sessions: [{ cardId: worker, name: worker, at: at(2), purpose: 'work' }],
});

/**
 * alpha: two PMs, each with a running job, an item 12 and a worker session.
 * beta: no PM. gamma: a PM, and nobody opened it as a project. loose: a plain
 * session in a group, which has started two others, one with a report nobody read.
 */
async function leftBy167(): Promise<{ home: string; id: (title: string) => string; body: string }> {
  const { home, cardId, file } = await savedBeforeTheUpdate();
  const gamma = makeRepo('gamma', ['solo']);
  // one that has said something, so that it has a conversation to come back to
  const talked = await launchApp({ home, env: ENV });
  await addSession(talked, gamma.dirs[0]);
  await pollAsync(async () => {
    const c = (await talked.window.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === 'solo');
    return c?.liveId && (await talked.window.evaluate((s) => window.switchboard.sessions.submitPrompt(s, 'hello'), c.liveId)) ? true : null;
  }, 'no live session for solo');
  const soloOf = (ws: OldFile): OldFile['sessions'][number] | undefined => ws.sessions.find((s) => s.identity.title === 'solo' && !!s.nativeSessionId);
  await expectSaved(home, (ws) => soloOf(ws as unknown as OldFile) !== undefined, 'its conversation');
  await talked.close();
  const solo = soloOf(read(home))!;

  const ws = JSON.parse(file) as OldFile;
  // what this version made for the projects when they were opened
  ws.sessions = ws.sessions.filter((s) => s.pm !== true);
  for (const p of ws.projects) {
    delete p.pm;
    delete p.pms;
  }
  for (const key of ['plainOrder', 'pinsOnScreen']) delete ws.ui[key];
  delete ws.orderFrom;
  ws.version = 4;

  const of = (title: string): OldFile['sessions'][number] => ws.sessions.find((s) => s.identity.title === title)!;
  const add = (title: string, folder: string, more: Raw = {}): void => {
    const s = { ...of('four'), ...more, id: `card-${title}`, nativeSessionId: `native-${title}` };
    s.identity = { ...s.identity, title, folder };
    ws.sessions.push(s);
  };
  const by = (title: string, more: Raw = {}): Raw => ({ startedBy: { cardId: cardId(title), name: title, at: at(2), ...more } });
  const alpha = of('one').identity.folder;
  // quiet, and its PM was told so: nothing is left to say at a restart, so its job waits
  add('worker-one', alpha, by('one', { toldIdle: true }));
  add('worker-two', alpha, by('two', { reported: 'done', untold: 'The tills are in.' }));
  ws.sessions.push({ ...solo, id: 'card-solo', pm: true });
  add('helper', of('loose').identity.folder, by('loose', { reported: 'done', untold: 'The labels are printed.' }));
  add('still-busy', of('loose').identity.folder, by('loose'));
  add('sent', of('three').identity.folder);
  ws.sessions.push({ odd: 'nobody can read this' } as never);
  for (const title of ['one', 'two']) of(title).pm = true;
  of('loose').groupId = 'g-shop';

  ws.pmRecords = [
    {
      cardId: cardId('one'),
      job: job('j-spring', 'The spring work', alpha, { items: [item('Paint the door', 'card-worker-one')] }),
      past: [job('j-winter', 'The winter work', alpha, { state: 'finished', startedAt: at(0), finishedAt: at(1) })],
    },
    { cardId: cardId('two'), job: job('j-summer', 'The summer work', alpha, { startedAt: at(5), atOnce: 3, items: [item('Fit the tills', 'card-worker-two')] }), past: [] },
    // its user had changed a command of the job, and that version had not told the PM yet
    {
      cardId: 'card-solo',
      job: job('j-solo', 'The solo work', gamma.dirs[0], {
        start: { command: '/begin-ticket {item}' },
        editedFrom: { template: STAGES, atOnce: 1, overrides: { mergePolicy: 'open-pr' }, start: { command: '/start-ticket {item}' } },
      }),
      past: [],
    },
  ];
  ws.groups = [{ id: 'g-shop', name: 'Shop floor', color: '#6f9ceb' }];
  ws.projectGroups = [{ id: 'pg', name: 'Storefront', color: '#6f9ceb', projectIds: ws.projects.map((p) => p.id) }];
  Object.assign(ws.ui, {
    pinned: [cardId('four')],
    dispatchLineage: { 'card-sent': { parent: cardId('three'), at: 1 } },
    [`composerDraft.${cardId('loose')}`]: 'half a sentence',
  });
  // the PM that steps back was left on its board, which a plain session does not have
  const places = ws.ui.presentation as Record<string, Raw>;
  places[cardId('one')] = { ...places[cardId('one')], view: 'pm-board' };
  writeWorkspaceFile(home, ws as never);
  return { home, id: (title) => (title in { one: 1, two: 1, three: 1, four: 1, loose: 1 } ? cardId(title) : `card-${title}`), body: fs.readFileSync(workspaceJsonPath(home), 'utf8') };
}

/**
 * The folder that 0.9.0 leaves: what its own code made of `from-0.8.167.json`, and
 * the copy that its first start made. (`src/main/upgrade/fixtures`: the units read
 * the same two.) Shop had three PMs, and one of them has the work of all three.
 */
function leftBy090(): { home: string; body: string } {
  const root = fs.realpathSync.native(tempProjectFolder());
  for (const name of ['shop', 'blog', 'api']) {
    fs.mkdirSync(path.join(root, name));
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: path.join(root, name), stdio: 'ignore', windowsHide: true });
  }
  for (const name of ['shop-12', 'shop-12b']) fs.mkdirSync(path.join(root, name));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-'));
  const copy = path.join(dataDir(home), 'backup-before-0.9.0-2026-11-01-085000');
  fs.mkdirSync(copy, { recursive: true });
  const here = (name: string): string =>
    JSON.stringify(
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'upgrade', 'fixtures', name), 'utf8'), (_key, v: unknown) =>
        typeof v !== 'string' ? v : v.startsWith('/work/') ? path.join(root, v.slice('/work/'.length)) : v.startsWith('/data/') ? copy : v
      )
    );
  fs.writeFileSync(path.join(copy, 'workspace.json'), here('from-0.8.167.json'));
  const body = here('from-0.9.0.json');
  fs.writeFileSync(workspaceJsonPath(home), body);
  return { home, body };
}

const notice = (w: Page) => w.getByTestId('upgrade-notice-text');
const lines = (w: Page): Promise<string[]> => w.locator('[data-upgrade-line]').evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.upgradeLine!));
/** The PMs under a project's row, as they stand there. */
const pmsIn = (w: Page, name: string): Promise<string[]> =>
  project(w, name).locator('.rail-row[data-pm="true"] [data-rail-open]').evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.railOpen!));
const drafts = async (w: Page): Promise<string> =>
  (await w.locator('textarea').filter({ visible: true }).evaluateAll((all) => all.map((x) => (x as HTMLTextAreaElement).value))).join('\n');
/** A PM's own board, from the menu on its row. Never "the first Board tab": a PM beside it has one too, as soon as its session runs. */
async function boardOf(w: Page, title: string, cardId: string): Promise<Locator> {
  await row(w, title).click({ button: 'right' });
  await w.getByRole('menuitem', { name: `Show the board of ${title}`, exact: true }).click();
  const board = w.locator(`[data-pm-board="${cardId}"]:visible`);
  await expect(board).toBeVisible({ timeout: 15_000 });
  return board;
}
const titles = (w: Page): Promise<string[]> => w.locator('nav .rail-row [data-rail-title]').allTextContents();

test.describe('a data folder of an older version (issues 2260 and 2356)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('of 0.8.167: is upgraded in the first start, with a backup and a summary, and not again in the second', async () => {
    test.setTimeout(240_000);
    const { home, id, body } = await leftBy167();
    a = await launchApp({ home, env: ENV });
    const w = a.window;

    // ── the summary: each kind there is, where the backup is, and in nobody's way ──
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    const said = await lines(w);
    expect(said).toEqual([
      'pms', 'pmsNew', 'projectsOpened', 'jobsOpen', 'jobsPast', 'templates',
      'unlinked', 'unreported', 'reports', 'groups', 'products', 'workspaces', 'pinned', 'unread',
    ]);
    await expect(w.locator('[role="dialog"]')).toHaveCount(0);
    expect(await notice(w).evaluate((n) => n.contains(document.activeElement))).toBe(false);
    // the pins are one of its lines, and not a second notice
    await expect(w.getByTestId('pins-notice')).toHaveText('');
    expect(backups(home)).toHaveLength(1);
    const backup = path.join(dataDir(home), backups(home)[0]);
    await expect(notice(w)).toContainText(backup);
    expect(fs.readFileSync(path.join(backup, 'workspace.json'), 'utf8')).toBe(body);
    expect(fs.existsSync(path.join(backup, 'HOW TO GO BACK.txt'))).toBe(true);

    // ── the list: every PM is one still, and everyone else is there once, where they stood ──
    await expect.poll(() => pmsIn(w, 'alpha'), { timeout: 25_000 }).toEqual([id('one'), id('two')]);
    expect(read(home).projects.map((p) => [p.name, p.pms?.length])).toEqual([['alpha', 2], ['beta', 1], ['gamma', 1]]);
    expect(read(home).projects.find((p) => p.name === 'gamma')!.pms).toEqual([id('solo')]);
    await expect(w.locator('nav')).not.toContainText(/Shop floor|Storefront/);
    const list = await titles(w);
    expect(list.filter((t) => ['three', 'four', 'loose', 'helper', 'still-busy'].includes(t))).toEqual(['four', 'three', 'loose', 'helper', 'still-busy']);
    await expect(row(w, 'one')).toBeVisible();

    // ── the workspace is split by project, and the pinned one is on screen in each ──
    await row(w, 'three').locator('[data-rail-title]').click();
    await expect.poll(async () => (await tabsOn(w)).join(' | ')).toMatch(/three.*four|four.*three/);
    await row(w, 'two').locator('[data-rail-title]').click();
    await expect.poll(async () => (await tabsOn(w)).join(' | ')).toMatch(/^(?!.*three).*four/);

    // ── each PM has its own board, with its own job and the item numbers it had ──
    const shown = (sel: string) => w.locator(sel).filter({ visible: true });
    const second = await boardOf(w, 'two', id('two'));
    await expect(second.locator('[data-pm-row="12"]')).toContainText('Fit the tills', { timeout: 15_000 });
    await expect(second.locator('[data-pm-row]')).toHaveCount(1);
    await expect(second.locator('[data-pm-at-once]')).toHaveValue('3');
    await expect(second).not.toContainText('The spring work');
    await row(w, 'one').locator('[data-rail-title]').click();
    // it was left on its board, and is there again
    await expect(shown(`[data-pm-board="${id('one')}"]`)).toBeVisible({ timeout: 15_000 });
    await expect(shown(`[data-pm-board="${id('one')}"] [data-pm-row="12"]`)).toContainText('Paint the door');
    await expect(shown(`[data-pm-board="${id('one')}"] [data-pm-past-job="j-winter"]`)).toContainText('The winter work');
    // nobody inherited anything, so no PM has a text about it
    expect(await drafts(w)).not.toContain('Written by the update');
    for (const pm of ['one', 'two']) expect(read(home).ui[`composerDraft.${id(pm)}`]).toBeUndefined();

    // ── a job that was running goes on: its PM, once it is opened, hears what it had not ──
    await openPm(w, 'gamma');
    const told = w.getByRole('region', { name: 'Conversation — solo' }).getByText(/NOW: \/begin-ticket \{item\}/);
    await expect(told.first()).toBeVisible({ timeout: 40_000 });
    await expectSaved(home, (x) => !JSON.stringify(x).includes('"editedFrom"'), 'that it was told');

    // ── the report nobody read: behind what was typed there ──────────────────
    await row(w, 'loose').locator('[data-rail-title]').click();
    await expect.poll(() => drafts(w), { timeout: 25_000 }).toContain('half a sentence');
    expect(await drafts(w)).toContain('The labels are printed.');
    expect(await drafts(w)).toContain('still-busy');

    // ── nobody was started or written to FOR it. What runs is what has a place on screen, as
    // at every start (its own pace, so it is asked here, after a look at each). The only three that
    // ever had a turn are PMs with a job under way, which any restart gives what they had not heard:
    // "one" hears that its worker session cannot come back, as its conversation is an invented one
    await expect.poll(async () => [...(await sessionStatuses(a!)).keys()].sort(), { timeout: 25_000 }).toEqual(['four', 'loose', 'one', 'solo', 'three', 'two']);
    await expect
      .poll(async () => [...(await sessionStatuses(a!))].map(([name, status]) => `${name}: ${status}`).sort(), { timeout: 25_000 })
      .toEqual(['four: idle', 'loose: idle', 'one: done', 'solo: done', 'three: idle', 'two: done']);
    await expect(w.getByRole('region', { name: /^Conversation/ }).getByText('Written by the update to Switchboard')).toHaveCount(0);

    // ── the file: nobody lost and nobody twice; the groups are in products.md ──
    await expectSaved(home, (x) => Array.isArray((x.ui as Raw | undefined)?.plainOrder), 'the first order');
    const now = read(home);
    const old = JSON.parse(body) as OldFile;
    expect(now.version).toBe(6);
    expect(now.sessions.map((s) => s.id)).toEqual(expect.arrayContaining(old.sessions.flatMap((s) => (s.id ? [s.id] : []))));
    expect(new Set(now.sessions.map((s) => s.id)).size).toBe(old.sessions.length - 1 + 1); // less the odd one, and beta's PM
    expect(JSON.stringify(now)).toContain('nobody can read this');
    const products = fs.readFileSync(path.join(dataDir(home), 'operator', 'products.md'), 'utf8');
    for (const words of ['## Storefront', '- alpha (', '- beta (']) expect(products).toContain(words);

    // ── read once, and from then on when it is asked for ─────────────────────
    await w.getByTestId('upgrade-notice-read').click();
    await expect(notice(w)).toHaveCount(0);
    await expectSaved(home, (x) => (x as unknown as { upgrade?: { read?: boolean } }).upgrade?.read === true, 'that it was read');
    await a.close();
    const first = read(home);

    a = await launchApp({ home, env: ENV });
    const again = a.window;
    await expect(row(again, 'one')).toBeVisible({ timeout: 25_000 });
    await expect(notice(again)).toHaveCount(0);
    await expect(again.getByTestId('pins-notice')).toHaveText('');
    await expect.poll(() => titles(again), { timeout: 25_000 }).toEqual(list);
    expect(backups(home)).toHaveLength(1);
    await palette(again, 'What the update changed');
    await expect(notice(again)).toBeVisible();
    expect(await lines(again)).toEqual(said);
    await again.getByTestId('upgrade-notice-read').click();
    const help = await a.app.evaluate(({ Menu }) => {
      const entry = Menu.getApplicationMenu()?.items.flatMap((m) => m.submenu?.items ?? []).find((i) => i.label === 'What the Update Changed');
      entry?.click();
      return entry !== undefined;
    });
    expect(help).toBe(true);
    await expect(notice(again)).toBeVisible();
    await a.close();
    const after = read(home);
    for (const key of ['version', 'projects', 'pmRecords', 'upgrade', 'unread']) expect(after[key], key).toEqual(first[key]);
    expect(after.sessions.map((s) => [s.id, s.pm, s.startedBy])).toEqual(first.sessions.map((s) => [s.id, s.pm, s.startedBy]));
  });

  // The upgrade waits while somebody has the workspace file open, and until it is done
  // there is no window. Whoever sees nothing double-clicks again. That second start must
  // not get a window of its own: an empty app, where one click on a setting saves its
  // empty settings over every one there is.
  test('started again while it waits for a file: one window, with everything in it', async () => {
    test.skip(process.platform !== 'win32', 'only Windows refuses to replace a file that somebody has open');
    test.setTimeout(240_000);
    const { home: made, id, body } = await leftBy167();

    for (const secondStarts of [[0, 6_000], [6_000]]) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-'));
      fs.cpSync(made, home, { recursive: true });
      const release = await holdFile(workspaceJsonPath(home), 'Read');
      const start = launchApp({ home, env: ENV });
      start.catch(() => undefined); // it is awaited below, whatever happens in between
      try {
        // the backup is whole, so what it waits for now is the file
        await poll(() => backups(home).some((n) => fs.existsSync(path.join(dataDir(home), n, 'HOW TO GO BACK.txt'))) || null);
        const waiting = Date.now();
        for (const at of secondStarts) {
          await new Promise((r) => setTimeout(r, Math.max(0, waiting + at - Date.now())));
          expect(await launchSecondInstance(home)).toMatchObject({ code: 0, timedOut: false });
        }
        expect(fs.readFileSync(workspaceJsonPath(home), 'utf8'), 'the upgrade is still waiting').toBe(body);
      } finally {
        await release();
        a = await start.catch(() => undefined);
      }
      const upgraded = await poll(() => {
        const ws = read(home);
        return ws.version === 6 ? ws : null;
      });

      const w = a!.window;
      await expect(row(w, 'one')).toBeVisible({ timeout: 25_000 });
      await expect(notice(w)).toBeVisible();
      expect((await titles(w)).filter((t) => ['one', 'three', 'four', 'loose', 'helper', 'still-busy', 'sent'].includes(t))).toHaveLength(7);
      expect(await a!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
      const said = fs.readFileSync(findFile(home, 'switchboard.log')!, 'utf8').split('second launch while the app is starting').length - 1;
      expect(said, 'the second starts that came while it waited').toBe(secondStarts.length);

      // a click on a setting that is saved: it is added to the others
      await project(w, 'alpha').locator('[data-project-toggle]').click();
      const fold = `project:${upgraded.projects.find((p) => p.name === 'alpha')!.id}`;
      await expectSaved(home, (ws) => ((ws.ui as Raw | undefined)?.railCollapsed as string[] | undefined)?.includes(fold) === true, 'the fold');
      const ui = read(home).ui;
      for (const card of ['loose']) {
        const key = `composerDraft.${id(card)}`;
        expect(upgraded.ui[key], key).toBeTruthy();
        expect(ui[key], key).toBe(upgraded.ui[key]);
      }
      expect(Object.keys(upgraded.ui).filter((k) => !(k in ui))).toEqual([]);
      expect(ui.pinned).toEqual([id('four')]);
      expect(ui.plainOrder).toEqual(expect.arrayContaining(['three', 'loose'].map(id)));
      await teardown(a);
      a = undefined;
    }
  });

  test('that 0.9.0 had upgraded: the PMs it had made plain sessions are PMs again, each with its own job', async () => {
    test.setTimeout(240_000);
    const { home, body } = leftBy090();
    a = await launchApp({ home, env: ENV });
    const w = a.window;
    await expect(notice(w)).toBeVisible({ timeout: 25_000 });
    expect(await lines(w)).toEqual(['pmsBack', 'jobsBack', 'jobsPastBack', 'jobsLeft', 'itemsBack']);
    expect(backups(home)).toHaveLength(1);
    expect(fs.readFileSync(path.join(dataDir(home), backups(home)[0], 'workspace.json'), 'utf8')).toBe(body);

    // ── the list: Shop's three, each with its own worker sessions ────────────
    await expect.poll(async () => (await pmsIn(w, 'Shop')).sort(), { timeout: 25_000 }).toEqual(['build', 'design', 'labels']);
    const under = (pm: string) => w.locator(`[data-pm-block="${pm}"] [data-rail-open]`).evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.railOpen!));
    expect(await under('build')).toEqual(['build', 'w-build']);
    expect((await under('design')).sort()).toEqual(['design', 'r-design', 'w-design', 'w-extra']);
    expect(await under('labels')).toEqual(['labels']);

    // ── the item that 0.9.0 had made 12.2 is 12 again, on its own board ──────
    await row(w, 'Design work').locator('[data-rail-title]').click();
    await expect.poll(() => drafts(w), { timeout: 25_000 }).toContain('had made this session a plain one');
    const board = await boardOf(w, 'Design work', 'design');
    await expect(board.locator('[data-pm-row="12"]')).toContainText('Draw the door', { timeout: 15_000 });
    await expect(board).not.toContainText('Fit the door');
    // ── what 0.9.0 told the one that had the work of all three was never sent, and is not true any more ──
    expect(body).toContain('A project has one PM now, and this session is the one of');
    await row(w, 'Labels').locator('[data-rail-title]').click();
    await expect(w.getByRole('region', { name: 'Conversation — Labels' })).toBeVisible({ timeout: 15_000 });
    expect(await drafts(w)).not.toContain('A project has one PM now');
    expect(read(home).ui['composerDraft.labels']).toBeUndefined();
    await expect(w.getByRole('region', { name: /^Conversation/ }).getByText('Written by the update to Switchboard')).toHaveCount(0);

    // ── and nothing changes in a second start ────────────────────────────────
    await w.getByTestId('upgrade-notice-read').click();
    await expectSaved(home, (x) => (x as unknown as { upgrade?: { read?: boolean } }).upgrade?.read === true, 'that it was read');
    const list = await titles(w);
    await a.close();
    const first = read(home);
    a = await launchApp({ home, env: ENV });
    await expect(row(a.window, 'Labels')).toBeVisible({ timeout: 25_000 });
    await expect(notice(a.window)).toHaveCount(0);
    await expect.poll(() => titles(a!.window), { timeout: 25_000 }).toEqual(list);
    expect(backups(home)).toHaveLength(1);
    await a.close();
    const second = read(home);
    for (const key of ['version', 'projects', 'pmRecords', 'upgrade']) expect(second[key], key).toEqual(first[key]);
    expect(second.sessions.map((s) => [s.id, s.pm, s.startedBy])).toEqual(first.sessions.map((s) => [s.id, s.pm, s.startedBy]));
  });
});
