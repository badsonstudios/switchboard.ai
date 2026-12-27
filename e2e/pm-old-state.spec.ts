// What version 0.8.167 left on disk, opened by this one (issue 2254), in the real
// app: several PM sessions in one project, one of them in the middle of a job,
// one with past jobs, one outside every project, and a change to the job that
// its PM had not heard of.
//
// The units hold which of them is the project's PM (`project-pm.test.ts`) and
// when a change is told (`job-resume.test.ts`). What only the real app can show:
// that such a file opens, that nothing in it is lost or rewritten, and that the
// job goes on. What becomes of the PMs that are too many is a later step.
import { test, expect } from '@playwright/test';
import { expectSaved, launchApp, type LaunchedApp, pollAsync, readWorkspaceFile, tempProjectFolder, writeWorkspaceFile } from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { addSession, makeRepo, openPm, openProject, project, row } from './fixtures/two-projects';
import path from 'path';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' };
const AT = '2026-12-20T09:00:00.000Z';

interface OldFile {
  version?: number;
  sessions: Array<{ id: string; pm?: true; identity: { title: string } }>;
  projects: Array<{ id: string; pm?: string }>;
  pmRecords: Array<{ cardId: string; job?: Record<string, unknown>; past: Array<Record<string, unknown>> }>;
}
/** a job as that version wrote it: with no number, and with the worker sessions it may have at once */
const job = (id: string, text: string, folder: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  text,
  folder,
  template: { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] },
  atOnce: 2,
  overrides: { mergePolicy: 'open-pr' },
  state: 'running',
  startedAt: AT,
  items: [{ id: '12', title: 'Ticket 12', stage: 'Queued', history: [{ stage: 'Queued', at: AT }], sessions: [] }],
  ...over,
});

test.describe('a workspace from version 0.8.167 (issue 2254)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('every PM session, the running job and the past ones are there, and the project takes the one at work', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('old', ['quiet', 'busy']);
    const loose = tempProjectFolder();
    const before = (a = await launchApp({ seedFolder: dirs[0], env: ENV }));
    await expect(row(a.window, 'quiet')).toBeVisible({ timeout: 25_000 });
    await addSession(a, dirs[1], true);
    await addSession(a, loose);
    await openProject(a, repo);
    // each has had a turn, so each has a conversation to come back to
    for (const title of ['quiet', 'busy', path.basename(loose)]) {
      await pollAsync(async () => {
        const c = (await a!.window.evaluate(() => window.switchboard.sessions.cards())).find((x) => x.title === title);
        return c?.liveId && (await a!.window.evaluate((id) => window.switchboard.sessions.submitPrompt(id, 'hello'), c.liveId)) ? true : null;
      }, `no live session for "${title}"`);
    }
    await expectSaved(
      before.home,
      (ws) => (ws.sessions ?? []).filter((s) => !!s.nativeSessionId).length >= 3 && (ws.projects ?? []).length === 1,
      'three conversations and the project'
    );
    await before.close();

    // ── the file as that version would have left it ──────────────────────────
    const file = readWorkspaceFile(before.home) as unknown as OldFile;
    const version = file.version;
    const made = file.projects[0].pm;
    file.sessions = file.sessions.filter((s) => s.id !== made);
    delete file.projects[0].pm;
    const id = (title: string): string => file.sessions.find((s) => s.identity.title === title)!.id;
    for (const s of file.sessions) s.pm = true;
    file.pmRecords = [
      { cardId: id('quiet'), past: [job('p1', 'The spring work', dirs[0], { state: 'finished', finishedAt: AT, items: [] })] },
      {
        cardId: id('busy'),
        job: job('j1', 'The summer work', dirs[1], {
          start: { command: '/begin-ticket {item}' },
          // the user had changed the command, and that version had not told its PM yet
          editedFrom: { template: { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] }, atOnce: 2, overrides: { mergePolicy: 'open-pr' }, start: { command: '/start-ticket {item}' } },
        }),
        past: [],
      },
      { cardId: id(path.basename(loose)), past: [] },
    ];
    writeWorkspaceFile(before.home, file as never);

    // ── opened ───────────────────────────────────────────────────────────────
    a = await launchApp({ home: before.home, env: ENV });
    const w = a.window;
    // the project's own is the project's row, the other two are rows of their own (issue 2256)
    await expect(project(w, 'old').locator('[data-project-header]')).toHaveAttribute('data-pm', id('busy'), { timeout: 25_000 });
    await expect(w.locator('nav .rail-row[data-pm="true"]')).toHaveCount(2);
    await expect(row(w, 'quiet')).toBeVisible();
    await expect(row(w, path.basename(loose))).toBeVisible();
    const list = await w.evaluate(() => window.switchboard.projects.list());
    expect(list.map((p) => p.pm)).toEqual([id('busy')]);
    expect((await w.evaluate(() => window.switchboard.sessions.cards())).map((c) => c.cardId).sort()).toEqual(file.sessions.map((s) => s.id).sort());

    // ── the board: the job as it was, with its own number at once ────────────
    await openPm(w, 'old');
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-job]')).toHaveCount(1, { timeout: 15_000 });
    await expect(w.locator('[data-pm-job]')).toContainText('The summer work');
    await expect(w.locator('[data-pm-job-no]')).toHaveCount(0);
    await expect(w.locator('[data-pm-row="12"]')).toBeVisible();
    await expect(w.locator('input[data-pm-at-once], [data-pm-at-once] input')).toHaveValue('2');
    // ...and what its PM had not heard, it hears
    await w.locator('[data-vtab="feed"]').click();
    const told = w.getByRole('region', { name: 'Conversation — busy' }).getByText(/NOW: \/begin-ticket \{item\}/);
    await expect(told.first()).toBeVisible({ timeout: 40_000 });
    await expectSaved(before.home, (ws) => !JSON.stringify(ws).includes('"editedFrom"'), 'that it was told');

    // ── the past ones, on the board they were on ─────────────────────────────
    await row(w, 'quiet').locator('[data-rail-title]').click();
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-past-job]')).toContainText('The spring work', { timeout: 15_000 });

    // ── on disk: nothing gone, nothing in another shape ──────────────────────
    const now = readWorkspaceFile(before.home) as unknown as OldFile;
    expect(now.version).toBe(version);
    expect(now.sessions.filter((s) => s.pm).map((s) => s.id).sort()).toEqual(file.sessions.map((s) => s.id).sort());
    const of = (f: OldFile, title: string) => f.pmRecords.find((r) => r.cardId === id(title))!;
    expect(of(now, 'quiet').past).toEqual(of(file, 'quiet').past);
    const kept = { ...of(file, 'busy').job! };
    delete kept.editedFrom;
    expect(of(now, 'busy').job).toMatchObject(kept);
  });
});
