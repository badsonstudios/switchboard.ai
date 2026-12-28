// The names a PM session and its worker sessions have in the Claude app's list
// (issue 2251). What the app sends is the badge's own name, so that is what is
// read here; the phone itself is a hand test.
//
// What only the real app can show: Remote Control goes on by itself the moment a
// session starts, before the card has its role or its item, and the name is
// right even then.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, pollAsync } from './fixtures/app';
import { startJob } from './fixtures/pm-job';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { sessionRow } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
};

interface Answer {
  ok: boolean;
  reason?: string;
}
// the setting's own effect is handed back: the fixture switches it off
const ENV = {
  SWITCHBOARD_FAKE_PROVIDER: 'stream',
  SWITCHBOARD_E2E_SIBLING_SEND: '1',
  SWITCHBOARD_E2E_PM: '1',
  SWITCHBOARD_NO_AUTO_REMOTE_CONTROL: '',
};

test.describe('names in the phone’s list (issue 2251)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('a PM session, its worker session and a plain one, and what a rename does', async () => {
    test.setTimeout(150_000);
    const base = tempProjectFolder();
    const repo = path.join(base, 'claudemon-repo');
    const tree = path.join(base, 'wt-footer');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'fix/footer', tree);

    a = await launchApp({ seedFolder: repo, env: ENV });
    const { app, window: w } = a;
    /** what a card is listed under, once it is on; null while it is off or connecting */
    const listedAs = (cardId: string): Promise<string | null> =>
      w.evaluate(async (id) => {
        const s = (await window.switchboard.sessions.remoteControlAll())[id]?.state;
        return s?.status === 'on' ? s.name : null;
      }, cardId);
    const cardOf = (title: string): Promise<{ cardId: string; liveId: string }> =>
      pollAsync(async () => {
        const cards = (await w.evaluate(() => window.switchboard.sessions.cards())) as Array<{
          cardId: string;
          title: string;
          liveId?: string;
        }>;
        const c = cards.find((x) => x.title === title);
        return c?.liveId ? { cardId: c.cardId, liveId: c.liveId } : null;
      }, `no live session for "${title}"`);
    const tool = (name: 'addItems' | 'updateItem', from: string, args: Record<string, unknown>): Promise<Answer> =>
      app.evaluate(
        (_e, [t, caller, input]) =>
          (globalThis as unknown as { __switchboardPm: Record<string, (c: string, i: Record<string, unknown>) => Answer> })
            .__switchboardPm[t](caller, input),
        [name, from, args] as const
      );

    // ── a plain session: its own name, as before ──
    const plain = await cardOf('claudemon-repo');
    await expect.poll(() => listedAs(plain.cardId), { timeout: 25_000 }).toBe('claudemon-repo');

    const project = await w.evaluate(
      (folder) => window.switchboard.projects.open({ folder, name: 'ClaudeMon' }),
      repo
    );
    expect(project?.name).toBe('ClaudeMon');

    // ── the project's PM, started by its first message ──
    const pmCard = project!.pms![0];
    const pmLive = await w.evaluate(
      async ([cardId, folder]) => {
        const said = await window.switchboard.pm.firstMessage(cardId, 'Fix the footer');
        if (!said.ok) throw new Error(said.message);
        const rec = (await window.switchboard.sessions.create({ cardId, folder, title: 'My run', startId: said.startId })) as { id: string };
        return rec.id;
      },
      [pmCard, project!.primaryPath] as const
    );
    await expect.poll(() => listedAs(pmCard), { timeout: 25_000 }).toBe('PM: ClaudeMon');
    await startJob(a, { cardId: pmCard, liveId: pmLive }, { words: 'Fix the footer', templateId: 'simple' });

    // ── its worker session, whatever the PM named it ──
    expect(await tool('addItems', pmLive, { items: [{ id: '14', title: 'footer fix' }] })).toMatchObject({ ok: true });
    const started = await app.evaluate(
      (_e, [caller, input]) =>
        (
          globalThis as unknown as {
            __switchboardStartSession: (c: string, i: Record<string, unknown>) => Promise<Answer>;
          }
        ).__switchboardStartSession(caller, input),
      [pmLive, { folder: tree, prompt: 'Do it', name: 'T-14', item: '14' }] as const
    );
    expect(started.ok, started.reason).toBe(true);
    const worker = await cardOf('T-14');
    await expect.poll(() => listedAs(worker.cardId), { timeout: 25_000 }).toBe('ClaudeMon · 14 · footer fix');
    // the badge says the same name to whoever rests the pointer on it
    await expect(
      sessionRow(w, 'T-14').getByTestId('remote-control-badge')
    ).toHaveAttribute('title', /“ClaudeMon · 14 · footer fix”/, { timeout: 15_000 });

    // ── renamed: what is listed stays, and the next time it is sent it is the new name ──
    expect(await tool('updateItem', pmLive, { item: '14', title: 'header fix' })).toMatchObject({ ok: true });
    await w.evaluate((id) => window.switchboard.projects.update(id, { name: 'Monitor' }), project!.id);
    expect(await listedAs(worker.cardId)).toBe('ClaudeMon · 14 · footer fix');
    for (const liveId of [worker.liveId, pmLive, plain.liveId]) {
      await w.evaluate(async (id) => {
        await window.switchboard.sessions.setRemoteControl(id, false, '');
        await window.switchboard.sessions.setRemoteControl(id, true, '');
      }, liveId);
    }
    expect(await listedAs(worker.cardId)).toBe('Monitor · 14 · header fix');
    expect(await listedAs(pmCard)).toBe('PM: Monitor');
    expect(await listedAs(plain.cardId)).toBe('claudemon-repo');
  });
});
