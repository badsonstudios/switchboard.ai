// P2-E14-05b — quiet hours, end to end, in a real window.
//
// The unit tests own the matrix (clock × action audience × per-rule override,
// in `src/main/events/rules.quiet.test.ts`). What only a real app can show is
// the DECISION this item was asked to make, joined all the way up:
//
//   inside a quiet window, one person-facing channel is held and one
//   machine-facing channel is delivered — from the same event, in the same
//   millisecond, under the same rule engine.
//
// The toast is asserted through the app LOG (the house pattern — `rules.spec`,
// `approval.spec`), because the line is written by the action handler itself,
// so its ABSENCE means the handler was never reached rather than that a popup
// happened to be off-screen. The webhook is asserted on the WIRE, against a
// loopback stub, which is `push.spec.ts`'s shape: nothing here reaches the
// internet.
//
// **No audio is played by anything in this file** — `launchApp` sets
// SWITCHBOARD_MUTE_AUDIO=1 and nothing here undoes it. Per-session cues are
// left off anyway; the channels under test are the toast and the webhook.
import { test, expect, Page } from '@playwright/test';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { AddressInfo } from 'net';
import {
  blurApp,
  findFile,
  launchApp,
  LaunchedApp,
  poll,
  tempProjectFolder,
  workspaceJsonPath,
  permissionHolder,
} from './fixtures/app';

/** Whatever the app POSTed at us, in arrival order. */
class StubHook {
  private server: http.Server | null = null;
  url = '';
  received: Array<Record<string, unknown>> = [];

  async start(): Promise<void> {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += String(c)));
      req.on('end', () => {
        try {
          this.received.push(JSON.parse(body) as Record<string, unknown>);
        } catch {
          this.received.push({ unparseable: body });
        }
        res.writeHead(204).end();
      });
    });
    this.server = server;
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (s) await new Promise<void>((r) => s.close(() => r()));
  }
}

interface RulesLine {
  kind: string;
  quiet: boolean;
  held: string;
  ran: number;
  rules: string;
}

/** every "notification rules fired" line so far — the engine's own verdict */
function firings(home: string): RulesLine[] {
  const f = findFile(home, 'switchboard.log');
  if (!f) return [];
  return fs
    .readFileSync(f, 'utf8')
    .split('\n')
    .filter((l) => l.includes('"notification rules fired"'))
    .map((l) => JSON.parse(l) as RulesLine);
}

/** …and every line the toast handler itself wrote. Absence is the assertion. */
function toastLines(home: string): number {
  const f = findFile(home, 'switchboard.log');
  if (!f) return 0;
  return fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('"os toast rule fired"'))
    .length;
}

/**
 * Let main finish the turn it was in (#1002).
 *
 * The toast handler for `needs-permission` usually writes its line under
 * `setImmediate` (the #952 deferral in `src/main/index.ts`), so it lands one
 * main-process tick AFTER the engine's "notification rules fired" line. An
 * immediate queued here, once that rules line has been seen, runs after any
 * immediate the same `fire` queued — so when this resolves, a deferred toast
 * line is either in the log or never coming.
 */
async function mainTickPassed(a: LaunchedApp): Promise<void> {
  await a.app.evaluate(() => new Promise<void>((r) => setImmediate(r)));
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
// #885 folded quiet hours and phone push into ONE modal as sections. The
// controls did not change and neither did their `data-*` hooks — only the
// surface they sit on, and its accessible name.
const settingsDialog = (w: Page) => w.getByRole('dialog', { name: 'Settings' });
const quietField = (w: Page, name: string) => w.locator(`[data-quiet-field="${name}"]`);

/**
 * Open Settings the way a user with no chord for it would.
 *
 * `attention.quietHours` and `attention.pushSetup` are ALIASES now: they keep
 * their ids, their titles and their categories, and they land on the Attention
 * section of the one screen. Driving them from the palette here is the point —
 * it is the assertion that muscle memory still works.
 */
async function openFromPalette(w: Page, filter: string, commandId: string): Promise<void> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await w.getByPlaceholder('Type a command or a session name…').fill(filter);
  await w.locator(`[data-palette-row="${commandId}"]`).click();
}

/**
 * A window that is open RIGHT NOW, computed from the app's own local clock.
 *
 * Two hours wide and centred on the present, rather than `00:00`–`23:59`:
 * that pair leaves a one-minute hole at 23:59 and would make this spec fail
 * once a day for reasons nobody would ever reproduce. Read from the RENDERER's
 * Date so it is the same machine clock main will evaluate against — computing
 * it in the Playwright process would be a second clock, which is exactly the
 * mistake this item spent its design budget avoiding.
 */
async function windowAroundNow(w: Page): Promise<{ start: string; end: string }> {
  return w.evaluate(() => {
    const hhmm = (d: Date): string =>
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const now = Date.now();
    return { start: hhmm(new Date(now - 3600_000)), end: hhmm(new Date(now + 3600_000)) };
  });
}

test.describe('quiet hours (P2-E14-05b)', () => {
  let a: LaunchedApp;
  const stub = new StubHook();
  test.beforeAll(async () => stub.start());
  test.afterAll(async () => stub.stop());
  test.afterEach(async () => a?.cleanup());

  test('inside the window a toast is held and the webhook still goes out', async () => {
    const folder = tempProjectFolder();
    const name = path.basename(folder);
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(w.getByText(name).first()).toBeVisible({ timeout: 25_000 });

    // ── the webhook half: point it at the loopback stub ──────────────────────
    await openFromPalette(w, 'phone push', 'attention.pushSetup');
    await expect(settingsDialog(w)).toBeVisible();
    const url = w.locator('[data-push-field="webhook.url"]');
    // Whether this machine can keep a secret is an ENVIRONMENT fact (#421's
    // `shown` lesson). Windows always has DPAPI, so there the skip below is not
    // allowed to be the branch that runs — otherwise this spec could go green
    // by skipping its own point.
    const canStoreSecrets = await url.isEnabled();
    if (process.platform === 'win32') expect(canStoreSecrets).toBe(true);
    if (!canStoreSecrets) {
      test.info().annotations.push({ type: 'note', description: 'no OS credential store here' });
      test.skip();
      return;
    }
    await url.fill(stub.url);
    await url.press('Enter');
    await expect(w.locator('[data-push-status="webhook.url"]')).toHaveText('· saved');
    await w.locator('[data-push-field="enable-webhook"]').click();
    await expect(w.locator('[data-push-field="enable-webhook"]')).toBeChecked();
    await w.keyboard.press('Escape');
    // WAIT FOR IT TO GO before reaching for the palette. The modal's keydown
    // handler calls `stopPropagation` unconditionally, so a `Ctrl+Shift+P` that
    // arrives while it still holds focus is swallowed — and the failure would
    // surface 30s later as a timeout on a placeholder, naming nothing.
    await expect(settingsDialog(w)).toHaveCount(0);

    // ── the toast half: switch OS toasts on ─────────────────────────────────
    await w.evaluate(() =>
      window.switchboard.notifications.setPrefs({ enabled: true, osToasts: true })
    );

    // ── the window: two hours wide, centred on right now ────────────────────
    const win = await windowAroundNow(w);
    await openFromPalette(w, 'quiet hours', 'attention.quietHours');
    await expect(settingsDialog(w)).toBeVisible();
    // Wait for MAIN's answer before typing. The dialog seeds its fields from it
    // once, and while it says "cannot tell" that answer has not landed — typing
    // first is a race in the spec, not in the product (the dialog will not
    // overwrite a touched field), but a spec that races is a spec that flakes.
    await expect(w.locator('[data-quiet-status]')).toContainText('Quiet hours are off', {
      timeout: 10_000,
    });
    await quietField(w, 'start').fill(win.start);
    await quietField(w, 'end').fill(win.end);
    await quietField(w, 'enabled').click();
    await expect(quietField(w, 'enabled')).toBeChecked();
    // Main's own answer that the window is open — asserted rather than assumed,
    // because every assertion below is about what happens INSIDE it. A spec
    // that silenced nothing because its window was misread would still "pass"
    // its absence checks.
    await expect(w.locator('[data-quiet-status]')).toContainText('on right now', {
      timeout: 10_000,
    });
    await w.keyboard.press('Escape');
    await expect(settingsDialog(w)).toHaveCount(0);

    // The user looks away, so the toast rule's visibility condition is met and
    // the ONLY thing left that could hold it is quiet hours. `blurApp` proves
    // the blur took rather than hoping it did (#538).
    await blurApp(a);

    const toastsBefore = toastLines(a.home);
    // A REAL held request (#952): `PreToolUse` is no longer registered, and a
    // permission `Notification` is dropped before it can move a badge (#313).
    // `!perm` is what a permission IS on this transport. Assertions unchanged.
    await permissionHolder(a)(name);

    // ── the webhook ARRIVED ─────────────────────────────────────────────────
    const delivered = await poll(
      () => stub.received.find((r) => r.event === 'needs-permission') ?? null,
      20_000
    );
    expect(delivered).toMatchObject({ source: 'switchboard.ai', version: 1 });

    // ── and the engine says it held the toast ───────────────────────────────
    const fired = await poll(() => {
      const lines = firings(a.home).filter((l) => l.kind === 'needs-permission');
      return lines.length > 0 ? lines[lines.length - 1] : null;
    }, 20_000);
    expect(fired.quiet).toBe(true);
    expect(fired.held.split(',')).toContain('os-toast');
    expect(fired.held.split(',')).not.toContain('webhook');
    expect(fired.rules).toContain('webhook');

    // ── the toast handler was never reached ─────────────────────────────────
    // Not "no popup appeared" — the handler writes its line unconditionally, so
    // an unchanged count means the action never ran at all. Checked AFTER the
    // webhook arrived, so the engine has demonstrably finished with this event.
    // …and after main's next tick (#1002): a toast that DID run would write its
    // line one tick after the rules line, so reading straight away could pass
    // on a build that never held the toast at all.
    await mainTickPassed(a);
    expect(toastLines(a.home)).toBe(toastsBefore);

    // ── the held event is written down for the digest (#483) ────────────────
    // the store's debounced save — waited for on disk, not for a fixed 900 ms
    // (issue 1677): until the held event is in the file, then read once below
    await expect
      .poll(() => {
        try {
          const ws = JSON.parse(fs.readFileSync(workspaceJsonPath(a.home), 'utf8')) as {
            suppressed?: Array<{ kind: string }>;
          };
          return (ws.suppressed ?? []).some((s) => s.kind === 'needs-permission');
        } catch {
          return false;
        }
      })
      .toBe(true);
    const saved = JSON.parse(fs.readFileSync(workspaceJsonPath(a.home), 'utf8')) as {
      suppressed?: Array<{ kind: string; actions: string[]; reason: string; cardId: string }>;
    };
    const held = (saved.suppressed ?? []).filter((s) => s.kind === 'needs-permission');
    expect(held).toHaveLength(1);
    expect(held[0].reason).toBe('quiet-hours');
    expect(held[0].actions).toContain('os-toast');
    expect(held[0].actions).not.toContain('webhook');
    const cards = await w.evaluate(() => window.switchboard.sessions.cards());
    expect(held[0].cardId).toBe(cards.find((c) => c.title === name)!.cardId);

    // …and the dialog can say so, which is the only way a user can tell a
    // feature whose entire job is to do nothing is working at all.
    await openFromPalette(w, 'quiet hours', 'attention.quietHours');
    await expect(w.locator('[data-quiet-status]')).toContainText('1 notification held', {
      timeout: 10_000,
    });
    // not while it is quiet: a banner through the night is what was asked away
    const digest = w.locator('[data-shell-notice="digest"]');
    await expect(digest).toHaveCount(0);

    // ── and when they are over, a BANNER says it, and clears on review (#483) ──
    //
    // The whole point of the record, end to end: the event that nobody was told
    // about at 03:00 is on screen in the morning (issue 2334). Named by the
    // title captured at hold time, not looked up now.
    await quietField(w, 'enabled').click();
    await expect(quietField(w, 'enabled')).not.toBeChecked();
    await w.keyboard.press('Escape');
    await expect(settingsDialog(w)).toHaveCount(0);
    await expect(digest).toHaveCount(1, { timeout: 15_000 });
    await expect(digest).toContainText('1 notification was held');
    await expect(digest.locator('[data-digest-row]')).toHaveCount(1);
    await expect(digest.locator('[data-digest-row="needs-permission"]')).toContainText(name);

    // Review it. The notice goes, and — the half a rendered assertion cannot
    // see — so does the durable record underneath it, which is what makes this
    // a review rather than a hidden row that comes back next launch.
    await digest.locator('button').click();
    await expect(digest).toHaveCount(0, { timeout: 10_000 });
    // the store's debounced save, again — waited for on disk (issue 1677): the
    // same read the assertion makes, retried until the save has landed
    await expect
      .poll(() => {
        try {
          const after = JSON.parse(fs.readFileSync(workspaceJsonPath(a.home), 'utf8')) as {
            suppressed?: unknown[];
          };
          return (after.suppressed ?? []).length;
        } catch {
          return -1;
        }
      })
      .toBe(0);
  });

  test('outside the window the toast fires normally', async () => {
    // The control. Without it, every absence above would also be satisfied by a
    // build where the toast rule simply never fires — which is the failure mode
    // a suppression test is most likely to have.
    const folder = tempProjectFolder();
    const name = path.basename(folder);
    a = await launchApp({ seedFolder: folder });
    const w = a.window;
    await expect(w.getByText(name).first()).toBeVisible({ timeout: 25_000 });

    await w.evaluate(() =>
      window.switchboard.notifications.setPrefs({ enabled: true, osToasts: true })
    );
    // A window that is definitively NOT now: the two hours on the far side of
    // the clock from the present.
    const away = await w.evaluate(() => {
      const hhmm = (d: Date): string =>
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const now = Date.now();
      return { start: hhmm(new Date(now + 4 * 3600_000)), end: hhmm(new Date(now + 6 * 3600_000)) };
    });
    await openFromPalette(w, 'quiet hours', 'attention.quietHours');
    await expect(w.locator('[data-quiet-status]')).toContainText('Quiet hours are off', {
      timeout: 10_000,
    });
    await quietField(w, 'start').fill(away.start);
    await quietField(w, 'end').fill(away.end);
    await quietField(w, 'enabled').click();
    await expect(w.locator('[data-quiet-status]')).toContainText('Not quiet at the moment', {
      timeout: 10_000,
    });
    await w.keyboard.press('Escape');

    await blurApp(a);

    await permissionHolder(a)(name);

    const fired = await poll(() => {
      const lines = firings(a.home).filter((l) => l.kind === 'needs-permission');
      return lines.length > 0 ? lines[lines.length - 1] : null;
    }, 20_000);
    expect(fired.quiet).toBe(false);
    expect(fired.held).toBe('');
    // Polled, not read once (#1002): the toast handler writes its line one
    // main-process tick after the rules line above, and a single read in that
    // gap saw 0 on Windows CI with `quiet === false` and nothing held.
    await expect.poll(() => toastLines(a.home), { timeout: 10_000 }).toBeGreaterThan(0);
  });
});
