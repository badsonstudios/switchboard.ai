// The manual's pictures (#1082).
//
// NOT A TEST. It asserts nothing about the app; it launches the real one with
// made-up but believable data, points at things, and writes PNGs into
// `docs/manual/img/`. It lives here because everything it needs is here — the
// isolated launch, the stream fake, the fixtures that raise a real permission —
// and it is SKIPPED unless `SWITCHBOARD_MANUAL_SHOTS` is set, so `npm run e2e`
// and CI never run it and never rewrite a picture.
//
//   npm run manual:shots
//
// Regenerate after the interface changes. Never edit a picture by hand: the
// next run overwrites it. The annotations are DOM drawn over the live window
// (`annotate` below) and removed again after each shot, so what is in the
// picture is the app plus arrows — nothing is painted in afterwards.
import { test, expect, Locator, Page } from '@playwright/test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import {
  closeSettings,
  launchApp,
  LaunchedApp,
  onTestDisplay,
  openSettings,
  openSettingsTab,
  registerTempDir,
  setTheme,
  streamPrompter,
} from './fixtures/app';
import { startJob, writeReport } from './fixtures/pm-job';
import { answerClosePm, openPm, openWorktrees, pmMenu } from './fixtures/two-projects';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const OUT = process.env.SWITCHBOARD_MANUAL_SHOTS_DIR ?? path.join(__dirname, '..', 'docs', 'manual', 'img');

/** The window every picture is taken in — small enough to read in a column. */
const WINDOW = { width: 1360, height: 860 };

/**
 * The version the build reports, and the one the pictures show. They differ only
 * when the pictures are taken for a release before the version is bumped:
 * `SWITCHBOARD_MANUAL_SHOTS_VERSION=1.2.3 npm run manual:shots`.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const BUILD_VERSION = (require('../package.json') as { version: string }).version;
const SHOWN_VERSION = process.env.SWITCHBOARD_MANUAL_SHOTS_VERSION || BUILD_VERSION;
/** the release the update box offers: always newer than the one on show */
const NEXT_VERSION = SHOWN_VERSION.replace(/\d+$/, (n) => String(Number(n) + 1));

// ── the made-up world ────────────────────────────────────────────────────────

const PROMPT_FEATURE = 'Add a dark mode toggle to the settings page';
const PROMPT_FOLLOW_UP = 'Yes — remember it between visits';
const PROMPT_BUILD = 'Run the production build and fix whatever breaks';

const SETTINGS_BEFORE = `import { Toggle } from '../components/Toggle';
import { useSettings } from '../hooks/useSettings';

export function SettingsPage() {
  const { settings, update } = useSettings();
  return (
    <section className="settings">
      <h1>Settings</h1>
      <Toggle
        label="Email me when an order ships"
        checked={settings.shippingEmails}
        onChange={(v) => update({ shippingEmails: v })}
      />
    </section>
  );
}
`;

const SETTINGS_AFTER = SETTINGS_BEFORE.replace(
  `    </section>`,
  `      <Toggle
        label="Dark mode"
        checked={settings.theme === 'dark'}
        onChange={(v) => update({ theme: v ? 'dark' : 'light' })}
      />
    </section>`
);

function git(dir: string, args: string[]): void {
  execFileSync('git', args, { cwd: dir, stdio: 'ignore', windowsHide: true });
}

/** A project that looks like somebody's: history, and work in progress. */
function storefront(parent: string, opts: { tooling?: boolean } = {}): string {
  const dir = path.join(parent, 'acme-storefront');
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, 'utf8');
  };
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'maya@acme.example']);
  git(dir, ['config', 'user.name', 'Maya Okafor']);
  write('README.md', '# Acme Storefront\n\nThe customer-facing shop.\n\n## Develop\n\n```\nnpm install\nnpm run dev\n```\n');
  write('package.json', '{\n  "name": "acme-storefront",\n  "version": "2.4.0",\n  "scripts": { "dev": "vite", "build": "vite build", "test": "vitest run" }\n}\n');
  write('src/pages/SettingsPage.tsx', SETTINGS_BEFORE);
  write('src/hooks/useSettings.ts', "export function useSettings() {\n  return { settings: { shippingEmails: true, theme: 'light' }, update: () => {} };\n}\n");
  write('src/components/Toggle.tsx', 'export function Toggle() {\n  return null;\n}\n');
  write('src/styles/theme.css', ':root {\n  --bg: #ffffff;\n  --ink: #1b1f24;\n}\n');
  // The project's own MCP servers, for the one picture that is about them.
  // Committed with the skeleton so they are not "changed files" anywhere else,
  // and opt-in so the core pictures' file list stays what a first project has.
  if (opts.tooling) {
    write(
      '.mcp.json',
      JSON.stringify(
        {
          mcpServers: {
            'orders-db': { command: 'npx', args: ['-y', '@acme/orders-mcp'] },
            'design-tokens': { type: 'http', url: 'https://mcp.acme.example/tokens' },
          },
        },
        null,
        2
      ) + '\n'
    );
  }
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'Storefront skeleton']);
  write('src/pages/CartPage.tsx', 'export function CartPage() {\n  return null;\n}\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'Add the cart page']);
  write('src/pages/CheckoutPage.tsx', 'export function CheckoutPage() {\n  return null;\n}\n');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'Checkout: address form and order summary']);
  git(dir, ['checkout', '-b', 'feature/dark-mode']);
  // the work in progress the Changes tab shows
  write('src/pages/SettingsPage.tsx', SETTINGS_AFTER);
  write('src/styles/theme.css', ':root {\n  --bg: #ffffff;\n  --ink: #1b1f24;\n}\n\n[data-theme=\'dark\'] {\n  --bg: #14171c;\n  --ink: #e6e9ee;\n}\n');
  write('src/hooks/useTheme.ts', "export function useTheme() {\n  return document.documentElement.dataset.theme ?? 'light';\n}\n");
  return dir;
}

function plainProject(parent: string, name: string, readme: string): string {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), readme, 'utf8');
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'maya@acme.example']);
  git(dir, ['config', 'user.name', 'Maya Okafor']);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'First commit']);
  return dir;
}

/** What the stand-in for Claude says to each prompt — see `FakeScriptedTurn`. */
function script(billing: string): Record<string, unknown> {
  // What the feed PRINTS. A tidy made-up path, not the temp folder the run
  // really used — that one has the machine's user name in it.
  const settings = 'C:\\Projects\\acme-storefront\\src\\pages\\SettingsPage.tsx';
  return {
    [PROMPT_FEATURE]: {
      say: "I'll add the toggle next to the existing email setting and wire it to the theme the stylesheet already reads.",
      tools: [
        { id: 'toolu_shot_read', name: 'Read', input: { file_path: settings } },
        {
          id: 'toolu_shot_edit',
          name: 'Edit',
          input: {
            file_path: settings,
            old_string: '    </section>',
            new_string:
              '      <Toggle\n        label="Dark mode"\n        checked={settings.theme === \'dark\'}\n        onChange={(v) => update({ theme: v ? \'dark\' : \'light\' })}\n      />\n    </section>',
          },
        },
        {
          id: 'toolu_shot_test',
          name: 'Bash',
          input: { command: 'npm test -- settings', description: 'Run the settings tests' },
          result:
            ' ✓ src/pages/SettingsPage.test.tsx (4 tests) 38ms\n\n Test Files  1 passed (1)\n      Tests  4 passed (4)\n   Duration  1.12s',
        },
        {
          id: 'toolu_shot_todo',
          name: 'TodoWrite',
          input: {
            todos: [
              { content: 'Add the Dark mode toggle to the settings page', status: 'completed' },
              { content: 'Add dark colours to theme.css', status: 'completed' },
              { content: 'Remember the choice between visits', status: 'pending' },
            ],
          },
        },
      ],
      then:
        'The **Dark mode** toggle is on the settings page and the tests pass.\n\n' +
        '- `SettingsPage.tsx` — the new toggle, under the email setting\n' +
        '- `theme.css` — dark colours under `[data-theme=\'dark\']`\n' +
        '- `useTheme.ts` — reads the current theme\n\n' +
        'One thing left: the choice is not remembered after a reload yet. Want me to store it?',
    },
    [PROMPT_BUILD]: {
      say: 'The build has not been run on this branch yet, so I will start there.',
      permission: {
        tool: 'Edit',
        input: {
          // A REAL path inside the run's own temp folder: if the request is ever
          // allowed, the stand-in writes the file, and it must land somewhere the
          // sweep will take it. `tidy` shows the temp parent as a projects folder.
          file_path: path.join(billing, '.env.production'),
          old_string: 'PAYMENTS_TIMEOUT_MS=3000',
          new_string: 'PAYMENTS_TIMEOUT_MS=8000',
        },
      },
    },
  };
}

// ── drawing on the window ────────────────────────────────────────────────────

interface Callout {
  /** what to point at — several things are ringed as one */
  target: Locator | Locator[];
  /** put the label at the far end of the target rather than the near one */
  alignEnd?: boolean;
  /** the words */
  label: string;
  /** which side of the target the label sits on */
  side?: 'top' | 'bottom' | 'left' | 'right';
}

/**
 * Draw a ring around each target and a numbered label beside it.
 *
 * Plain DOM in a fixed, click-through layer, removed by `clearAnnotations`.
 * The colours are the picture's own, not the app's: an annotation has to stand
 * out from EVERY theme, which is the opposite of what a token is for.
 */
async function annotate(w: Page, callouts: Callout[]): Promise<void> {
  const boxes: Array<{ x: number; y: number; width: number; height: number } | null> = [];
  for (const c of callouts) {
    // A target that is not on screen FAILS the run rather than quietly shipping
    // a picture with a label missing — the interface moved, and the shot list
    // has to move with it.
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -Infinity;
    let y2 = -Infinity;
    for (const t of Array.isArray(c.target) ? c.target : [c.target]) {
      const b = await t.first().boundingBox({ timeout: 5_000 });
      if (!b) throw new Error(`manual shot: nothing on screen for "${c.label}"`);
      x1 = Math.min(x1, b.x);
      y1 = Math.min(y1, b.y);
      x2 = Math.max(x2, b.x + b.width);
      y2 = Math.max(y2, b.y + b.height);
    }
    boxes.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
  }
  await w.evaluate(
    ({ items }) => {
      const layer = document.createElement('div');
      layer.id = 'manual-shot-annotations';
      layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
      items.forEach((it, i) => {
        if (!it.box) return;
        const pad = 5;
        const ring = document.createElement('div');
        ring.style.cssText =
          `position:absolute;left:${it.box.x - pad}px;top:${it.box.y - pad}px;` +
          `width:${it.box.width + pad * 2}px;height:${it.box.height + pad * 2}px;` +
          'border:3px solid #ff3d7f;border-radius:9px;box-shadow:0 0 0 3px rgba(255,61,127,.28);';
        const tag = document.createElement('div');
        // numbered only when there is more than one thing to tell apart
        tag.textContent = items.length > 1 ? `${i + 1}  ${it.label}` : it.label;
        tag.style.cssText =
          'position:absolute;background:#ff3d7f;color:#fff;font:600 14px/1.25 system-ui,sans-serif;' +
          'padding:5px 10px;border-radius:7px;white-space:nowrap;box-shadow:0 3px 10px rgba(0,0,0,.45);';
        layer.append(ring, tag);
        document.body.append(layer);
        const t = tag.getBoundingClientRect();
        const gap = 12;
        let left = it.alignEnd ? it.box.x + it.box.width - t.width : it.box.x;
        let top = it.box.y - t.height - gap;
        if (it.side === 'bottom') top = it.box.y + it.box.height + gap;
        if (it.side === 'right') {
          left = it.box.x + it.box.width + gap + pad;
          top = it.box.y + it.box.height / 2 - t.height / 2;
        }
        if (it.side === 'left') {
          left = it.box.x - t.width - gap - pad;
          top = it.box.y + it.box.height / 2 - t.height / 2;
        }
        left = Math.max(8, Math.min(left, window.innerWidth - t.width - 8));
        top = Math.max(8, Math.min(top, window.innerHeight - t.height - 8));
        // Two labels must never sit on each other: slide this one along until
        // it is clear of every label already placed.
        const placed = [...layer.querySelectorAll<HTMLElement>('[data-placed]')].map((p) =>
          p.getBoundingClientRect()
        );
        for (let tries = 0; tries < 12; tries += 1) {
          const hit = placed.find(
            (r) => left < r.right + 8 && left + t.width + 8 > r.left && top < r.bottom + 6 && top + t.height + 6 > r.top
          );
          if (!hit) break;
          if (hit.right + 8 + t.width < window.innerWidth - 8) left = hit.right + 8;
          else top = hit.bottom + 6;
        }
        tag.setAttribute('data-placed', '');
        tag.style.left = `${left}px`;
        tag.style.top = `${top}px`;
      });
    },
    {
      items: callouts.map((c, i) => ({
        label: c.label,
        side: c.side ?? 'top',
        alignEnd: c.alignEnd ?? false,
        box: boxes[i],
      })),
    }
  );
}

async function clearAnnotations(w: Page): Promise<void> {
  await w.evaluate(() => document.getElementById('manual-shot-annotations')?.remove());
}

/**
 * `!hang` is the fake CLI's word for "start a turn and never finish it", the
 * only way to hold a session WORKING for a picture. It shows as the prompt and
 * the task label, so it is reworded on screen, the way `tidy` rewords hashes.
 */
async function renameHang(w: Page): Promise<void> {
  await w.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue?.trim() === '!hang') n.nodeValue = n.nodeValue.replace('!hang', 'Rewrite the install guide');
    }
  });
}

/** One picture: annotate, shoot (the whole window, or a region), clean up. */
async function shot(
  w: Page,
  name: string,
  callouts: Callout[] = [],
  clip?: { x: number; y: number; width: number; height: number },
  /** run after the callouts are drawn — for a surface that redraws itself after `tidy` */
  lastMoment?: () => Promise<void>
): Promise<void> {
  await annotate(w, callouts);
  await lastMoment?.();
  fs.mkdirSync(OUT, { recursive: true });
  await w.screenshot({ path: path.join(OUT, `${name}.png`), clip, animations: 'disabled' });
  await clearAnnotations(w);
}

// ── the pictures ─────────────────────────────────────────────────────────────

type Clip = { x: number; y: number; width: number; height: number };

/** The rectangle that holds all of `targets`, with room around it. */
async function around(w: Page, targets: Locator[], pad = 28): Promise<Clip> {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const t of targets) {
    const b = await t.first().boundingBox();
    if (!b) continue;
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.width);
    y2 = Math.max(y2, b.y + b.height);
  }
  if (!Number.isFinite(x1)) throw new Error('manual shot: nothing on screen to frame');
  const size = w.viewportSize() ?? WINDOW;
  const x = Math.max(0, x1 - pad);
  const y = Math.max(0, y1 - pad);
  return {
    x,
    y,
    width: Math.min(size.width, x2 + pad) - x,
    height: Math.min(size.height, y2 + pad) - y,
  };
}

/** A PM session's board down to its last line. */
async function boardClip(w: Page, board: Locator): Promise<Clip> {
  const c = await around(w, [board], 0);
  const end = await board.evaluate((el) =>
    Math.max(...[...el.querySelectorAll('header, [data-pm-row], [data-pm-left-item], [data-pm-past-job]')].map((x) => x.getBoundingClientRect().bottom))
  );
  return { ...c, height: Math.min(c.height, end + 16 - c.y) };
}

/** Checks for a project, so "merge on green CI" means something there. */
function withCi(dir: string): void {
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'on: pull_request\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n', 'utf8');
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'Run the tests on every pull request']);
}

/**
 * Swap the two strings that only a fake produces for what a reader would see.
 *
 * The stand-in reports its model as `claude-fake-1`. Everything else in these
 * pictures is the app drawing data it was given; this is the one place the
 * picture is edited, and it is edited to say what the real thing says.
 */
async function tidy(w: Page, tempParent: string, also: Record<string, string> = {}): Promise<void> {
  // the stand-in's version beside "Claude Code" in the status bar means nothing
  const all: Record<string, string> = { ' 0.0.0': '', '=0.0.0': '', ...also };
  if (SHOWN_VERSION !== BUILD_VERSION) {
    // the title bar, and the update box's "You are running …"
    all[`v${BUILD_VERSION}`] = `v${SHOWN_VERSION}`;
    all[`running ${BUILD_VERSION}`] = `running ${SHOWN_VERSION}`;
  }
  await w.evaluate(({ parent, swaps }) => {
    // A streamed reply arrives in pieces, and a word can be split across text
    // nodes — so a swap is tried on whole leaf elements first, then node by node.
    for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
      if (el.childElementCount > 0 || el.childNodes.length < 2) continue;
      const whole = el.textContent ?? '';
      for (const [from, to] of Object.entries(swaps)) {
        if (whole.includes(from)) el.textContent = whole.split(from).join(to);
      }
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      let text = n.nodeValue ?? '';
      // `=…` swaps a text node only when it is EXACTLY that — for words too
      // ordinary to replace wherever they appear
      const exact = swaps[`=${text}`];
      if (exact !== undefined) {
        n.nodeValue = exact;
        continue;
      }
      // a verb only the stand-in understands, shown as the prompt it stands for
      for (const [from, to] of Object.entries(swaps)) {
        if (text.includes(from)) {
          text = text.split(from).join(to);
          n.nodeValue = text;
        }
      }
      if (text.includes('claude-fake-1')) n.nodeValue = text.replace('claude-fake-1', 'opus');
      // the build stamp beside the version — a commit hash that dates the
      // picture to one developer's working tree and says nothing to a reader
      else if (/^[0-9a-f]{7,10}\*?$/.test(text.trim())) n.nodeValue = '';
      // …and the temp folder the run really used, which has the user name of
      // whoever generated the pictures in it
      else if (text.includes(parent)) n.nodeValue = text.split(parent).join('C:\\Projects');
    }
  }, { parent: tempParent, swaps: all });
}

/**
 * Put the main window where the picture is taken. RETRIED, on one error only:
 * the first call into the main process right after launch sometimes answers
 * "Execution context was destroyed" (seen 2026-10-18 on the desktop, in four
 * of the seven pictures at once and in "the core pages" five times running),
 * and a picture run that dies there produces nothing. Anything else throws.
 */
async function placeWindow(a: LaunchedApp, box: { x: number; y: number; width: number; height: number }): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await a.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]?.setBounds(b), box);
      return;
    } catch (err) {
      if (attempt >= 20 || !/Execution context was destroyed/.test(String(err))) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** The window every picture is taken in, at its size and in its theme. */
async function staged(a: LaunchedApp, title: string): Promise<Page> {
  const w = a.window;
  await placeWindow(a, onTestDisplay(a, { x: 20, y: 20, ...WINDOW }));
  await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });
  // The dark theme a fresh install shows on a dark-mode machine (owner's pick).
  await setTheme(w, 'nordic');
  return w;
}

/** Run a command by its name, the way a user would: the palette, a few words, Enter. */
/**
 * Open the folder as a project and write to its PM, which starts it (issue
 * 2254). `before`: a look at the PM's card while it has not started.
 */
async function projectPm(a: LaunchedApp, w: Page, folder: string, words: string, before?: () => Promise<void>): Promise<{ cardId: string; liveId: string }> {
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, folder);
  await w.locator('[data-rail-open-project]').click();
  const opening = w.getByTestId('open-project-dialog');
  await opening.locator('[data-open-project-browse]').click();
  await expect(opening.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
  await opening.locator('[data-open-project-ok]').click();
  await expect(opening).toBeHidden();
  const title = `PM: ${path.basename(folder)}`;
  await openPm(w, path.basename(folder));
  const box = w.locator('[data-pm-first] textarea');
  await expect(box).toBeVisible({ timeout: 15_000 });
  await box.fill(words);
  await before?.();
  await box.press('Enter');
  type Card = { cardId: string; title: string; liveId?: string };
  let c: Card | undefined;
  await expect
    .poll(async () => (c = ((await w.evaluate(() => window.switchboard.sessions.cards())) as Card[]).find((x) => x.title === title))?.liveId, { timeout: 25_000 })
    .toBeTruthy();
  return { cardId: c!.cardId, liveId: c!.liveId! };
}

async function runCommand(w: Page, title: string): Promise<void> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await expect(w.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await w.keyboard.type(title);
  await w.keyboard.press('Enter');
}

/** A loopback server that answers every request with `body(url)` as JSON. */
async function serveJson(body: (url: string) => unknown): Promise<{ url: string; stop: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'max-age=10, public' });
    res.end(JSON.stringify(body(req.url ?? '')));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise<void>((r) => server.close(() => r())),
  };
}

test.describe('manual screenshots (#1082)', () => {
  test.skip(!process.env.SWITCHBOARD_MANUAL_SHOTS, 'set SWITCHBOARD_MANUAL_SHOTS=1 — npm run manual:shots');
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('the core pages', async () => {
    test.setTimeout(300_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    const billing = plainProject(parent, 'billing-api', '# Billing API\n\nInvoices and payments.\n');
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script(billing)), 'utf8');

    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile },
    });
    const w = a.window;
    await placeWindow(a, onTestDisplay(a, { x: 20, y: 20, ...WINDOW }));
    await expect(w.getByText('acme-storefront').first()).toBeVisible({ timeout: 25_000 });
    // The dark theme a fresh install shows on a dark-mode machine (owner's pick).
    await setTheme(w, 'nordic');

    const newSession = w.getByRole('button', { name: '+ session' });
    const composer = w.getByPlaceholder(/^Message .+…$/);
    const tabs = w.locator('[data-testid="view-tabs"]');
    const autonomy = w.locator('[data-testid="composer-autonomy"]');

    // ── one session, before anything has been asked of it ────────────────────
    await tidy(w, parent);
    await shot(
      w,
      'new-session-button',
      // The button moved into the Sessions list, beside "+ project" (#1163), so
      // the picture is framed from the list's own left edge and the label sits
      // BELOW the button: to its right is the workspace, which it would cover.
      [{ target: newSession, label: 'Start a session here', side: 'bottom' }],
      { x: 0, y: Math.max(0, (await around(w, [newSession], 22)).y - 6), width: 640, height: 190 }
    );

    // ── a session that has done some work ────────────────────────────────────
    await composer.click();
    await composer.fill(PROMPT_FEATURE);
    await composer.press('Enter');
    await expect(w.getByText('Want me to store it?')).toBeVisible({ timeout: 30_000 });
    await tidy(w, parent);
    await shot(w, 'session-view', [
      { target: tabs, label: 'Conversation, changed files, commits, review map', side: 'right' },
      { target: w.getByText('Update Todos'), label: 'What Claude did, step by step', side: 'right' },
      { target: w.getByText('normal', { exact: true }), label: 'How much detail to show', side: 'left' },
      { target: composer, label: 'Your next message', side: 'top', alignEnd: true },
    ]);

    await composer.click();
    await composer.fill(PROMPT_FOLLOW_UP);
    await tidy(w, parent);
    await shot(
      w,
      'prompt-box',
      [
        { target: composer, label: 'Type what you want, then press Enter', side: 'top' },
        { target: autonomy, label: 'How much it may do without asking', side: 'bottom' },
      ],
      await around(w, [composer, autonomy], 64)
    );
    await composer.fill('');

    // ── the Changes tab, and one file's diff ─────────────────────────────────
    await tabs.getByText(/^Changes/).click();
    await expect(w.getByText('SettingsPage.tsx').first()).toBeVisible({ timeout: 15_000 });
    await tidy(w, parent);
    await shot(w, 'changes-tab', [
      { target: tabs.getByText(/^Changes/), label: 'Changes — the number is how many files', side: 'top' },
      { target: w.getByText('SettingsPage.tsx').first(), label: 'Click a file to see what changed', side: 'right' },
      { target: w.locator('[data-testid="scm-commit"]'), label: 'Commit when you are happy', side: 'right' },
    ]);
    await w.getByText('SettingsPage.tsx').first().click();
    await expect(w.locator('.monaco-diff-editor').first()).toBeVisible({ timeout: 20_000 });
    await w.waitForTimeout(1200);
    await tidy(w, parent);
    await shot(w, 'changes-diff', [
      { target: w.locator('.monaco-diff-editor').first(), label: 'Before on the left, after on the right', side: 'bottom' },
    ]);

    // ── reading a file in the app ────────────────────────────────────────────
    await w.locator('[data-activity-view="explorer"]').click();
    const tree = w.locator('[data-testid="file-tree"]');
    await expect(tree.getByText('README.md')).toBeVisible({ timeout: 15_000 });
    await tree.getByText('README.md').click();
    const viewer = w.locator('[data-testid="document-viewer"]');
    await expect(viewer).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('[data-testid="doc-rendered"] h1')).toHaveText('Acme Storefront');
    await tidy(w, parent);
    await shot(w, 'document-viewer', [
      { target: tree.getByText('README.md'), label: 'Click a file in the Explorer…', side: 'bottom' },
      { target: viewer, label: '…and it opens here, rendered', side: 'top' },
    ]);
    // close the document again, so what follows has the whole window
    await w.getByRole('tab', { name: /README\.md/ }).getByRole('button').click();
    await expect(viewer).toHaveCount(0);
    await w.locator('[data-activity-view="sessions"]').click();
    await tabs.getByText(/^Session/).click();

    // ── a second session, waiting on you ─────────────────────────────────────
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, billing);
    await newSession.click();
    await expect(w.getByText('billing-api').first()).toBeVisible({ timeout: 25_000 });
    await streamPrompter(a)('billing-api', PROMPT_BUILD);
    const allow = w.getByRole('button', { name: 'Allow', exact: true });
    await expect(allow).toBeVisible({ timeout: 30_000 });
    await w.waitForTimeout(800);
    await tidy(w, parent);
    // the state words on the left list (#1351): "approval" and "waiting for you"
    const approvalWord = w.locator('nav .rail-row[data-wait-state="approval"] [data-rail-state]').first();
    const waitingWord = w.locator('nav .rail-row[data-wait-state="waiting"] [data-rail-state]').first();
    await shot(w, 'approval-bar', [
      { target: allow, label: 'Let it do this once', side: 'top' },
      { target: w.getByRole('button', { name: 'Deny', exact: true }), label: 'Or stop it', side: 'bottom' },
      { target: approvalWord, label: 'This session is waiting on you', side: 'right' },
    ]);
    const rows = [
      w.getByText('Add a dark mode toggle').first(),
      waitingWord,
      w.getByText('Run the production build').first(),
      approvalWord,
    ];
    await shot(
      w,
      'sessions-list',
      [
        { target: waitingWord, label: 'Finished its turn, waiting for you', side: 'right' },
        { target: approvalWord, label: 'Waiting for your approval', side: 'right' },
      ],
      { ...(await around(w, rows, 40)), x: 0, width: 660 }
    );
    await shot(w, 'overview', [
      { target: rows, label: 'Every session, and which one needs you', side: 'bottom' },
      { target: newSession, label: 'Start a session', side: 'right' },
      { target: w.locator('.dv-tab', { hasText: 'billing-api' }), label: 'The session you are looking at', side: 'right' },
      { target: composer, label: 'Talk to it here', side: 'top', alignEnd: true },
    ]);

    // ── a busy workspace, and the same sessions listed across the top (#965) ──
    // A third session, held WORKING by the fake CLI's `!hang` (a turn that is
    // started and never finished), beside the two that are waiting on you.
    const docs = plainProject(parent, 'docs-site', '# Docs site\n\nThe public documentation.\n');
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, docs);
    await newSession.click();
    await expect(w.getByText('docs-site').first()).toBeVisible({ timeout: 25_000 });
    await streamPrompter(a)('docs-site', '!hang');
    const workingRow = w.locator('nav .rail-row[data-session-status="working"]').first();
    await expect(workingRow).toBeVisible({ timeout: 30_000 });
    await w.waitForTimeout(800);
    await tidy(w, parent);
    await renameHang(w);
    await shot(w, 'busy-session', [
      { target: workingRow, label: 'Working right now', side: 'right' },
      { target: approvalWord, label: 'Waiting for your approval', side: 'right' },
      { target: waitingWord, label: 'Finished, waiting for you', side: 'right' },
    ]);

    // the same three, across the top: Settings ▸ Appearance ▸ sessions on top
    const settings = await openSettingsTab(w, 'appearance');
    await settings.locator('[data-sessions-placement="top"]').check();
    await closeSettings(w);
    const strip = w.getByTestId('sessions-strip');
    await expect(strip).toBeVisible({ timeout: 10_000 });
    await w.waitForTimeout(500);
    await tidy(w, parent);
    await renameHang(w);
    const stripBox = await strip.boundingBox();
    await shot(
      w,
      'sessions-strip',
      [{ target: strip, label: 'Every session, one line across the top', side: 'bottom' }],
      stripBox
        ? { x: 0, y: Math.max(0, stripBox.y - 8), width: WINDOW.width, height: Math.min(260, stripBox.height + 120) }
        : undefined
    );
  });
  // ── five things that shipped without a picture (0.8.117, 0.8.118) ──────────
  //
  // Each is small and each is something you would not find by reading: a meter
  // in a corner, a picture after a word, a box that appears when the pointer
  // rests, a marker that exists only while a drag is in the air. So every one is
  // a CLOSE-UP, clipped to the thing, with one label.
  test('the small things', async () => {
    test.setTimeout(300_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    const billing = plainProject(parent, 'billing-api', '# Billing API\n\nInvoices and payments.\n');
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script(billing)), 'utf8');

    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile },
    });
    const w = a.window;
    await placeWindow(a, onTestDisplay(a, { x: 20, y: 20, ...WINDOW }));
    await expect(w.getByText('acme-storefront').first()).toBeVisible({ timeout: 25_000 });
    await setTheme(w, 'nordic');

    const composer = w.getByPlaceholder(/^Message .+…$/);
    await composer.click();
    await composer.fill(PROMPT_FEATURE);
    await composer.press('Enter');
    await expect(w.getByText('Want me to store it?')).toBeVisible({ timeout: 30_000 });
    await tidy(w, parent);

    // ── the picture after each tool name ─────────────────────────────────────
    const icons = w.locator('svg[data-tool-icon]');
    await expect(icons.first()).toBeVisible({ timeout: 15_000 });
    const iconClip = await around(w, [icons.first(), icons.last()], 46);
    await shot(
      w,
      'tool-icons',
      // ABOVE it: to the right is the file's path, which is the row's point
      [{ target: icons.first(), label: 'A picture for the kind of step', side: 'top' }],
      // from the left edge of the conversation, wide enough to read each row
      { ...iconClip, width: Math.max(iconClip.width, 760) }
    );

    // ── the context meter ────────────────────────────────────────────────────
    const meter = w.locator('[data-testid="composer-context"]');
    await expect(meter).toBeVisible({ timeout: 15_000 });
    const options = w.locator('[data-testid="composer-options"]');
    await shot(
      w,
      'context-meter',
      [{ target: meter, label: 'How full this session is', side: 'top', alignEnd: true }],
      await around(w, [options, meter], 60)
    );

    // ── rest the pointer on a session: the last thing you asked it ───────────
    const row = w.locator('nav [data-last-prompt-for]').first();
    const hover = w.locator('[data-testid="last-prompt-hover"]');
    const rowBox = (await row.boundingBox())!;
    await shot(
      w,
      'last-prompt-hover',
      [],
      { x: 0, y: Math.max(0, rowBox.y - 60), width: 820, height: 250 },
      // AFTER the labels would be drawn: the box follows the pointer, and it
      // only opens once the pointer has rested
      async () => {
        await w.mouse.move(2, 2);
        await row.hover();
        await expect(hover).toBeVisible({ timeout: 10_000 });
      }
    );
    await w.mouse.move(2, 2);
    await expect(hover).toHaveCount(0);

    // ── the blue marker while a tab is in the air ────────────────────────────
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, billing);
    await w.getByRole('button', { name: '+ session' }).click();
    await expect(w.locator('.dv-tab .identity-tab')).toHaveCount(2, { timeout: 25_000 });
    // side by side, so each session has a row of tabs of its own
    await w.locator('[data-layout-preset="columns2"]').click();
    await tidy(w, parent);
    const from = w.locator('.dv-tab', { hasText: 'billing-api' });
    const onto = w.locator('.dv-tab', { hasText: 'acme-storefront' });
    const a1 = (await from.boundingBox())!;
    const b1 = (await onto.boundingBox())!;
    const marker = w.locator('.dv-drop-target-selection');
    await shot(
      w,
      'tab-drop-marker',
      [],
      { x: Math.max(0, b1.x - 60), y: Math.max(0, b1.y - 40), width: 900, height: 230 },
      // the marker exists only while the button is down, so the picture is
      // taken mid-drag and the tab is let go afterwards
      async () => {
        await w.mouse.move(a1.x + a1.width / 2, a1.y + a1.height / 2);
        await w.mouse.down();
        await w.mouse.move(a1.x + a1.width / 2 + 8, a1.y + a1.height / 2 + 5, { steps: 3 });
        // the RIGHT half of the other tab: "it will land after this one"
        const to = { x: b1.x + b1.width * 0.75, y: b1.y + b1.height / 2 };
        await w.mouse.move((a1.x + to.x) / 2, to.y, { steps: 8 });
        await w.mouse.move(to.x, to.y, { steps: 10 });
        await w.mouse.move(to.x + 1, to.y, { steps: 2 });
        await expect(marker.first()).toBeVisible({ timeout: 10_000 });
      }
    );
    await w.mouse.up();
  });

  test('an empty workspace', async () => {
    test.setTimeout(120_000);
    // no session at all: what a first launch looks like
    a = await launchApp({ env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = a.window;
    await placeWindow(a, onTestDisplay(a, { x: 20, y: 20, ...WINDOW }));
    const start = w.getByTestId('empty-workspace-new-session');
    await expect(start).toBeVisible({ timeout: 25_000 });
    await setTheme(w, 'nordic');
    // for the build stamp in the title bar; there are no paths on this screen
    await tidy(w, os.tmpdir());
    await shot(w, 'empty-workspace', [{ target: start, label: 'Pick a folder to begin', side: 'bottom' }]);
  });

  // The window with a project's worktrees (page 35).
  test('the worktrees of a project', async () => {
    test.setTimeout(120_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    git(shop, ['checkout', '-q', '-f', 'main']);
    for (const name of ['search', 'checkout']) git(shop, ['worktree', 'add', '-q', '-b', `feature/${name}`, path.join(parent, name)]);
    a = await launchApp({ seedFolder: shop, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    const w = await staged(a, 'acme-storefront');
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, shop);
    await w.locator('[data-rail-open-project]').click();
    const opening = w.getByTestId('open-project-dialog');
    await opening.locator('[data-open-project-browse]').click();
    await expect(opening.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await opening.locator('[data-open-project-ok]').click();
    await expect(opening).toBeHidden();
    const project = w.locator('nav [data-project-card]');
    await expect(project).toBeVisible({ timeout: 15_000 });
    const list = await openWorktrees(w);
    await expect(list.locator('[data-worktree]')).toHaveCount(3, { timeout: 15_000 });
    await w.mouse.move(2, 2);
    await w.waitForTimeout(500);
    await tidy(w, parent, { ' 0.0.0': '', '=0.0.0': '' });
    await shot(w, 'worktrees-window', [], await around(w, [list], 0));
  });

  // ── the rest of the manual ─────────────────────────────────────────────────
  //
  // One picture per remaining page, in three launches. The second and third
  // exist only because the update feed and the provider-status feed are read at
  // boot and change what every OTHER picture would show (a dialog over the
  // window; "provider degraded" in the status bar), so each gets an app of its
  // own rather than leaking into the rest.

  test('the reference pages', async () => {
    test.setTimeout(420_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent, { tooling: true });
    const billing = plainProject(parent, 'billing-api', '# Billing API\n\nInvoices and payments.\n');
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script(billing)), 'utf8');

    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile },
    });
    const w = await staged(a, 'acme-storefront');

    const composer = w.getByPlaceholder(/^Message .+…$/);
    const tabs = w.locator('[data-testid="view-tabs"]');

    // ── slash commands — BEFORE the first turn, while the list is the app's own
    // curated one; after it the stand-in reports a made-up command of its own
    await composer.click();
    await composer.pressSequentially('/');
    const completions = w.locator('[data-completion-list]');
    await expect(completions).toBeVisible({ timeout: 15_000 });
    // The stand-in's list carries one command that exists only to prove the
    // list is the stand-in's. Like `claude-fake-1` in `tidy`, it is taken out
    // so the picture shows what a real session shows.
    await w.evaluate(() => {
      for (const row of document.querySelectorAll('[data-completion-row]')) {
        if (row.textContent?.includes('curated-only')) row.remove();
      }
    });
    await tidy(w, parent);
    await shot(
      w,
      'slash-commands',
      [
        { target: composer, label: 'Type / in the prompt box…', side: 'bottom' },
        { target: completions, label: '…and pick from what this session knows', side: 'top' },
      ],
      await around(w, [completions, composer], 70)
    );
    await w.keyboard.press('Escape');

    // ── a session that has done some work ────────────────────────────────────
    await composer.click();
    await composer.fill(PROMPT_FEATURE);
    await composer.press('Enter');
    await expect(w.getByText('Want me to store it?')).toBeVisible({ timeout: 30_000 });

    // ── the command palette ──────────────────────────────────────────────────
    await w.keyboard.press(`${MOD}+Shift+P`);
    const palette = w.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await tidy(w, parent);
    await shot(w, 'command-palette', [
      { target: w.getByPlaceholder('Type a command or a session name…'), label: 'Type a few letters of what you want', side: 'top' },
      { target: w.locator('[data-palette-rows]').getByRole('option').first(), label: 'Enter runs the highlighted one', side: 'right' },
    ]);
    await w.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);

    // ── find ─────────────────────────────────────────────────────────────────
    await w.locator('[data-feed-region]').click({ position: { x: 5, y: 5 } });
    await w.keyboard.press(`${MOD}+f`);
    const findInput = w.locator('[data-testid="find-input"]');
    await findInput.fill('toggle');
    await expect(w.locator('[data-testid="find-count"]')).toContainText(/of/, { timeout: 15_000 });
    await tidy(w, parent);
    await shot(w, 'find', [
      { target: findInput, label: 'Ctrl+F, then what you are looking for', side: 'bottom' },
      { target: w.locator('[data-testid="find-count"]'), label: 'How many, and which one you are on', side: 'bottom' },
      { target: w.locator('mark[data-feed-match-current]').first(), label: 'The current match', side: 'right' },
    ]);
    await w.locator('[data-testid="find-close"]').click();

    // ── choosing a model ─────────────────────────────────────────────────────
    const model = w.locator('[data-testid="composer-model"]');
    await model.click();
    const modelMenu = w.locator('[data-testid="model-quick-menu"]');
    await expect(modelMenu).toBeVisible();
    // The stand-in's own model heads the list; it is shown as the one a real
    // session would have ticked. The menu fills in after it opens, hence the
    // second pass at the last moment.
    const realNames = { 'Fake (default)': 'Opus', 'claude-fake-1': 'claude-opus-5' };
    await expect(modelMenu.locator('[data-model]').first()).toBeVisible();
    await w.waitForTimeout(400);
    await tidy(w, parent, realNames);
    await shot(
      w,
      'model-menu',
      [
        { target: model, label: 'Click the model name…', side: 'bottom' },
        {
          target: [modelMenu.locator('[data-model]').first(), modelMenu.locator('[data-model]').last()],
          label: '…and pick another — the tick is the one in use',
          side: 'right',
        },
      ],
      undefined,
      () => tidy(w, parent, realNames)
    );
    await w.keyboard.press('Escape');

    // ── the Explorer ─────────────────────────────────────────────────────────
    await w.locator('[data-activity-view="explorer"]').click();
    const tree = w.locator('[data-testid="file-tree"]');
    await expect(tree.getByText('README.md')).toBeVisible({ timeout: 15_000 });
    await tree.getByText('src', { exact: true }).click();
    await tree.getByText('pages', { exact: true }).click();
    await expect(tree.getByText('SettingsPage.tsx')).toBeVisible({ timeout: 15_000 });
    await tidy(w, parent);
    await shot(w, 'files-tab', [
      { target: tree.getByText('README.md'), label: 'Click a file to read it', side: 'bottom' },
      {
        target: tree.locator('[data-testid^="file-tree-row-"]', { hasText: 'SettingsPage.tsx' }).locator('.file-vcs'),
        label: 'M changed, U new — the letters git uses',
        side: 'right',
      },
      { target: tree.getByText('.mcp.json'), label: 'Folders first, then files', side: 'right' },
    ]);
    await w.locator('[data-activity-view="sessions"]').click();

    // ── the History tab ──────────────────────────────────────────────────────
    await tabs.locator('[data-vtab="history"]').first().click();
    await expect(w.locator('.history-row').first()).toBeVisible({ timeout: 20_000 });
    await tidy(w, parent);
    await shot(w, 'history-tab', [
      { target: w.locator('.history-search'), label: 'Filter by words, author, or hash', side: 'right' },
      { target: w.locator('.history-row').last(), label: 'One commit — click it to see its files', side: 'bottom' },
    ]);
    await tabs.getByText(/^Session/).click();

    // ── handing work to a fresh session ──────────────────────────────────────
    await w.getByTitle('Session menu').click();
    await w.getByTestId('card-menu').getByTestId('card-dispatch').click();
    const dispatch = w.locator('[data-testid="dispatch-dialog"]');
    await expect(dispatch).toBeVisible({ timeout: 15_000 });
    await tidy(w, parent);
    await shot(w, 'dispatch', [
      { target: w.locator('[data-dispatch-template="builtin:code-reviewer"]'), label: 'What kind of help you want', side: 'left' },
      { target: w.locator('[data-testid="dispatch-task"]'), label: 'What it will be told — read it first', side: 'left' },
      { target: w.locator('[data-testid="dispatch-go"]'), label: 'Start it', side: 'left' },
    ]);
    await w.keyboard.press('Escape');
    await expect(dispatch).toHaveCount(0);

    // ── MCP servers ──────────────────────────────────────────────────────────
    await runCommand(w, 'MCP servers');
    const mcp = w.locator('[data-testid="mcp-manager"]');
    await expect(mcp).toBeVisible({ timeout: 15_000 });
    await expect(mcp.locator('[data-mcp-server]').first()).toBeVisible({ timeout: 20_000 });
    await tidy(w, parent);
    await shot(w, 'mcp-servers', [
      { target: mcp.locator('[data-mcp-server]').first(), label: 'A server, and where it stands', side: 'left' },
      { target: mcp.getByRole('button', { name: /Add server/ }), label: 'Add one without editing a file', side: 'bottom' },
    ]);
    await w.keyboard.press('Escape');
    await expect(mcp).toHaveCount(0);

    // ── settings ─────────────────────────────────────────────────────────────
    const settings = await openSettings(w);
    await tidy(w, parent);
    await shot(w, 'settings', [
      { target: settings.getByRole('tablist'), label: 'One tab per subject', side: 'right' },
      { target: settings.getByRole('button', { name: 'Done', exact: true }), label: 'Nothing to save — changes apply at once', side: 'left' },
    ]);
    const find = settings.getByRole('combobox', { name: 'Search settings' });
    await find.fill('worktree');
    await expect(settings.locator('[data-settings-result]').first()).toBeVisible();
    await tidy(w, parent);
    await shot(w, 'settings-search', [
      { target: find, label: 'Say it in your own words', side: 'right' },
      { target: settings.locator('.settings-found-place').first(), label: 'The tab it is on', side: 'right' },
    ]);
    await find.fill('');
    await closeSettings(w);

    // ── the performance summary ──────────────────────────────────────────────
    await runCommand(w, 'Show performance summary');
    const perf = w.getByRole('dialog', { name: 'Performance summary' });
    await expect(perf).toBeVisible({ timeout: 15_000 });
    await tidy(w, parent);
    await shot(w, 'performance-summary', [
      { target: perf.locator('[data-perf-row]').first(), label: 'One thing the app timed, and its slowest go', side: 'right' },
    ]);
    await w.keyboard.press('Escape');
    await expect(perf).toHaveCount(0);

    // ── reporting a problem ──────────────────────────────────────────────────
    await runCommand(w, 'Report a problem');
    const report = w.locator('[data-report-dialog]');
    await expect(report).toBeVisible({ timeout: 15_000 });
    await report.locator('[data-report-field="subject"]').fill('The Changes tab stays empty after a commit');
    await tidy(w, parent);
    await shot(w, 'report-problem', [
      { target: report.locator('[data-report-field="subject"]'), label: 'Say what went wrong, in a line', side: 'right' },
      { target: report.locator('[data-report-submit]'), label: 'Bundles the logs for you to send', side: 'left' },
    ]);
    await w.keyboard.press('Escape');
    await expect(report).toHaveCount(0);

    // ── a reply arriving, LAST: this turn never ends ─────────────────────────
    await w.locator('.dv-tab', { hasText: 'acme-storefront' }).click();
    await streamPrompter(a)('acme-storefront', '!partial-md');
    // the whole reply, not only the stretch of it still being written (#716)
    const streaming = w
      .locator('[data-feed-seq]')
      .filter({ has: w.locator('.feed-md[data-feed-streaming]') });
    await expect(streaming).toBeVisible({ timeout: 30_000 });
    // The stand-in streams test words; the picture shows a reply. Nothing else
    // about it is touched — the cursor, the half-finished bold and the working
    // bar are the app's own.
    const reply = {
      '!partial-md': PROMPT_FOLLOW_UP,
      'STREAMED-HEADING': 'Remembering the theme',
      '=with ': 'The choice goes in ',
      '= text': ' when the toggle changes:',
      'BOLD-WHILE-OPEN': 'localStorage',
      'const halfWritten = 1;': "localStorage.setItem('theme', next);",
      'NEVER-CLOSED': 'useTheme',
    };
    await w.waitForTimeout(600);
    await tidy(w, parent, reply);
    const working = w.getByText('Claude Code is working').first();
    await shot(
      w,
      'direct-streaming',
      [
        { target: streaming.last(), label: 'The reply appears as it is written', side: 'top', alignEnd: true },
        { target: working, label: 'Still going', side: 'right' },
      ],
      undefined,
      () => tidy(w, parent, reply)
    );
  });

  test('the update box', async () => {
    test.setTimeout(180_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script(parent)), 'utf8');
    const feed = await serveJson(() => [
      {
        tag_name: `v${NEXT_VERSION}`,
        name: `v${NEXT_VERSION}`,
        body:
          '### Added\n\n- **Hand work to a fresh session.** Pick a role, read the task, and a new session starts on it beside yours.\n' +
          '- The History tab shows which commits are waiting to be pushed.\n\n' +
          '### Fixed\n\n- A narrow session no longer draws its tabs over the numbers beside them.',
        html_url: `https://github.com/badsonstudios/switchboard.ai/releases/tag/v${NEXT_VERSION}`,
        draft: false,
        prerelease: false,
        published_at: '2026-10-01T10:00:00Z',
      },
    ]);
    try {
      a = await launchApp({
        seedFolder: shop,
        env: {
          SWITCHBOARD_FAKE_PROVIDER: 'stream',
          SWITCHBOARD_FAKE_SCRIPT: scriptFile,
          SWITCHBOARD_UPDATE_FEED: `${feed.url}/releases`,
        },
      });
      const box = a.window.locator('[role="dialog"][data-update-state]');
      // The box opens by itself at start-up, over everything — including the
      // Settings window `staged` needs for the theme. Put it away, dress the
      // window, then ask for the check again the way the page describes.
      await expect(box).toHaveAttribute('data-update-state', 'available', { timeout: 30_000 });
      await a.window.keyboard.press('Escape');
      await expect(box).toHaveCount(0);
      const w = await staged(a, 'acme-storefront');
      const composer = w.getByPlaceholder(/^Message .+…$/);
      await composer.click();
      await composer.fill(PROMPT_FEATURE);
      await composer.press('Enter');
      await expect(w.getByText('Want me to store it?')).toBeVisible({ timeout: 30_000 });
      await runCommand(w, 'Check for updates');
      await expect(box).toHaveAttribute('data-update-state', 'available', { timeout: 30_000 });
      await tidy(w, parent);
      await shot(w, 'update-box', [
        { target: box.locator('.feed-md'), label: 'What is new in it', side: 'right' },
        { target: box.getByRole('button', { name: 'Update', exact: true }), label: 'Download, check, and install it', side: 'bottom', alignEnd: true },
        { target: box.getByRole('button', { name: 'Skip this version' }), label: 'Never offer this one again', side: 'left' },
      ]);
    } finally {
      await feed.stop();
    }
  });

  test('the provider status dot', async () => {
    test.setTimeout(180_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(script(parent)), 'utf8');
    const status = await serveJson((url) => {
      const page = { id: 'stub', name: 'Claude', url: 'https://status.claude.com' };
      return url.includes('incidents')
        ? {
            page,
            incidents: [
              {
                id: 'inc-1',
                name: 'Elevated error rates on Claude Code',
                status: 'investigating',
                impact: 'minor',
                shortlink: 'https://stspg.io/inc-1',
              },
            ],
          }
        : { page, status: { indicator: 'minor', description: 'Degraded Performance' } };
    });
    try {
      a = await launchApp({
        seedFolder: shop,
        env: {
          SWITCHBOARD_FAKE_PROVIDER: 'stream',
          SWITCHBOARD_FAKE_SCRIPT: scriptFile,
          SWITCHBOARD_STATUS_FEED: status.url,
        },
      });
      const w = await staged(a, 'acme-storefront');
      const composer = w.getByPlaceholder(/^Message .+…$/);
      await composer.click();
      await composer.fill(PROMPT_FEATURE);
      await composer.press('Enter');
      await expect(w.getByText('Want me to store it?')).toBeVisible({ timeout: 30_000 });
      const dot = w.locator('[data-testid="service-health"]');
      await expect(dot).toHaveAttribute('data-state', 'degraded', { timeout: 30_000 });
      await tidy(w, parent);
      await shot(w, 'provider-status', [
        { target: dot, label: 'The provider is having trouble — it is not you', side: 'top' },
      ]);
    } finally {
      await status.stop();
    }
  });

  // Each AI in its own colour (#1326): one session on each of Claude, Codex and
  // Gemini, the tab strip in a dark and a light theme. The Claude fake is the
  // default; `ai-colours` registers the fake ACP agent as `codex` and `gemini`
  // too, so those two sessions are on those AIs by id and their badges draw the
  // catalog's Codex and Gemini icons, exactly as the real ones would.
  // The board of a PM session, and its row in the Sessions list (issue 2144).
  // `SWITCHBOARD_MANUAL_SHOTS_THEME=daylight` takes the same pictures in a light theme.
  test('the PM board', async () => {
    test.setTimeout(180_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    git(shop, ['checkout', '-q', '-f', 'main']);
    withCi(shop);
    // GitHub's answers for the board: a remote to have pull requests on, and the stand-in for `gh`
    const remote = path.join(parent, 'storefront.git');
    git(parent, ['init', '-q', '--bare', '-b', 'main', remote]);
    git(shop, ['remote', 'add', 'origin', remote]);
    git(shop, ['push', '-q', '-u', 'origin', 'main']);
    const prs = path.join(parent, 'gh.json');
    const pull = (number: number, headRefName: string, state: string, isDraft = false): Record<string, unknown> => ({
      number, headRefName, state, isDraft, url: `https://github.com/acme/storefront/pull/${number}`, isCrossRepository: false,
    });
    fs.writeFileSync(
      prs,
      JSON.stringify([
        pull(233, 'feature/204-order-emails', 'OPEN', true),
        pull(231, 'feature/198-filters', 'OPEN'),
        pull(229, 'feature/201-size-chart', 'OPEN'),
        pull(227, 'fix/returns-typo', 'MERGED'),
        pull(226, 'fix/footer-link', 'MERGED'),
      ])
    );
    const run = (say: string, call: Record<string, unknown>): Record<string, unknown> => working(say, [['Read', { file_path: 'README.md' }, '9 lines'], ['Bash', call]]);
    const does: Record<string, Record<string, unknown>> = {
      'Add gift cards to the cart': run('The cart totals live in one hook.', { command: 'npm test -- cart', description: 'Run the cart tests' }),
      'Show stock on the product page': working('I will start with the product page.', [['Edit', { file_path: 'src/pages/ProductPage.tsx', old_string: 'a', new_string: 'b' }]]),
      'Speed up the search box': run('First the numbers as they are now.', { command: 'npm run bench', description: 'Measure the search box' }),
      'Review the order e-mails': working('Reading the change first.', [['Read', { file_path: 'src/email/order.ts' }]]),
      'Keep the filters after a reload': { say: 'Done and pushed.' },
      'Fix the broken size chart': { say: 'Done and pushed.' },
    };
    const scriptFile = path.join(parent, 'script.json');
    // a worker session's first prompt has its brief around the task, so each is sent on its own below
    fs.writeFileSync(scriptFile, JSON.stringify(does), 'utf8');
    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile, SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1', SWITCHBOARD_FAKE_GH_PRS: prs },
    });
    const w = await staged(a, 'acme-storefront');
    if (process.env.SWITCHBOARD_MANUAL_SHOTS_THEME) await setTheme(w, process.env.SWITCHBOARD_MANUAL_SHOTS_THEME);
    type Card = { cardId: string; title: string; liveId?: string };
    const live = async (title: string): Promise<{ cardId: string; liveId: string }> => {
      let c: Card | undefined;
      await expect
        .poll(async () => (c = ((await w.evaluate(() => window.switchboard.sessions.cards())) as Card[]).find((x) => x.title === title))?.liveId, { timeout: 25_000 })
        .toBeTruthy();
      return { cardId: c!.cardId, liveId: c!.liveId! };
    };
    const words = 'Close the eight tickets for the autumn release';
    const pm = await projectPm(a, w, shop, words);
    await startJob(a, pm, { words, templateId: 'code', atOnce: 8 });
    const call = async (name: string, args: Record<string, unknown>, caller = pm.liveId): Promise<void> => {
      const r = await a.app.evaluate(
        (_e, [t, from, input]) => {
          const g = globalThis as unknown as Record<string, unknown>;
          type Fn = (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string }>;
          return t === 'start' ? (g.__switchboardStartSession as Fn)(from, input) : (g.__switchboardPm as Record<string, Fn>)[t](from, input);
        },
        [name, caller, args] as const
      );
      expect(r.ok, r.reason).toBe(true);
    };
    const link = (n: number): string => `https://github.com/acme/storefront/issues/${n}`;
    const items: Array<[number, string, string]> = [
      [212, 'Gift cards in the cart', 'gift-cards'],
      [215, 'Stock on the product page', 'stock'],
      [219, 'Faster search box', 'search-speed'],
      [204, 'Order e-mails in the customer’s language', 'order-emails'],
      [198, 'Filters survive a reload', 'filters'],
      [201, 'Size chart opens on phones', 'size-chart'],
      [190, 'Broken link in the footer', 'footer-link'],
      [193, 'Typo on the returns page', 'returns-typo'],
    ];
    await call('addItems', { items: items.map(([n, title]) => ({ id: `#${n}`, title, link: link(n) })) });
    for (const [n, , name] of items.slice(0, 6)) {
      const dir = path.join(parent, name);
      git(shop, ['worktree', 'add', '-q', '-b', `feature/${n}-${name}`, dir]);
      await call('start', { folder: dir, prompt: `Ticket ${n}`, name, item: `#${n}` });
      await live(name);
    }
    await call('start', { folder: path.join(parent, 'order-emails'), prompt: 'Review it', name: 'review-emails', item: '#204', purpose: 'review' });
    const pr = (n: number): string => `https://github.com/acme/storefront/pull/${n}`;
    for (const stage of ['QA', 'Working', 'QA']) await call('updateItem', { item: '#204', stage });
    await call('updateItem', { item: '#198', stage: 'PR', pr: pr(231) });
    await call('updateItem', { item: '#201', stage: 'PR', pr: pr(229), needs_you: 'Try the size chart on your phone, then merge it' });
    await call('updateItem', { item: '#190', pr: pr(226) });
    await call('updateItem', { item: '#193', pr: pr(227) });
    await call('endItem', { item: '#190', ending: 'done' });
    await call('endItem', { item: '#193', ending: 'done' });
    const prompt = streamPrompter(a);
    const sessions = ['gift-cards', 'stock', 'search-speed', 'review-emails', 'filters', 'size-chart'];
    // the user talks to one of them; the others are given their work as the PM session would
    for (const [i, text] of Object.keys(does).entries()) {
      if (sessions[i] === 'stock') await prompt(sessions[i], text);
      else {
        const { liveId } = await live(sessions[i]);
        await w.evaluate(([id, t]) => window.switchboard.sessions.submitPrompt(id, t, undefined, true), [liveId, text] as const);
      }
    }
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, '!rate-limit allowed 200000 seven_day 0.41', undefined, true), pm.liveId);
    // a second job beside it: its items are on the same board
    await startJob(a, pm, { words: 'Write the help texts for gift cards', instruction: 'wait for me before you merge', typed: true });
    await call('addItems', { job: 2, items: [{ id: '#220', title: 'Help: paying with a gift card' }, { id: '#221', title: 'Help: a lost gift card' }] });
    await openPm(w, path.basename(shop));
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(w.locator('[data-pm-row="#212"] [data-pm-now]')).toContainText('cart tests', { timeout: 20_000 });
    await expect(w.locator('[data-pm-row="#204"] [data-pm-now]')).toContainText('order.ts');
    await expect(w.locator('[data-pm-fact="week"]')).toContainText('41%');
    // GitHub is asked when the user comes back to the window, at most once a minute
    const ahead = (ms: number): Promise<void> =>
      a.app.evaluate((_e, by) => {
        const g = globalThis as unknown as { __realNow?: () => number };
        const real = (g.__realNow ??= Date.now.bind(Date));
        Date.now = () => real() + by;
      }, ms);
    await ahead(120_000);
    await w.evaluate(() => void window.dispatchEvent(new Event('focus')));
    await expect(w.locator('[data-pm-row="#198"] [data-pm-pr-state]')).toBeVisible({ timeout: 30_000 });
    await expect(w.locator('[data-pm-row="#190"] [data-pm-pr-state="merged"]')).toHaveCount(1);
    await ahead(0);
    const still = async (): Promise<void> => {
      await w.mouse.move(2, 2);
      await w.waitForTimeout(500);
      await tidy(w, parent, { ' 0.0.0': '', '=0.0.0': '' });
    };
    const openDetails = async (item: string): Promise<Locator> => {
      await w.locator(`[data-pm-row="${item}"] [data-pm-details]`).click();
      const at = w.locator(`[data-pm-details-of="${item}"]`);
      await expect(at.locator('[data-worktree-branch]')).toBeVisible({ timeout: 15_000 });
      return at;
    };
    const board = w.locator('[data-pm-board]');
    const block = w.locator('nav [data-project-card]');
    const clipOf = async (l: Locator, pad: number): Promise<Clip> => around(w, [l], pad);
    await still();
    await shot(w, 'pm-board-list', [], await boardClip(w, board));
    await w.locator('[data-pm-job-pick]').nth(1).click();
    await still();
    await shot(w, 'pm-board-one-job', [], await boardClip(w, board));
    await w.locator('[data-pm-filter-all]').click();
    await shot(w, 'pm-row-open', [], await clipOf(block, 6));
    const reviewed = w.locator('[data-pm-row="#204"]');
    await reviewed.locator('[data-pm-chip]').hover();
    const trail = w.locator('[data-pm-trail]');
    await expect(trail).toBeVisible();
    await shot(w, 'pm-item-stages', [], await around(w, [reviewed.locator('[data-pm-chip]'), trail, reviewed.locator('[data-pm-now]')], 12));
    const worktree = await openDetails('#201');
    await still();
    await shot(w, 'pm-item-worktree', [], await around(w, [w.locator('[data-pm-row="#201"]'), worktree], 8));
    await w.locator('[data-pm-row="#201"] [data-pm-details]').click();
    await w.locator('[data-board-layout="columns"]').click();
    await still();
    await shot(w, 'pm-board-columns', [], await boardClip(w, board));
    if (process.env.SWITCHBOARD_MANUAL_SHOTS_DIR !== undefined) {
      // for whoever checks the board: both layouts in a card of 400 px
      const width = (to: string): Promise<void> => board.evaluate((el: HTMLElement, px) => void (el.style.width = px), to);
      await width('400px');
      for (const layout of ['columns', 'list']) {
        await w.locator(`[data-board-layout="${layout}"]`).click();
        await still();
        await shot(w, `pm-board-${layout}-400`, [], await boardClip(w, board));
      }
      await width('');
    }
    await w.locator('nav [data-project-toggle]').click();
    await still();
    await shot(w, 'pm-row-folded', [], await clipOf(block, 6));
  });

  // The three looks of the Sessions list, each on the same sessions (issue 2198).
  // With `SWITCHBOARD_MANUAL_SHOTS_DIR` somewhere else they are also taken in a
  // light theme and with the list at its narrowest.
  test('the looks of the Sessions list', async () => {
    test.setTimeout(240_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    git(shop, ['checkout', '-q', '-f', 'main']);
    const does: Record<string, Record<string, unknown>> = {
      'Add gift cards to the cart': working('The cart totals live in one hook.', [['Read', { file_path: 'README.md' }, '9 lines'], ['Bash', { command: 'npm test -- cart', description: 'Run the cart tests' }]]),
      'Review the gift cards': working('Reading the change first.', [['Read', { file_path: 'src/cart.ts' }]]),
      'Write the release notes': { say: 'The notes are in RELEASE.md.' },
    };
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(does), 'utf8');
    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile, SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const w = await staged(a, 'acme-storefront');
    type Card = { cardId: string; title: string; liveId?: string };
    const live = async (title: string): Promise<{ cardId: string; liveId: string }> => {
      let c: Card | undefined;
      await expect
        .poll(async () => (c = ((await w.evaluate(() => window.switchboard.sessions.cards())) as Card[]).find((x) => x.title === title))?.liveId, { timeout: 25_000 })
        .toBeTruthy();
      return { cardId: c!.cardId, liveId: c!.liveId! };
    };
    const words = 'Close the tickets for the autumn release';
    const pm = await projectPm(a, w, shop, words);
    await startJob(a, pm, { words, templateId: 'code', atOnce: 8 });
    const call = async (name: string, args: Record<string, unknown>, caller = pm.liveId): Promise<void> => {
      const r = await a.app.evaluate(
        (_e, [t, from, input]) => {
          const g = globalThis as unknown as Record<string, unknown>;
          type Fn = (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string }>;
          if (t === 'as before') return (g.__switchboardStartAsBefore as Fn)(from, input);
          return t === 'start' ? (g.__switchboardStartSession as Fn)(from, input) : (g.__switchboardPm as Record<string, Fn>)[t](from, input);
        },
        [name, caller, args] as const
      );
      expect(r.ok, r.reason).toBe(true);
    };
    const items: Array<[number, string, string]> = [
      [212, 'gift-cards', 'Gift cards in the cart'],
      [215, 'stock', 'Stock on the product page'],
      [219, 'search-speed', 'Faster search box'],
      [198, 'filters', 'Filters survive a reload'],
    ];
    await call('addItems', { items: [...items.map(([n, , title]) => ({ id: `#${n}`, title })), { id: '#220', title: 'Help: paying with a gift card' }] });
    for (const [n, name] of items) {
      const dir = path.join(parent, name);
      git(shop, ['worktree', 'add', '-q', '-b', `feature/${n}-${name}`, dir]);
      await call('start', { folder: dir, prompt: `Ticket ${n}`, name, item: `#${n}` });
      await live(name);
    }
    await call('updateItem', { item: '#212', stage: 'QA' });
    await call('start', { folder: path.join(parent, 'gift-cards'), prompt: 'Review it', name: 'review-gift-cards', item: '#212', purpose: 'review' });
    await call('updateItem', { item: '#198', stage: 'PR' });
    // and two in a worktree of its own, one started by the other
    const notes = path.join(parent, 'release-notes');
    git(shop, ['worktree', 'add', '-q', '-b', 'release-notes', notes]);
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, notes);
    await w.getByRole('button', { name: '+ session' }).click();
    const own = await live('release-notes');
    // (only a PM starts sessions now: this stands for one that an earlier version started)
    await call('as before', { folder: notes, prompt: 'Check the links', name: 'Check the links' }, own.liveId);
    const list = w.locator('nav');
    // one that is in no project
    const outside = path.join(parent, 'ideas');
    fs.mkdirSync(outside);
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, outside);
    await w.getByRole('button', { name: '+ session' }).click();
    await live('ideas');
    // and a second PM, that nobody has written to (issue 2354)
    await list.locator('[data-project-add-pm]').click();
    await w.locator('[data-new-pm-name]').fill('PM: the web shop on phones');
    await w.keyboard.press('Enter');
    await expect(list.locator('.rail-row[data-pm]')).toHaveCount(2, { timeout: 15_000 });

    const send = async (title: string, text: string): Promise<void> => {
      const { liveId } = await live(title);
      await w.evaluate(([id, t]) => window.switchboard.sessions.submitPrompt(id, t, undefined, true), [liveId, text] as const);
    };
    await send('gift-cards', 'Add gift cards to the cart');
    await send('review-gift-cards', 'Review the gift cards');
    await send('release-notes', 'Write the release notes');
    await send('Check the links', 'Add gift cards to the cart');
    await send('stock', '!permstream npm run stock');
    await send('search-speed', '!askstream');

    await list.locator('.rail-row [data-rail-title]').getByText('Gift cards in the cart', { exact: true }).click();
    await expect(list.locator('[data-session-status="needs-permission"]')).toHaveCount(1, { timeout: 20_000 });
    await expect(list.locator('[data-session-status="needs-input"]')).toHaveCount(1, { timeout: 20_000 });
    const pick = async (look: string): Promise<void> => {
      const settings = await openSettingsTab(w, 'appearance');
      await settings.locator(`[data-list-look-option="${look}"]`).check();
      await closeSettings(w);
      await expect(list).toHaveAttribute('data-list-look', look);
    };
    const take = async (name: string): Promise<void> => {
      await w.mouse.move(700, 400);
      await w.waitForTimeout(500);
      await tidy(w, parent);
      // the whole list, from what needs you to the last plain session
      const c = await around(w, [w.locator('[data-needs-you-block]'), list.locator('.rail-row').last()], 6);
      await shot(w, name, [], c);
    };
    const elsewhere = process.env.SWITCHBOARD_MANUAL_SHOTS_DIR !== undefined;
    // as tall as the whole list is in its narrowest, boxed form
    await placeWindow(a, onTestDisplay(a, { x: 20, y: 0, ...WINDOW, height: 1200 }));
    for (const look of ['boxed', 'tree', 'column']) {
      await pick(look);
      await take(`list-look-${look}`);
    }
    if (!elsewhere) return;
    const widen = async (to: number): Promise<void> => {
      const nav = (await list.boundingBox())!;
      const h = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
      await w.mouse.move(h.x + h.width / 2, h.y + 300);
      await w.mouse.down();
      await w.mouse.move(nav.x + to, h.y + 300, { steps: 6 });
      await w.mouse.up();
      await expect.poll(async () => Math.round((await list.boundingBox())!.width)).toBe(to);
    };
    for (const theme of ['nordic', 'daylight']) {
      await setTheme(w, theme);
      for (const px of [286, 200]) {
        await widen(px);
        for (const look of ['boxed', 'tree', 'column']) {
          await pick(look);
          await take(`list-look-${look}-${theme}-${px}`);
        }
      }
    }
  });

  // A project's rules (issue 2145).
  test('the project rules', async () => {
    test.setTimeout(120_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    git(shop, ['checkout', '-q', '-f', 'main']);
    fs.mkdirSync(path.join(shop, '.switchboard'));
    fs.writeFileSync(
      path.join(shop, '.switchboard', 'pm-rules.md'),
      [
        '- Start command: /start-ticket {item}',
        '- Finish command: /finish-ticket {item}',
        '## Playbook',
        'Do the tickets marked "urgent" first.',
        '## Worker brief',
        'Never change the database by hand.',
        '',
      ].join('\n'),
      'utf8'
    );
    a = await launchApp({ seedFolder: shop, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_PM: '1' } });
    const w = await staged(a, 'acme-storefront');
    if (process.env.SWITCHBOARD_MANUAL_SHOTS_THEME) await setTheme(w, process.env.SWITCHBOARD_MANUAL_SHOTS_THEME);
    const still = async (): Promise<void> => {
      await w.mouse.move(2, 2);
      await w.waitForTimeout(500);
      await tidy(w, parent, { ' 0.0.0': '', '=0.0.0': '' });
    };
    await a.app.evaluate(({ dialog }, d) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
    }, shop);
    await w.locator('[data-rail-open-project]').click();
    const opening = w.getByTestId('open-project-dialog');
    await opening.locator('[data-open-project-browse]').click();
    await expect(opening.locator('[data-open-project-status]')).toHaveAttribute('data-open-project-status', 'repo', { timeout: 15_000 });
    await opening.locator('[data-open-project-ok]').click();
    await expect(opening).toBeHidden();
    await w.locator('nav [data-project-menu]').first().click();
    await w.getByRole('menuitem', { name: 'Project settings…' }).click();
    const rules = w.getByTestId('project-settings-dialog');
    await rules.getByRole('tab', { name: 'Project rules' }).click();
    await expect(rules.locator('[data-pm-rule="startCommand"]')).toHaveValue('/start-ticket {item}', { timeout: 15_000 });
    await still();
    await shot(w, 'pm-rules', [], await around(w, [rules], 0));
    await w.keyboard.press('Escape');
    await expect(rules).toHaveCount(0);
  });

  // A job held up, what was not closed, and the jobs before it (issue 2147).
  // The same theme switch as `the PM board`. The other states of the header are
  // taken too when `SWITCHBOARD_MANUAL_SHOTS_DIR` points somewhere else; the
  // manual shows only two.
  test('a PM job paused, finished jobs, and the board of a closed PM', async () => {
    test.setTimeout(180_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    git(shop, ['checkout', '-q', '-f', 'main']);
    withCi(shop);
    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_SIBLING_SEND: '1', SWITCHBOARD_E2E_PM: '1' },
    });
    const w = await staged(a, 'acme-storefront');
    if (process.env.SWITCHBOARD_MANUAL_SHOTS_THEME) await setTheme(w, process.env.SWITCHBOARD_MANUAL_SHOTS_THEME);
    type Card = { cardId: string; title: string; liveId?: string };
    const live = async (title: string): Promise<{ cardId: string; liveId: string }> => {
      let c: Card | undefined;
      await expect
        .poll(async () => (c = ((await w.evaluate(() => window.switchboard.sessions.cards())) as Card[]).find((x) => x.title === title))?.liveId, { timeout: 25_000 })
        .toBeTruthy();
      return { cardId: c!.cardId, liveId: c!.liveId! };
    };
    const still = async (): Promise<void> => {
      await w.mouse.move(2, 2);
      await w.waitForTimeout(500);
      await tidy(w, parent, { ' 0.0.0': '', '=0.0.0': '' });
    };
    const pm = await projectPm(a, w, shop, 'Fix the three bugs from the support inbox', async () => {
      await still();
      await shot(w, 'pm-not-started', [], await around(w, [w.getByTestId('view-tabs'), w.locator('[data-pm-first]')], 12));
    });
    const call = async (name: string, args: Record<string, unknown>, caller = pm.liveId): Promise<Record<string, unknown>> => {
      const r = await a.app.evaluate(
        (_e, [t, from, input]) => {
          const g = globalThis as unknown as Record<string, unknown>;
          type Fn = (c: string, i: unknown, s?: unknown) => Promise<{ ok: boolean; reason?: string; value?: Record<string, unknown> }>;
          if (t === 'start') return (g.__switchboardStartSession as Fn)(from, input);
          if (t === 'report') return (g.__switchboardWorkerReport as Fn)(from, input.outcome, input.summary);
          return (g.__switchboardPm as Record<string, Fn>)[t](from, input);
        },
        [name, caller, args] as const
      );
      expect(r.ok, r.reason).toBe(true);
      return r.value ?? {};
    };
    const dirs = new Map<string, string>();
    const work = async (items: Array<[string, string, string]>): Promise<void> => {
      await call('addItems', { items: items.map(([id, title]) => ({ id, title })) });
      for (const [id, , name] of items) {
        // built by Switchboard: only such a worktree is removed when its item ends
        const begun = await call('start', { branch: `feature/${name}`, prompt: `Ticket ${id}`, name, item: id });
        dirs.set(name, String(begun.folder));
        const { cardId } = await live(name);
        // `start` does not wait for a worktree that is built first
        await expect
          .poll(async () => (await w.evaluate(() => window.switchboard.sessions.startedAll())).map((x) => x.cardId), { timeout: 25_000 })
          .toContain(cardId);
      }
    };
    const board = w.locator('[data-pm-board]');
    const others = process.env.SWITCHBOARD_MANUAL_SHOTS_DIR;
    const take = async (name: string, manual = false): Promise<void> => {
      if (!manual && !others) return;
      await still();
      await shot(w, name, [], await boardClip(w, board));
    };

    // the settings every job follows
    const settings = await openSettingsTab(w, 'pm');
    await expect(settings.locator('[data-pm-settings="ready"]')).toBeVisible();
    const finishing = settings.getByRole('group', { name: 'Checking and finishing an item' });
    await finishing.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await still();
    // down to the third question: the group is taller than the window
    const top = await around(w, [finishing], 0);
    const third = await around(w, [finishing.locator('[data-pm-choice]').nth(2)], 16);
    await shot(w, 'pm-settings', [], { ...top, height: third.y + third.height - top.y });
    await closeSettings(w);

    await startJob(a, pm, { words: 'Fix the three bugs from the support inbox', templateId: 'code' });
    await work([
      ['#171', 'Prices round the wrong way', 'price-rounding'],
      ['#174', 'The cart forgets the size', 'cart-size'],
      ['#176', 'Search finds sold-out shoes', 'sold-out'],
    ]);
    for (const n of ['price-rounding', 'cart-size', 'sold-out']) await call('report', { outcome: 'done', summary: 'Fixed.' }, (await live(n)).liveId);
    fs.writeFileSync(path.join(dirs.get('cart-size')!, 'notes.txt'), 'to do\n');
    await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, 'Which test covers this?'), (await live('sold-out')).liveId);
    await openPm(w, path.basename(shop));
    await w.locator('[data-vtab="pm-board"]').click();
    await expect(board).toBeVisible();
    for (const id of ['#171', '#174', '#176']) await call('endItem', { item: id, ending: 'done' });
    await expect(w.locator('[data-pm-left-item="#174"]')).toHaveAttribute('data-why', 'dirty', { timeout: 60_000 });
    await expect(w.locator('[data-pm-left-item="#176"]')).toHaveAttribute('data-why', 'yours', { timeout: 60_000 });
    await take('pm-job-finished');

    await writeReport(a, pm);
    await pmMenu(w, path.basename(shop), 'close');
    await expect(w.locator('[data-close-pm="remove"]')).toBeEnabled();
    await still();
    await shot(w, 'pm-close', [], await around(w, [w.getByTestId('close-pm')], 0));
    await answerClosePm(w, 'cancel');
    await startJob(a, pm, { words: 'Close the autumn tickets', typed: true });
    await work([
      ['#212', 'Gift cards in the cart', 'gift-cards'],
      ['#215', 'Stock on the product page', 'stock'],
    ]);
    await call('addItems', { items: [{ id: '#219', title: 'Faster search box' }] });
    await take('pm-job-running');
    await w.locator('[data-pm-past-job] button').first().click();
    await take('pm-past-jobs', true);
    await w.locator('[data-pm-past-job] button').first().click();
    await w.locator('[data-pm-control="pause"]').click();
    await expect(w.locator('[data-pm-paused="user"]')).toBeVisible();
    await take('pm-job-paused', true);
    await w.locator('[data-pm-control="stop"]').click();
    await expect(w.locator('[data-pm-paused="stop"]')).toBeVisible();
    await take('pm-job-stopped');
    await w.locator('[data-pm-control="resume"]').click();
    await expect(w.locator('[data-pm-paused]')).toHaveCount(0);
    await w.evaluate(
      (id) => window.switchboard.sessions.submitPrompt(id, '!rate-limit allowed_warning 200000 seven_day 0.93', undefined, true),
      pm.liveId
    );
    await expect(w.locator('[data-pm-paused="week"]')).toBeVisible({ timeout: 15_000 });
    await take('pm-job-paused-week');
    await w.locator('[data-pm-control="resume"]').click();
    await expect(w.locator('[data-pm-paused]')).toHaveCount(0);

    await pmMenu(w, path.basename(shop), 'close');
    await answerClosePm(w, 'keep');
    await expect(board).toHaveCount(0);
    await pmMenu(w, path.basename(shop), 'board');
    await expect(board.locator('[data-pm-away="not-running"]')).toBeVisible({ timeout: 15_000 });
    await take('pm-board-not-running', true);
  });

  // One session in each state that wants telling apart, on its tab, its row in
  // the list and its box on the strip, in a dark and a light theme (issue 1351).
  // `e2e/waiting-states.spec.ts` is what asserts these; this only draws them.
  test('the waiting states', async () => {
    test.setTimeout(300_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const names = ['mobile-app', 'billing-api', 'search-service', 'docs-site', 'ci-pipelines'];
    const [calm, approval, question, waiting, working] = names;
    const dirs = Object.fromEntries(names.map((n) => [n, plainProject(parent, n, `# ${n}\n`)]));
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(readmeScript(dirs[approval])), 'utf8');
    a = await launchApp({
      seedFolder: dirs[calm],
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile },
    });
    const w = a.window;
    const row = (name: string): Locator => w.locator('nav .rail-row').filter({ hasText: name }).first();
    const tab = (name: string): Locator => w.locator('.dv-tabs-container .dv-tab').filter({ hasText: name });
    await expect(row(calm)).toBeVisible({ timeout: 25_000 });
    await setTheme(w, 'nordic');
    for (const name of names.slice(1)) {
      await a.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, dirs[name]);
      await w.getByRole('button', { name: '+ session' }).click();
      await expect(row(name)).toBeVisible({ timeout: 25_000 });
    }
    const prompt = streamPrompter(a);
    await prompt(approval, PROMPT_BUILD);
    await prompt(question, PROMPT_SEARCH);
    await prompt(waiting, PROMPT_LAUNCH);
    await prompt(working, PROMPT_INDEX);
    for (const [name, state] of [
      [approval, 'approval'],
      [question, 'question'],
      [waiting, 'waiting'],
    ]) {
      await expect(row(name)).toHaveAttribute('data-wait-state', state, { timeout: 30_000 });
    }
    await expect(row(working)).toHaveAttribute('data-session-status', 'working', { timeout: 30_000 });

    for (const theme of ['nordic', 'daylight']) {
      await setTheme(w, theme);
      await w.mouse.move(2, 2);
      await w.waitForTimeout(500);
      await tidy(w, parent);
      // the list, down to the last of the five rows
      const list = (await w.locator('nav').first().boundingBox())!;
      const last = (await row(working).boundingBox())!;
      await shot(w, `waiting-states-list-${theme}`, [], {
        x: list.x,
        y: list.y,
        width: list.width,
        height: last.y + last.height + 16 - list.y,
      });
      // the five tabs, wherever the grid put them
      await shot(w, `waiting-states-tabs-${theme}`, [], await around(w, names.map(tab), 7));
    }

    await setTheme(w, 'nordic');
    await w.locator('[data-placement="top"]').click();
    const strip = w.getByTestId('sessions-strip');
    await expect(strip).toBeVisible({ timeout: 10_000 });
    for (const theme of ['nordic', 'daylight']) {
      await setTheme(w, theme);
      await w.mouse.move(2, 2);
      await w.waitForTimeout(500);
      await tidy(w, parent);
      await shot(w, `waiting-states-strip-${theme}`, [], (await strip.boundingBox())!);
    }
  });

  // The Review map (page 29): a change across a few folders, in a light theme.
  test('the Review map', async () => {
    test.setTimeout(180_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    git(shop, ['checkout', '-q', '-f', 'main']);
    const write = (rel: string, lines: string[]): void => {
      fs.mkdirSync(path.dirname(path.join(shop, rel)), { recursive: true });
      fs.writeFileSync(path.join(shop, rel), `${lines.join('\n')}\n`, 'utf8');
    };
    const fn = (name: string, body: string): string => `export function ${name}(): number {\n  return ${body};\n}`;
    // each file as it was committed, and as the session left it
    const files: Array<[string, string[] | null, string[]]> = [
      ['CHANGELOG.md', ['# Changes'], ['# Changes', '', '- Gift cards can pay for part of an order.']],
      ['docs/checkout.md', ['# Checkout'], ['# Checkout', '', 'A gift card is used before the bank card.']],
      ['src/cart/totals.ts', [fn('subtotal', '0'), fn('shipping', '5'), fn('oldDiscount', '0')], [fn('subtotal', '0'), fn('shipping', '4'), fn('giftCardShare', '1')]],
      ['src/cart/giftCard.ts', null, [fn('balance', '25'), fn('redeem', '10'), fn('remaining', '15')]],
      ['src/checkout/payment.ts', [fn('amountDue', '1'), fn('charge', '2')], [fn('amountDue', '0'), fn('charge', '2'), fn('splitPayment', '3')]],
      ['src/checkout/receipt.ts', [fn('lines', '1')], [fn('lines', '2'), fn('giftCardLine', '1')]],
      ['tests/giftCard.test.ts', null, ["describe('gift cards', () => {", "  it('pays part of an order', () => {});", '});']],
    ];
    for (const [rel, before] of files) if (before) write(rel, before);
    git(shop, ['add', '.']);
    git(shop, ['commit', '-q', '-m', 'Cart and checkout']);
    for (const [rel, , after] of files) write(rel, after);

    a = await launchApp({ seedFolder: shop });
    const w = a.window;
    await placeWindow(a, onTestDisplay(a, { x: 20, y: 20, width: 1540, height: 960 }));
    await setTheme(w, 'daylight');
    const mapTab = w.locator('[data-testid="view-tabs"] [data-vtab="review-map"]').first();
    await expect(mapTab).not.toHaveAttribute('aria-disabled', 'true', { timeout: 25_000 });
    await mapTab.click();
    await expect(w.locator('[data-testid="rmap-box"][data-node="change"]')).toBeVisible({ timeout: 20_000 });
    await w.mouse.move(2, 2);
    await w.waitForTimeout(500);
    await tidy(w, parent);
    // not `around`: it stops at `WINDOW`, and this window is wider. The height
    // ends under the last box, not at the bottom of the empty pane.
    const map = (await w.locator('.rmap').boundingBox())!;
    const bottom = await w.locator('[data-testid="rmap-box"]').evaluateAll((all) => Math.max(...all.map((e) => e.getBoundingClientRect().bottom)));
    await shot(w, 'review-map', [], { ...map, height: Math.min(map.height, bottom + 16 - map.y) });
  });

  test('the AI colours', async () => {
    test.setTimeout(180_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const folder = (name: string): string => {
      const dir = path.join(parent, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`, 'utf8');
      return dir;
    };
    const sessions = [
      { title: 'storefront-web', ai: 'claude-code' },
      { title: 'payments-api', ai: 'codex' },
      { title: 'mobile-app', ai: 'gemini' },
    ];
    a = await launchApp({
      seedFolder: folder(sessions[0].title),
      env: { SWITCHBOARD_FAKE_PROVIDER: 'ai-colours' },
    });
    const w = await staged(a, sessions[0].title);
    const setDefault = (id: string): Promise<{ ok: boolean }> =>
      w.evaluate(
        (pid) =>
          (
            window as unknown as {
              switchboard: { ais: { setDefault: (id: string) => Promise<{ ok: boolean }> } };
            }
          ).switchboard.ais.setDefault(pid),
        id
      );
    for (const s of sessions.slice(1)) {
      expect((await setDefault(s.ai)).ok).toBe(true);
      const dir = folder(s.title);
      await a.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, dir);
      await w.getByRole('button', { name: '+ session' }).click();
      // its badge, not only its tab: the default must not move on until the
      // session has been started on this AI
      await expect(w.locator('.dv-tab', { hasText: s.title }).first().locator('.ai-badge')).toHaveAttribute('data-ai-badge', s.ai, { timeout: 25_000 });
    }
    expect((await setDefault('claude-code')).ok).toBe(true);
    const tabBadge = (title: string): Locator =>
      w.locator('.dv-tab', { hasText: title }).first().locator('.ai-badge');
    for (const s of sessions) {
      await expect(tabBadge(s.title)).toHaveAttribute('data-ai-badge', s.ai, { timeout: 25_000 });
      await expect(tabBadge(s.title).locator('[data-ai-icon="mask"]')).toBeVisible();
    }
    // The two places an AI's colour sits next to a ring of nearly its own hue,
    // so the picture shows the gap doing its job: Claude's coral inside the
    // "needs you" orange, and Gemini's blue inside the working blue. Codex idles.
    const send = async (title: string, text: string): Promise<void> => {
      await w.locator('.dv-tab', { hasText: title }).first().click();
      const box = w.getByPlaceholder(/^Message .+…$/).first();
      await box.click();
      await box.fill(text);
      await box.press('Enter');
    };
    await send(sessions[0].title, '!perm release.sh');
    await expect(tabBadge(sessions[0].title)).toHaveAttribute('data-ring', 'needs-permission', { timeout: 30_000 });
    // a turn that ticks for a minute: long enough for both pictures
    await send(sessions[2].title, '!cancel-slow');
    await expect(tabBadge(sessions[2].title)).toHaveAttribute('data-ring', 'working', { timeout: 30_000 });
    // The tab strip alone, at 150% so a 10px icon can be made out in a page.
    // (Not the card header under it: it says the fake's command word.)
    // wide enough that three tabs still fit in one strip at that zoom
    await placeWindow(a, onTestDisplay(a, { x: 20, y: 20, width: 2100, height: WINDOW.height }));
    const dpr = await w.evaluate(() => window.devicePixelRatio);
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1.5));
    // the zoom lands a frame or two later; measuring before it would clip the old layout
    await expect.poll(() => w.evaluate(() => window.devicePixelRatio)).toBeCloseTo(dpr * 1.5, 2);
    await w.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const strip = w
      .locator('.dv-tabs-and-actions-container', { has: w.locator('.dv-tab', { hasText: sessions[0].title }) })
      .first();
    const clipOf = async (): Promise<Clip> => {
      await expect.poll(async () => (await strip.boundingBox())?.height ?? 0).toBeGreaterThan(30);
      const tabs = await Promise.all(
        sessions.map(async (s) => (await w.locator('.dv-tab', { hasText: s.title }).first().boundingBox())!)
      );
      const row = (await strip.boundingBox())!;
      const right = Math.max(...tabs.map((t) => t.x + t.width));
      // the boxes are in the zoomed page's CSS pixels; the clip is not zoomed
      const z = 1.5;
      return {
        x: row.x * z,
        y: row.y * z,
        width: Math.min(row.width, right - row.x + 16) * z,
        height: row.height * z,
      };
    };
    await tidy(w, parent);
    await shot(w, 'ai-colours-dark', [], await clipOf());
    await setTheme(w, 'daylight');
    await tidy(w, parent);
    await shot(w, 'ai-colours-light', [], await clipOf());
  });
});

// ── the README's pictures ────────────────────────────────────────────────────
//
// The repository's front page, not the manual: one launch, twelve sessions
// in five groups and every state at once — the app doing what it is for.
// Written to `docs/img/readme/`, with NO arrows (a front page shows the app,
// not a lesson). Same skip as above, so `npm run e2e` and CI never run it.
//
//   npm run manual:shots -- -g README

const README_OUT =
  process.env.SWITCHBOARD_README_SHOTS_DIR ?? path.join(__dirname, '..', 'docs', 'img', 'readme');

/** The README's window: wide enough for three cards side by side to stay legible. */
const README_WINDOW = { width: 1880, height: 1040 };

/** A made-up path as the feed prints it — never the temp folder the run used. */
const shown = (...parts: string[]): string => ['C:', 'Projects', ...parts].join(path.win32.sep);

const PROMPT_SEARCH = 'Add full-text search to the product catalogue';
const PROMPT_CHECKOUT = 'Move checkout to one page, with the address and payment side by side';
const PROMPT_FRAUD = 'Hold orders over $2,000 from brand-new accounts for a manual review';
const PROMPT_INDEX = 'Reindex the catalogue nightly instead of on every save';
const PROMPT_TERRAFORM = 'Add a staging database with nightly backups';
const PROMPT_LAUNCH = 'Write the launch post for the new pricing page';
const PROMPT_IOS = 'Fix the crash when someone opens an empty cart';

/** A turn that is still running: its last call has no result yet. */
function working(say: string, calls: Array<[string, Record<string, unknown>, string?]>): Record<string, unknown> {
  return {
    say,
    open: true,
    tools: calls.map(([name, input, result], i) => ({ id: `toolu_readme_${name}_${i}`, name, input, result })),
  };
}

/** What the thirteen sessions say. The storefront and billing turns are the manual's. */
function readmeScript(billing: string): Record<string, unknown> {
  return {
    ...script(billing),
    [PROMPT_SEARCH]: {
      say: 'There are two sensible ways to do this, and they differ in what you would have to run.',
      permission: {
        tool: 'AskUserQuestion',
        input: {
          questions: [
            {
              question: 'Which search engine should the catalogue use?',
              header: 'Search',
              options: [
                { label: 'Postgres full-text', description: 'Nothing new to run; fine for a few hundred thousand products' },
                { label: 'Meilisearch', description: 'Typo-tolerant and very fast, but one more service to deploy' },
                { label: 'SQLite FTS5', description: 'Only for the local demo build' },
              ],
              multiSelect: false,
            },
          ],
        },
      },
    },
    [PROMPT_CHECKOUT]: working(
      'I will read the current three-step checkout first, so nothing it validates gets lost in the move.',
      [
        ['Read', { file_path: shown('checkout-redesign', 'src', 'pages', 'CheckoutPage.tsx') }, '182 lines'],
        [
          'Grep',
          { pattern: 'validateAddress', path: shown('checkout-redesign', 'src') },
          'src/pages/CheckoutPage.tsx\nsrc/forms/AddressForm.tsx\nsrc/forms/validate.ts',
        ],
        [
          'TodoWrite',
          {
            todos: [
              { content: 'Put the address and payment forms in one two-column page', status: 'completed' },
              { content: 'Keep the address checks from the old step two', status: 'in_progress' },
              { content: 'Update the checkout tests', status: 'pending' },
            ],
          },
          'Todos have been modified successfully.',
        ],
        [
          'Edit',
          {
            file_path: shown('checkout-redesign', 'src', 'pages', 'CheckoutPage.tsx'),
            old_string: '<AddressStep onNext={next} />',
            new_string: '<div className="checkout-columns">\n  <AddressForm />\n  <PaymentForm />\n</div>',
          },
          'The file has been updated.',
        ],
        ['Bash', { command: 'npm test -- checkout', description: 'Run the checkout tests' }],
      ]
    ),
    [PROMPT_FRAUD]: working('The rules live in one file, so this is a new rule plus a test for it.', [
      ['Read', { file_path: shown('fraud-rules', 'rules', 'orders.yaml') }, '64 lines'],
      [
        'Edit',
        {
          file_path: shown('fraud-rules', 'rules', 'orders.yaml'),
          old_string: 'rules:',
          new_string: 'rules:\n  - name: big-first-order\n    when: order.total > 2000 and account.age_days < 7\n    then: hold_for_review',
        },
        'The file has been updated.',
      ],
      ['Bash', { command: 'npm run test:rules', description: 'Run the rule tests' }],
    ]),
    [PROMPT_INDEX]: working('Indexing runs in the save handler today. I will move it to a nightly job.', [
      ['Read', { file_path: shown('catalog-indexer', 'src', 'onSave.ts') }, '41 lines'],
      ['Write', { file_path: shown('catalog-indexer', 'jobs', 'nightly-reindex.ts'), content: '// nightly' }, 'File created.'],
      ['Bash', { command: 'npm run reindex -- --dry-run', description: 'Try the nightly job once' }],
    ]),
    [PROMPT_TERRAFORM]: working('Staging has no database yet; I will add one with a seven-day backup window.', [
      ['Read', { file_path: shown('terraform-infra', 'staging', 'main.tf') }, '118 lines'],
      ['Bash', { command: 'terraform plan -out staging.plan', description: 'Plan the staging change' }],
    ]),
    [PROMPT_LAUNCH]: {
      say: 'I will base the post on the pricing page itself so the numbers match.',
      tools: [
        { id: 'toolu_readme_launch_read', name: 'Read', input: { file_path: shown('marketing-site', 'pages', 'pricing.md') }, result: '96 lines' },
        {
          id: 'toolu_readme_launch_write',
          name: 'Write',
          input: { file_path: shown('marketing-site', 'blog', 'new-pricing.md'), content: '# New pricing, explained' },
          result: 'File created.',
        },
      ],
      then:
        'The post is in `blog/new-pricing.md`: what changed, who it helps, and a table of the three plans.\n\n' +
        'I kept it under 600 words. Want a shorter version for the newsletter?',
    },
    [PROMPT_IOS]: {
      say: 'The cart view force-unwraps its first item. That is the crash.',
      tools: [
        { id: 'toolu_readme_ios_read', name: 'Read', input: { file_path: shown('ios-app', 'Cart', 'CartView.swift') }, result: '77 lines' },
        {
          id: 'toolu_readme_ios_edit',
          name: 'Edit',
          input: {
            file_path: shown('ios-app', 'Cart', 'CartView.swift'),
            old_string: 'let first = items.first!',
            new_string: 'guard let first = items.first else { return EmptyCartView() }',
          },
          result: 'The file has been updated.',
        },
      ],
      then: 'Fixed: an empty cart now shows the "Your cart is empty" screen instead of crashing.',
    },
  };
}

/** The made-up workspace: twelve sessions, in the order they are started in. */
const README_SESSIONS = [
  'acme-storefront',
  'checkout-redesign',
  'billing-api',
  'fraud-rules',
  'invoice-worker',
  'search-service',
  'catalog-indexer',
  'ios-app',
  'android-app',
  'terraform-infra',
  'ci-pipelines',
  'marketing-site',
];

test.describe('README screenshots', () => {
  test.skip(!process.env.SWITCHBOARD_MANUAL_SHOTS, 'set SWITCHBOARD_MANUAL_SHOTS=1 — npm run manual:shots');
  let a: LaunchedApp;
  test.afterEach(async () => a?.cleanup());

  test('a busy workspace', async () => {
    test.setTimeout(600_000);
    const parent = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-shots-')));
    const shop = storefront(parent);
    const others = README_SESSIONS.filter((n) => n !== 'acme-storefront');
    const dirs: Record<string, string> = {};
    for (const name of others) dirs[name] = plainProject(parent, name, `# ${name}\n`);
    const scriptFile = path.join(parent, 'script.json');
    fs.writeFileSync(scriptFile, JSON.stringify(readmeScript(dirs['billing-api'])), 'utf8');

    a = await launchApp({
      seedFolder: shop,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_SCRIPT: scriptFile },
    });
    const w = a.window;
    await placeWindow(a, onTestDisplay(a, { x: 0, y: 0, ...README_WINDOW }));
    await expect(w.getByText('acme-storefront').first()).toBeVisible({ timeout: 25_000 });
    await setTheme(w, 'nordic');

    const snap = async (name: string, clip?: Clip): Promise<void> => {
      await w.mouse.move(2, 2);
      await w.waitForTimeout(600);
      // the stand-in's version beside "Claude Code" in the status bar means nothing
      await tidy(w, parent, { ' 0.0.0': '', '=0.0.0': '' });
      // the list scrolls to the row last clicked; a picture shows it from the top
      await w.evaluate(() => {
        for (const el of document.querySelectorAll<HTMLElement>('nav, nav *')) if (el.scrollTop > 0) el.scrollTop = 0;
      });
      fs.mkdirSync(README_OUT, { recursive: true });
      await w.screenshot({ path: path.join(README_OUT, `${name}.png`), clip, animations: 'disabled' });
    };
    const row = (name: string) => w.locator('nav .rail-row').filter({ hasText: name }).first();
    const tab = (name: string) => w.locator('.dv-tab', { hasText: name }).first();
    const card = (title: string) =>
      w.locator('.dv-groupview', { has: w.locator('.dv-tab', { hasText: title }) }).first();
    /** a card without its row of tabs, which in the last place holds every other session */
    const cardBody = async (title: string): Promise<Clip> => {
      const c = (await card(title).boundingBox())!;
      const t = (await card(title).locator('.dv-tabs-and-actions-container').boundingBox())!;
      const top = t.y + t.height;
      return { x: c.x, y: top, width: c.width, height: c.y + c.height - top };
    };

    // ── eleven more sessions ─────────────────────────────────────────────────
    for (const name of others) {
      await a.app.evaluate(({ dialog }, d) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
      }, dirs[name]);
      await w.getByRole('button', { name: '+ session' }).click();
      await expect(row(name)).toBeVisible({ timeout: 25_000 });
    }

    // ── every state at once ──────────────────────────────────────────────────
    const prompt = streamPrompter(a);
    const status = async (name: string, token: string): Promise<void> => {
      await expect(row(name)).toHaveAttribute('data-session-status', token, { timeout: 30_000 });
    };
    await prompt('acme-storefront', PROMPT_FEATURE);
    await prompt('marketing-site', PROMPT_LAUNCH);
    await prompt('ios-app', PROMPT_IOS);
    await prompt('checkout-redesign', PROMPT_CHECKOUT);
    await prompt('fraud-rules', PROMPT_FRAUD);
    await prompt('catalog-indexer', PROMPT_INDEX);
    await prompt('terraform-infra', PROMPT_TERRAFORM);
    await prompt('search-service', PROMPT_SEARCH);
    await prompt('billing-api', PROMPT_BUILD);
    await status('billing-api', 'needs-permission');
    await status('search-service', 'needs-input');
    for (const s of ['checkout-redesign', 'fraud-rules', 'catalog-indexer', 'terraform-infra']) await status(s, 'working');

    // ── three side by side, the list on the left ─────────────────────────────
    await w.locator('[data-layout-preset="columns3"]').click();
    await expect(w.locator('.dv-groupview')).toHaveCount(3, { timeout: 10_000 });
    await tab('billing-api').click();
    await expect(w.getByRole('button', { name: 'Allow', exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await snap('three-side-by-side');

    // the list on its own, top to bottom
    const nav = (await w.locator('nav').first().boundingBox())!;
    await snap('sessions-list', { x: nav.x, y: nav.y, width: nav.width, height: nav.height });

    // ── two by two ───────────────────────────────────────────────────────────
    await w.locator('[data-layout-preset="grid"]').click();
    await expect(w.locator('.dv-groupview')).toHaveCount(4, { timeout: 10_000 });
    await tab('search-service').click();
    await expect(w.getByText('Which search engine should the catalogue use?').first()).toBeVisible({ timeout: 15_000 });
    await snap('two-by-two');
    await snap('approval', (await card('billing-api').boundingBox())!);
    await snap('question', await cardBody('search-service'));

    // ── the composer's chips: AI, model, mode, effort, context ───────────────
    const storeCard = card('acme-storefront');
    const options = storeCard.locator('[data-testid="composer-options"]');
    await expect(options).toBeVisible();
    await snap('composer', await around(w, [options, storeCard.getByPlaceholder(/^Message .+…$/)], 10));

    // ── the list across the top instead ──────────────────────────────────────
    await w.locator('[data-placement="top"]').click();
    await expect(w.locator('[data-strip-pill-title]').first()).toBeVisible({ timeout: 10_000 });
    await w.locator('[data-layout-preset="columns3"]').click();
    await expect(w.locator('.dv-groupview')).toHaveCount(3, { timeout: 10_000 });
    await snap('sessions-top');
    await w.locator('[data-placement="left"]').click();
    await expect(row('acme-storefront')).toBeVisible();

    // ── the same window in a light theme ─────────────────────────────────────
    await w.locator('[data-layout-preset="grid"]').click();
    await setTheme(w, 'daylight');
    await snap('daylight');
    await setTheme(w, 'nordic');

    // ── one session's changes, with the diff open ────────────────────────────
    await w.locator('[data-layout-preset="columns2"]').click();
    await tab('acme-storefront').click();
    const tabs = storeCard.locator('[data-testid="view-tabs"]');
    await tabs.getByText(/^Changes/).click();
    await expect(storeCard.getByText('SettingsPage.tsx').first()).toBeVisible({ timeout: 15_000 });
    await storeCard.getByText('SettingsPage.tsx').first().click();
    await expect(w.locator('.monaco-diff-editor').first()).toBeVisible({ timeout: 20_000 });
    // one column, so whole lines fit in a card half the window wide
    await storeCard.getByRole('button', { name: 'Inline', exact: true }).click();
    await w.waitForTimeout(1200);
    await snap('changes', (await storeCard.boundingBox())!);
  });
});
