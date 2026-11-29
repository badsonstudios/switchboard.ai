// The MCP servers dialog on a small screen, and resizing it (#1630).
//
// THE COMPLAINT: "On smaller screens, the text gets really bunched up and cut
// off." The dialog was a fixed 560px box whose rows were one unwrapping line: a
// status word and up to five buttons beside the name, so the name shrank to a
// sliver and the last buttons ran out of the row.
//
// WHAT THIS PROVES, against the real app with the fake AI:
//   1. At the usual size, in a ~1024-wide window, nothing in any row overflows.
//   2. The same at 150% zoom: a 1024-wide screen at 150% scaling is what the
//      issue named, and it leaves the page about 680 CSS pixels wide.
//   3. Dragging the corner grows the dialog; the size survives a close and
//      reopen and is in the ui state; double-clicking the corner resets it.
//
// HOW "NOTHING OVERFLOWS" IS MEASURED: per row, the children on each flex LINE
// are SUMMED (widths plus the gaps) and compared to the row's content width,
// and every child and every button must sit inside it. A flex row's own
// `scrollWidth` would not do: it hides how close the row is to the edge, and
// Linux CI fonts run about 5% wider than Windows, so a row with 19px of slack
// here is a row that overflows there.
//
// THE WINDOW: Windows CI's screen is about 1024 wide and its window opens at
// about 1008, and it cannot be resized to a chosen width. So the window is
// ASKED for 1024x768 and the spec reads the size it actually got; every
// expectation below is computed from that.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { launchApp, LaunchedApp, tempProjectFolder } from './fixtures/app';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

// Long enough to need clipping on every runner's fonts; unbroken, so it cannot wrap.
const LONG_NAME = 'plugin:atlassian:atlassian-workspace-connector-for-the-very-long-namespaced-server';
const PROJECT_NAME = 'project-shared-server-with-a-name-long-enough-to-squeeze-the-buttons';
const LONG_COMMAND =
  'C:/Users/someone/AppData/Local/Programs/a-very-deeply-nested/tooling/folder/bin/mcp-server-launcher.exe';

function mcpScript(): Record<string, unknown> {
  return {
    status: [
      // remote, waiting for sign-in: Sign in + Reconnect + the read-only word
      {
        name: LONG_NAME,
        status: 'needs-auth',
        scope: 'dynamic',
        config: { type: 'http', url: 'https://mcp.example.test/v1/mcp' },
      },
      // remote and connected, with tools: Sign out + Turn off + Reconnect + read-only
      {
        name: 'Linear',
        status: 'connected',
        scope: 'dynamic',
        config: { type: 'http', url: 'https://mcp.linear.example.test/sse' },
        serverInfo: { name: 'linear', version: '1.4.2' },
        tools: Array.from({ length: 24 }, (_, i) => ({ name: `linear_tool_number_${i}` })),
      },
      // a long local command
      {
        name: 'files',
        status: 'connected',
        scope: 'local',
        config: { command: LONG_COMMAND, args: [] },
        serverInfo: { name: 'files', version: '0.9.0' },
        tools: [{ name: 'read_file' }, { name: 'write_file' }],
      },
      // in .mcp.json, so this one is removable: Remove joins its buttons
      {
        name: PROJECT_NAME,
        status: 'connected',
        scope: 'project',
        config: { type: 'http', url: 'https://mcp.project.example.test/mcp' },
      },
    ],
  };
}

/** The narrowest a row's name may be squeezed before its buttons should have
 *  wrapped below it. The row gives the name `11em` (about 176px at the inherited
 *  16px font) before it wraps, so this leaves room for a smaller font. */
const MIN_NAME_PX = 120;

/** Everything in the dialog that could be cut off, as a list of complaints. */
async function overflowProblems(dialog: Locator): Promise<string[]> {
  return dialog.evaluate((d, MIN_NAME_PX) => {
    const problems: string[] = [];
    const SLACK = 0.5; // sub-pixel rounding, never a real overflow
    const rect = (el: Element): DOMRect => el.getBoundingClientRect();
    const view = d.ownerDocument.defaultView!;
    const box = rect(d);
    if (box.left < -SLACK || box.right > view.innerWidth + SLACK) {
      problems.push(`dialog ${box.width}px is wider than the ${view.innerWidth}px window`);
    }
    const body = d.querySelector<HTMLElement>('[data-mcp-body]')!;
    if (body.scrollWidth > body.clientWidth + 1) {
      problems.push(`body scrolls sideways: ${body.scrollWidth} > ${body.clientWidth}`);
    }

    /** The children of a flex container, split into its lines, each line summed. */
    const checkLines = (container: HTMLElement, label: string): void => {
      const cs = getComputedStyle(container);
      const r = rect(container);
      const left = r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
      const right = r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
      const gap = parseFloat(cs.columnGap) || 0;
      const kids = Array.from(container.children).filter((k) => rect(k).width > 0);
      const lines: Element[][] = [];
      let prevRight = -Infinity;
      for (const k of kids) {
        const kr = rect(k);
        // a flex line (left-to-right) restarts when an item lands left of the one before
        if (lines.length === 0 || kr.left < prevRight - SLACK) lines.push([]);
        lines[lines.length - 1].push(k);
        prevRight = kr.right;
        if (kr.left < left - SLACK || kr.right > right + SLACK) {
          problems.push(`${label}: a child runs outside the row (${kr.left}..${kr.right} vs ${left}..${right})`);
        }
      }
      for (const line of lines) {
        const sum = line.reduce((n, k) => n + rect(k).width, 0) + gap * (line.length - 1);
        if (sum > right - left + SLACK) {
          problems.push(`${label}: a line's children sum to ${sum}px in ${right - left}px`);
        }
      }
    };

    for (const row of Array.from(d.querySelectorAll<HTMLElement>('[data-mcp-server]'))) {
      const label = `row ${row.dataset.mcpServer}`;
      checkLines(row, label);
      const actions = row.querySelector<HTMLElement>('[data-mcp-actions]');
      if (actions) checkLines(actions, `${label} buttons`);
      const rr = rect(row);
      // NOT BUNCHED: the buttons wrap to their own line before they squeeze the
      // name below a readable width (the row's text block, the name's parent)
      const text = row.querySelector('[data-mcp-name]')!.parentElement!;
      const readable = Math.min(MIN_NAME_PX, rr.width - 28);
      if (rect(text).width < readable) {
        problems.push(`${label}: the name is squeezed to ${rect(text).width}px`);
      }
      for (const b of Array.from(row.querySelectorAll('button'))) {
        const br = rect(b);
        if (br.right > rr.right + SLACK || br.left < rr.left - SLACK) {
          problems.push(`${label}: button "${b.textContent}" is outside the row`);
        }
        if (b.scrollWidth > b.clientWidth + 1) {
          problems.push(`${label}: button "${b.textContent}" has its text cut off`);
        }
      }
      // every clipped line carries its full text in a tooltip
      for (const el of Array.from(row.querySelectorAll<HTMLElement>('*'))) {
        if (el.children.length > 0 && !el.hasAttribute('data-mcp-name')) continue;
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis') {
          if (!el.title) problems.push(`${label}: "${el.textContent}" is clipped with no tooltip`);
        }
      }
    }
    // the header and the action bar
    for (const b of Array.from(d.querySelectorAll('button'))) {
      const br = rect(b);
      if (br.width === 0) continue;
      if (br.right > box.right + SLACK || br.left < box.left - SLACK) {
        problems.push(`button "${b.textContent}" is outside the dialog`);
      }
    }
    return problems;
  }, MIN_NAME_PX);
}

async function openMcp(w: Page): Promise<Locator> {
  await w.keyboard.press(`${MOD}+Shift+P`);
  await expect(w.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await w.keyboard.type('MCP servers');
  await w.keyboard.press('Enter');
  const mcp = w.locator('[data-testid="mcp-manager"]');
  await expect(mcp).toBeVisible({ timeout: 15_000 });
  for (const name of [LONG_NAME, 'Linear', 'files', PROJECT_NAME]) {
    await expect(mcp.locator(`[data-mcp-server="${name}"]`)).toBeVisible({ timeout: 20_000 });
  }
  return mcp;
}

const sizeOf = async (el: Locator): Promise<{ w: number; h: number }> =>
  el.evaluate((d) => {
    const r = d.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });

const settle = (w: Page): Promise<unknown> =>
  w.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test.describe('MCP servers dialog on a small screen (#1630)', () => {
  let a: LaunchedApp;

  test.afterEach(async () => {
    await a?.close();
  });

  test('nothing is cut off at 1024 wide or at 150%; the corner resizes it, the size sticks, double-click resets', async () => {
    const folder = tempProjectFolder();
    const mcpFile = path.join(folder, 'fake-mcp.json');
    fs.writeFileSync(mcpFile, JSON.stringify(mcpScript()), 'utf8');
    // the project file, so that row is backed by config and offers Remove
    fs.writeFileSync(
      path.join(folder, '.mcp.json'),
      JSON.stringify({ mcpServers: { [PROJECT_NAME]: { type: 'http', url: 'https://mcp.project.example.test/mcp' } } }),
      'utf8'
    );
    a = await launchApp({
      seedFolder: folder,
      env: { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_FAKE_MCP: mcpFile },
    });
    const w = a.window;
    await expect(w.getByPlaceholder(/^Message .+…$/)).toBeVisible({ timeout: 25_000 });

    // ask for 1024x768 and read what we got (Windows CI opens at ~1008 and stays there)
    await a.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.unmaximize();
      win.setContentSize(1024, 768);
    });
    await expect
      .poll(async () => w.evaluate(() => window.innerWidth), { timeout: 10_000 })
      .toBeLessThanOrEqual(1024 + 8);
    await settle(w);
    const got = await w.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(got.w, 'a window about 1024 wide, as the issue asked').toBeGreaterThan(900);

    const mcp = await openMcp(w);
    await settle(w);

    // ── 1. the usual size, ~1024 wide ─────────────────────────────────────────
    const usual = await sizeOf(mcp);
    // border-box, so this is the whole box; 1px for the display's pixel rounding
    expect(Math.abs(usual.w - Math.min(560, got.w * 0.94))).toBeLessThanOrEqual(1);
    expect(await overflowProblems(mcp), `at ${got.w}x${got.h}`).toEqual([]);
    // the long name really is clipped, with the full name to hover
    const nameEl = mcp.locator(`[data-mcp-server="${LONG_NAME}"] [data-mcp-name]`);
    await expect(nameEl).toHaveAttribute('title', LONG_NAME);
    expect(await nameEl.evaluate((n) => n.scrollWidth > n.clientWidth)).toBe(true);
    // the header and the action bar stay put: only the body scrolls
    const body = mcp.locator('[data-mcp-body]');
    expect(await body.evaluate((b) => getComputedStyle(b).overflowY)).toBe('auto');
    await expect(mcp.locator('[data-mcp-footer]').getByRole('button', { name: 'Add server…' })).toBeVisible();

    // ── 2. 150%: a 1024-wide screen at 150% scaling ──────────────────────────
    const dpr = await w.evaluate(() => window.devicePixelRatio);
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5));
    await expect.poll(() => w.evaluate(() => window.devicePixelRatio)).toBeCloseTo(dpr * 1.5, 2);
    await settle(w);
    const zoomed = await w.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(zoomed.w, 'the page is about 680 CSS pixels wide at 150%').toBeLessThan(got.w * 0.7);
    expect(await overflowProblems(mcp), `at 150% (${zoomed.w}x${zoomed.h} CSS px)`).toEqual([]);
    // every row is still reachable, from the keyboard too: with the dialog
    // focused (as it is on open), End scrolls the body to the last row
    const last = mcp.locator(`[data-mcp-server="${PROJECT_NAME}"]`);
    await mcp.focus();
    await w.keyboard.press('End');
    await expect(last.getByRole('button', { name: 'Remove' })).toBeInViewport();
    await expect(mcp).toBeVisible();
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
    await expect.poll(() => w.evaluate(() => window.devicePixelRatio)).toBeCloseTo(dpr, 2);
    await settle(w);

    // ── 3. drag the corner ────────────────────────────────────────────────────
    const before = await sizeOf(mcp);
    const corner = mcp.locator('[data-dialog-resize="corner"]');
    const c = (await corner.boundingBox())!;
    const DX = 60;
    const DY = 40;
    await w.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await w.mouse.down();
    await w.mouse.move(c.x + c.width / 2 + DX, c.y + c.height / 2 + DY, { steps: 6 });
    await w.mouse.up();
    await settle(w);
    const after = await sizeOf(mcp);
    // centred, so the width grows by twice the pointer; both stop at 94vw x 90vh
    const wantW = Math.min(before.w + 2 * DX, Math.floor(got.w * 0.94));
    const wantH = Math.min(before.h + DY, Math.floor(got.h * 0.9));
    expect(after.w, 'the dialog grew wider').toBeGreaterThan(before.w + 10);
    expect(after.h, 'the dialog grew taller').toBeGreaterThan(before.h + 10);
    expect(Math.abs(after.w - wantW)).toBeLessThanOrEqual(2);
    expect(Math.abs(after.h - wantH)).toBeLessThanOrEqual(2);
    // it is still open: the drag ended outside the box and did not count as a click-away
    await expect(mcp).toBeVisible();
    expect(await overflowProblems(mcp), 'after resizing').toEqual([]);

    // ── the size sticks: in the ui state, and across a close and reopen ──────
    const stored = await w.evaluate(async () => {
      const ui = (await (
        window as unknown as { switchboard: { workspace: { getUi: () => Promise<unknown> } } }
      ).switchboard.workspace.getUi()) as { dialogSizes?: Record<string, { w: number; h: number }> };
      return ui?.dialogSizes?.mcp ?? null;
    });
    expect(stored).not.toBeNull();
    expect(Math.abs(stored!.w - after.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(stored!.h - after.h)).toBeLessThanOrEqual(1);
    await mcp.press('Escape');
    await expect(mcp).toBeHidden();
    const again = await openMcp(w);
    await settle(w);
    const reopened = await sizeOf(again);
    expect(Math.abs(reopened.w - after.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(reopened.h - after.h)).toBeLessThanOrEqual(1);

    // ── double-click the corner: back to the usual size, and forgotten ───────
    await again.locator('[data-dialog-resize="corner"]').dblclick();
    await settle(w);
    const reset = await sizeOf(again);
    expect(Math.abs(reset.w - usual.w)).toBeLessThanOrEqual(1);
    const forgotten = await w.evaluate(async () => {
      const ui = (await (
        window as unknown as { switchboard: { workspace: { getUi: () => Promise<unknown> } } }
      ).switchboard.workspace.getUi()) as { dialogSizes?: Record<string, unknown> };
      return ui?.dialogSizes?.mcp ?? null;
    });
    expect(forgotten).toBeNull();
  });
});
