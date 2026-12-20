// After a restart, a session reopens on its NEWEST conversation (#1664).
//
// The report: Dan started a new ticket in a session, quit, and the session came
// back on the OLDER ticket with the new work missing. Each test below is one
// row of the issue's reproduction matrix, played with the fake CLI (no real
// turns): an old conversation, a `/clear`, new work, a quit, a relaunch — and
// the claim is always the same: the relaunch resumes the conversation the card
// was in when it quit, with every message of it on screen, and none of the
// older one.
//
// Direct throughout (the default transport). The fake writes the same
// `<id>.jsonl` the real CLI does, under `<home>/.claude/projects/<slug>/`, and
// announces each conversation on `system:init`; its first reply after a resume
// leads with `RESUMED-FROM:<id>`, which is the on-screen proof of WHICH
// conversation the relaunch passed to `--resume`.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { killTree, launchApp, LaunchedApp, readWorkspaceFile, registerTempDir } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';
import { slugForCwd } from '../src/main/transcripts/paths';

test.afterAll(async () => teardown());

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const CLEARED = 'Conversation cleared — context starts fresh';

/** ⋯ → Clear conversation → confirm, the way a user does it (stream-feed.spec.ts). */
async function clearFromMenu(w: Page): Promise<void> {
  await w.getByTitle('Session menu').click();
  const clear = w.getByTestId('card-menu').getByRole('button', { name: 'Clear conversation' });
  await expect(clear).toBeEnabled({ timeout: 15_000 });
  await clear.click();
  await expect(w.getByText(/Clear this conversation\?/)).toBeVisible();
  await w.getByTestId('card-menu').getByRole('button', { name: 'Clear', exact: true }).click();
}

async function say(w: Page, text: string, reply: string | null = `FAKE-REPLY: ${text}`): Promise<void> {
  const box = w.getByPlaceholder(/^Message .+…$/);
  await box.click();
  await box.fill(text);
  await box.press('Enter');
  if (reply) await expect(w.getByText(reply)).toBeVisible({ timeout: 30_000 });
}

/** the card's conversation ids as the workspace file holds them */
function heads(home: string): { head?: string; lineage?: string[] } {
  const card = readWorkspaceFile(home).sessions?.[0];
  return { head: card?.nativeSessionId, lineage: card?.nativeSessionLineage };
}

const feed = (w: Page) => w.locator('[data-feed-region]');

/**
 * Old ticket, `/clear`, new ticket — and the ids on each side of the clear,
 * read off the workspace file once the clear's id has been learned.
 */
async function oldThenNewTicket(a: LaunchedApp): Promise<{ oldId: string; newId: string }> {
  const w = a.window;
  await say(w, 'OLD_TICKET_WORK');
  let oldId = '';
  await expect(() => {
    oldId = heads(a.home).head ?? '';
    expect(oldId).not.toBe('');
  }).toPass({ timeout: 15_000 });
  await clearFromMenu(w);
  await expect(w.getByText(CLEARED)).toBeVisible({ timeout: 15_000 });
  await say(w, 'NEW_TICKET_ONE');
  let newId = '';
  await expect(() => {
    newId = heads(a.home).head ?? '';
    expect(newId).not.toBe(oldId);
  }).toPass({ timeout: 15_000 });
  return { oldId, newId };
}

/** The relaunch shows the new ticket, not the old one, and resumed `newId`. */
async function expectReopenedOnNewest(a: LaunchedApp, newId: string, lastPrompt: string): Promise<void> {
  const w = a.window;
  await expect(feed(w).getByText('NEW_TICKET_ONE', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(feed(w).getByText(lastPrompt, { exact: true })).toBeVisible();
  await expect(feed(w).getByText('OLD_TICKET_WORK', { exact: true })).toHaveCount(0);
  await say(w, 'AFTER_RELAUNCH', null);
  await expect(w.getByText(`RESUMED-FROM:${newId}`)).toBeVisible({ timeout: 30_000 });
  await expect(() => expect(heads(a.home).head).toBe(newId)).toPass({ timeout: 15_000 });
}

test.describe('a session reopens on its newest conversation after a restart (#1664)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined; // cleared BEFORE the close — see `teardown`
    await teardown(launched);
  });

  test('/clear, new work, and a quit straight after the last reply', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const first = a;
    await expect(first.window.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const { newId } = await oldThenNewTicket(first);
    await say(first.window, 'NEW_TICKET_TWO');
    // NO wait for the debounced save: the quit itself must flush the binding
    await first.close();
    expect(heads(first.home).head).toBe(newId);

    a = await launchApp({ home: first.home, env: DIRECT });
    await expectReopenedOnNewest(a, newId, 'NEW_TICKET_TWO');
  });

  test('/clear, new work, and a quit in the middle of a turn', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const first = a;
    await expect(first.window.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const { newId } = await oldThenNewTicket(first);
    // a turn that never finishes: the quit lands while the session is working
    await say(first.window, '!hang', 'working on it');
    await first.close();
    expect(heads(first.home).head).toBe(newId);

    a = await launchApp({ home: first.home, env: DIRECT });
    await expectReopenedOnNewest(a, newId, '!hang');
  });

  // THE ROW THAT REPRODUCED. The CLI finds a conversation by id under ANY
  // project folder (`--resume <id>` from another folder works, measured in
  // `spike/findings/1638-transcripts-after-removal.md`), and it MOVES the file
  // when the agent enters or leaves a worktree (`1616-enter-worktree.md`). The
  // app's resume check looked only under the folders the card knows about, and
  // when the newest conversation was not there it walked down the card's chain
  // and silently resumed the one BEFORE the `/clear`: the older ticket.
  //
  // The file is moved by hand here, after the quit, into the directory of a
  // folder the card never heard of — the state a relocation the card did not
  // record leaves behind (a version before #1616, a move the app missed, a
  // worktree removed outside the app).
  test('the newest conversation is filed under a folder the card does not know about', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const first = a;
    await expect(first.window.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    const { oldId, newId } = await oldThenNewTicket(first);
    await say(first.window, 'NEW_TICKET_TWO');
    await first.close();
    expect(heads(first.home)).toEqual({ head: newId, lineage: [oldId] });

    const projects = path.join(first.home, '.claude', 'projects');
    const elsewhere = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-stream-e2e-moved-')));
    const from = path.join(projects, slugForCwd(folder), `${newId}.jsonl`);
    const toDir = path.join(projects, slugForCwd(elsewhere));
    fs.mkdirSync(toDir, { recursive: true });
    // the CLI stamps the folder it moved to on the lines it writes there
    const relocated = { type: 'relocated', relocatedCwd: elsewhere, sessionId: newId, timestamp: new Date().toISOString() };
    fs.writeFileSync(path.join(toDir, `${newId}.jsonl`), fs.readFileSync(from, 'utf8') + JSON.stringify(relocated) + '\n');
    fs.rmSync(from);

    a = await launchApp({ home: first.home, env: DIRECT });
    await expectReopenedOnNewest(a, newId, 'NEW_TICKET_TWO');
  });

  // NO QUIT AT ALL (the third pass, 2026-12-20). The app's tree is killed the
  // moment the new ticket's first reply is on screen: a crash, Task Manager, a
  // power cut, the installer's kill. Every quit flushes the workspace, but this
  // path has no quit, and the card's save was debounced (500 ms, re-armed by
  // every card write), so the new binding was still in memory and the
  // relaunch resumed the OLDER ticket. Reproduced on the build before the fix
  // (the head on disk was still the pre-clear id). A change of conversation is
  // now written at once.
  test('the app is killed straight after the new ticket\'s first reply', async () => {
    test.setTimeout(150_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, env: DIRECT });
    const first = a;
    const w = first.window;
    await expect(w.getByText(path.basename(folder)).first()).toBeVisible({ timeout: 25_000 });
    await say(w, 'OLD_TICKET_WORK');
    let oldId = '';
    await expect(() => {
      oldId = heads(first.home).head ?? '';
      expect(oldId).not.toBe('');
    }).toPass({ timeout: 15_000 });
    await clearFromMenu(w);
    await expect(w.getByText(CLEARED)).toBeVisible({ timeout: 15_000 });
    await say(w, 'NEW_TICKET_ONE');
    // the reply is on screen: kill now, with no quit and no wait for any save
    killTree(first.app.process()?.pid);
    const newId = heads(first.home).head;
    expect(newId).toBeDefined();
    expect(newId).not.toBe(oldId);
    await first.close(); // reaps what is left; the home is kept

    a = await launchApp({ home: first.home, env: DIRECT });
    await expectReopenedOnNewest(a, newId!, 'NEW_TICKET_ONE');
  });
});
