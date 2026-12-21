// After a restart, a session reopens on its NEWEST conversation (#1664) —
// the issue's reproduction matrix played against the REAL `claude` CLI.
//
// `reopen-newest.spec.ts` plays the same rows with the fake CLI, which is what
// CI runs. The fake answers the protocol it was written from, so it cannot say
// how the real CLI times `system:init` against a `/clear`, whether it expands a
// project skill typed in the prompt box, or where it really files a
// conversation once its agent enters a worktree. Those are the places the
// laptop sighting could have come from, so this file asks the real CLI.
//
// OPT-IN AND LOCAL-ONLY, like `real-claude.spec.ts`: it needs a logged-in CLI
// and runs only with SWITCHBOARD_REAL_E2E=1.
//
//   SWITCHBOARD_REAL_E2E=1 npx playwright test e2e/reopen-newest-real.spec.ts
//
// EVERY TEST SPENDS REAL TURNS, pinned to Haiku (`ANTHROPIC_MODEL`), with
// "Reply with exactly: …" prompts: about four turns a row, five rows.
//
// Set SB_1664_RECORD_DIR to a folder to keep one JSON record per row: the
// card's conversation before the quit, the workspace file after it, and which
// conversation the relaunch really resumed. The findings note
// (`spike/findings/1664-reopen-newest-conversation.md`) was written from them.
import { test, expect, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { killTree, launchApp, LaunchedApp, readWorkspaceFile } from './fixtures/app';
import { tempProjectFolder, teardown } from './fixtures/stream-session';

test.skip(process.env.SWITCHBOARD_REAL_E2E !== '1', 'set SWITCHBOARD_REAL_E2E=1 (needs a logged-in claude)');
test.afterAll(async () => teardown());

/** the CLI reads its model from here; the app passes its env through */
const HAIKU = { ANTHROPIC_MODEL: 'haiku' };

async function say(w: Page, text: string): Promise<void> {
  const box = w.getByPlaceholder(/^Message .+…$/);
  await box.click();
  await box.fill(text);
  await box.press('Enter');
}

/** a "Reply with exactly" turn, waited for in the ASSISTANT block (the prompt holds the token too) */
async function turn(w: Page, token: string): Promise<void> {
  await say(w, `Reply with exactly: ${token} and nothing else. No tools.`);
  await expect(w.locator('[data-feed-block="assistant"]', { hasText: token }).first()).toBeVisible({
    timeout: 120_000,
  });
}

async function clearFromMenu(w: Page): Promise<void> {
  await w.getByTitle('Session menu').click();
  const clear = w.getByTestId('card-menu').getByRole('button', { name: 'Clear conversation' });
  await expect(clear).toBeEnabled({ timeout: 30_000 });
  await clear.click();
  await expect(w.getByText(/Clear this conversation\?/)).toBeVisible();
  await w.getByTestId('card-menu').getByRole('button', { name: 'Clear', exact: true }).click();
}

function heads(home: string): { head?: string; lineage?: string[]; workFolder?: string } {
  const card = readWorkspaceFile(home).sessions?.[0];
  // the fixture's file type leaves the work folder out (issue 1616 added it)
  const workFolder: unknown = card && 'workFolder' in card ? card.workFolder : undefined;
  return {
    head: card?.nativeSessionId,
    lineage: card?.nativeSessionLineage,
    workFolder: typeof workFolder === 'string' ? workFolder : undefined,
  };
}

/** every transcript under the isolated home, as `{ id, dir, text }` */
function transcripts(home: string): Array<{ id: string; dir: string; text: string }> {
  const root = path.join(home, '.claude', 'projects');
  const out: Array<{ id: string; dir: string; text: string }> = [];
  if (!fs.existsSync(root)) return out;
  for (const dir of fs.readdirSync(root)) {
    const full = path.join(root, dir);
    if (!fs.statSync(full).isDirectory()) continue;
    for (const f of fs.readdirSync(full)) {
      if (!f.endsWith('.jsonl')) continue;
      out.push({ id: f.slice(0, -'.jsonl'.length), dir, text: fs.readFileSync(path.join(full, f), 'utf8') });
    }
  }
  return out;
}

/** the conversation(s) whose transcript holds `token` */
function holding(home: string, token: string): Array<{ id: string; dir: string }> {
  return transcripts(home)
    .filter((t) => t.text.includes(token))
    .map(({ id, dir }) => ({ id, dir }));
}

/** the models each transcript's assistant lines name, to show which turns ran on Haiku */
function models(home: string): Array<{ id: string; dir: string; models: string[] }> {
  return transcripts(home).map(({ id, dir, text }) => {
    const seen = new Set<string>();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line) as { type?: string; message?: { model?: string } };
        if (o.type === 'assistant' && o.message?.model) seen.add(o.message.model);
      } catch {
        // a torn last line after a kill
      }
    }
    return { id, dir, models: [...seen] };
  });
}

function record(row: string, data: Record<string, unknown>): void {
  const dir = process.env.SB_1664_RECORD_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${row}.json`), JSON.stringify(data, null, 2));
}

/** wait until the card has bound a conversation other than `not` */
async function boundOtherThan(home: string, not: string | undefined): Promise<string> {
  let id = '';
  await expect(() => {
    id = heads(home).head ?? '';
    expect(id).not.toBe('');
    expect(id).not.toBe(not ?? '');
  }).toPass({ timeout: 30_000 });
  return id;
}

const feed = (w: Page) => w.locator('[data-feed-region]');

/**
 * The relaunch half every row shares: what the feed shows before any prompt,
 * then one turn, and which transcript that turn landed in — the conversation
 * `--resume` really picked, read off the disk rather than off our own state.
 */
async function relaunchAndRead(
  home: string,
  expectShown: string,
  expectHidden: string
): Promise<{ app: LaunchedApp; shownNewest: boolean; shownOlder: boolean; resumedInto: Array<{ id: string; dir: string }>; headAfter: string | undefined }> {
  const app = await launchApp({ home, realClaude: true, env: HAIKU });
  const w = app.window;
  let shownNewest = true;
  try {
    await expect(feed(w).getByText(expectShown).first()).toBeVisible({ timeout: 60_000 });
  } catch {
    shownNewest = false;
  }
  const shownOlder = (await feed(w).getByText(expectHidden).count()) > 0;
  await turn(w, 'AFTER_RELAUNCH');
  await expect(() => expect(holding(home, 'AFTER_RELAUNCH').length).toBeGreaterThan(0)).toPass({ timeout: 30_000 });
  return { app, shownNewest, shownOlder, resumedInto: holding(home, 'AFTER_RELAUNCH'), headAfter: heads(home).head };
}

test.describe('real CLI: a session reopens on its newest conversation (#1664, opt-in)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('row 1: Clear conversation, a new ticket, quit straight after the last reply', async () => {
    test.setTimeout(420_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, realClaude: true, env: HAIKU });
    const first = a;
    const w = first.window;
    await turn(w, 'OLD_TICKET_WORK');
    const oldId = await boundOtherThan(first.home, undefined);
    await clearFromMenu(w);
    await turn(w, 'NEW_TICKET_ONE');
    const newId = await boundOtherThan(first.home, oldId);
    await turn(w, 'NEW_TICKET_TWO');
    const before = heads(first.home);
    await first.close(); // no wait for the debounced save
    const afterQuit = heads(first.home);

    const r = await relaunchAndRead(first.home, 'NEW_TICKET_TWO', 'OLD_TICKET_WORK');
    a = r.app;
    record('row1-clear-then-quit', { oldId, newId, before, afterQuit, ...r, app: undefined, models: models(first.home) });
    expect(afterQuit.head).toBe(newId);
    expect(r.resumedInto.map((x) => x.id)).toEqual([newId]);
    expect(r.shownNewest).toBe(true);
    expect(r.shownOlder).toBe(false);
  });

  test('row 2: a skill-started ticket, then quit', async () => {
    test.setTimeout(420_000);
    const folder = tempProjectFolder();
    const skill = path.join(folder, '.claude', 'skills', 'start-ticket');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(
      path.join(skill, 'SKILL.md'),
      [
        '---',
        'name: start-ticket',
        'description: Start work on a ticket. Use when the user types /start-ticket.',
        '---',
        '',
        'Reply with exactly: TICKET_STARTED followed by the ticket name given as the argument, and nothing else. Use no tools.',
        '',
      ].join('\n')
    );
    a = await launchApp({ seedFolder: folder, realClaude: true, env: HAIKU });
    const first = a;
    const w = first.window;
    await turn(w, 'OLD_TICKET_WORK');
    const oldId = await boundOtherThan(first.home, undefined);
    await say(w, '/start-ticket T-2');
    await expect(w.locator('[data-feed-block="assistant"]', { hasText: 'TICKET_STARTED' }).first()).toBeVisible({
      timeout: 120_000,
    });
    await turn(w, 'NEW_TICKET_TWO');
    const before = heads(first.home);
    await first.close();
    const afterQuit = heads(first.home);

    const r = await relaunchAndRead(first.home, 'NEW_TICKET_TWO', 'zzz-nothing-hidden');
    a = r.app;
    record('row2-skill-ticket', { oldId, before, afterQuit, ...r, app: undefined, models: models(first.home) });
    // a skill continues the SAME conversation: there is no older one to fall back to
    expect(r.resumedInto.map((x) => x.id)).toEqual([afterQuit.head]);
    expect(r.shownNewest).toBe(true);
  });

  test('row 3: Clear conversation, a new ticket, quit in the middle of a turn', async () => {
    test.setTimeout(420_000);
    const folder = tempProjectFolder();
    // the one tool the long turn needs, allowed up front so no approval waits
    fs.mkdirSync(path.join(folder, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(folder, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['Bash(sleep:*)', 'Bash(sleep 45)'] } })
    );
    a = await launchApp({ seedFolder: folder, realClaude: true, env: HAIKU });
    const first = a;
    const w = first.window;
    await turn(w, 'OLD_TICKET_WORK');
    const oldId = await boundOtherThan(first.home, undefined);
    await clearFromMenu(w);
    await turn(w, 'NEW_TICKET_ONE');
    const newId = await boundOtherThan(first.home, oldId);
    await say(w, 'Use the Bash tool to run exactly this command: sleep 45 . After it finishes, reply with exactly: SLEPT');
    // the turn is under way: its tool call is on screen
    await expect(w.locator('[data-feed-block="tool"]').first()).toBeVisible({ timeout: 120_000 });
    const before = heads(first.home);
    await first.close();
    const afterQuit = heads(first.home);

    const r = await relaunchAndRead(first.home, 'NEW_TICKET_ONE', 'OLD_TICKET_WORK');
    a = r.app;
    record('row3-quit-mid-turn', { oldId, newId, before, afterQuit, ...r, app: undefined, models: models(first.home) });
    expect(afterQuit.head).toBe(newId);
    expect(r.resumedInto.map((x) => x.id)).toEqual([newId]);
    expect(r.shownNewest).toBe(true);
    expect(r.shownOlder).toBe(false);
  });

  test('row 4: the new ticket moves into a worktree (EnterWorktree), then quit', async () => {
    test.setTimeout(420_000);
    const folder = tempProjectFolder();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'ignore' });
    git('init', '-q');
    git('-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', 'add', '.');
    git('-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', 'commit', '-q', '-m', 'init');
    fs.mkdirSync(path.join(folder, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(folder, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['EnterWorktree', 'ToolSearch'] } })
    );
    a = await launchApp({ seedFolder: folder, realClaude: true, env: HAIKU });
    const first = a;
    const w = first.window;
    await turn(w, 'OLD_TICKET_WORK');
    const oldId = await boundOtherThan(first.home, undefined);
    await clearFromMenu(w);
    await turn(w, 'NEW_TICKET_ONE');
    const newId = await boundOtherThan(first.home, oldId);
    await say(
      w,
      'Call the EnterWorktree tool with name "t1" (load it with ToolSearch first if needed). After it succeeds, reply with exactly: IN_WORKTREE and nothing else.'
    );
    await expect(w.locator('[data-feed-block="assistant"]', { hasText: 'IN_WORKTREE' }).first()).toBeVisible({
      timeout: 180_000,
    });
    await turn(w, 'NEW_TICKET_TWO');
    const before = heads(first.home);
    const filedBefore = transcripts(first.home).map(({ id, dir }) => ({ id, dir }));
    await first.close();
    const afterQuit = heads(first.home);

    const r = await relaunchAndRead(first.home, 'NEW_TICKET_TWO', 'OLD_TICKET_WORK');
    a = r.app;
    record('row4-enter-worktree', {
      oldId,
      newId,
      before,
      filedBefore,
      afterQuit,
      ...r,
      app: undefined,
      models: models(first.home),
    });
    expect(r.resumedInto.map((x) => x.id)).toEqual([newId]);
    expect(r.shownNewest).toBe(true);
    expect(r.shownOlder).toBe(false);
  });

  // No quit at all: the tree is killed the moment the new ticket's first reply
  // is on screen. The stand-in for a crash, a forced end from Task Manager, a
  // power loss, and the installer killing what is left of the app.
  test('row 5: the app is killed straight after the new ticket\'s first reply', async () => {
    test.setTimeout(420_000);
    const folder = tempProjectFolder();
    a = await launchApp({ seedFolder: folder, realClaude: true, env: HAIKU });
    const first = a;
    const w = first.window;
    await turn(w, 'OLD_TICKET_WORK');
    const oldId = await boundOtherThan(first.home, undefined);
    // the clear is the last thing saved for sure; from here on the kill decides
    await expect(() => expect(heads(first.home).head).toBe(oldId)).toPass({ timeout: 15_000 });
    await clearFromMenu(w);
    await turn(w, 'NEW_TICKET_ONE');
    const newIdOnDisk = holding(first.home, 'NEW_TICKET_ONE').map((x) => x.id);
    killTree(first.app.process()?.pid);
    const afterKill = heads(first.home);
    await first.close(); // reaps what is left; the home is kept

    const r = await relaunchAndRead(first.home, 'NEW_TICKET_ONE', 'OLD_TICKET_WORK');
    a = r.app;
    record('row5-killed', { oldId, newIdOnDisk, afterKill, ...r, app: undefined, models: models(first.home) });
    expect(afterKill.head).toBe(newIdOnDisk[0]);
    expect(r.resumedInto.map((x) => x.id)).toEqual(newIdOnDisk);
    expect(r.shownNewest).toBe(true);
    expect(r.shownOlder).toBe(false);
  });
});
