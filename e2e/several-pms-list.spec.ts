// A project with several PMs in the Sessions list (issue 2354), in the real app:
// the project is a heading, each PM has its row with its work under it, and the
// user's own sessions in the project stand after them.
//
// Who stands where, what is counted and what each row says are the units'
// (`list-order-projects`, `SessionsRail.several-pms`, `SessionRow.looks.pieces`,
// `ProjectCard.folded-summary`, `SessionsRail.drop-line`). What only the real app
// can show: where each piece is drawn and what gives way in a narrow list, that
// the tree's line is whole beside a row that runs (issue 2330), that a real drag
// and the keys keep an order over a restart, and that a click on a PM nobody has
// written to starts nothing.
import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  closeSettings,
  expectSaved,
  launchApp,
  type LaunchedApp,
  openSettingsTab,
  readWorkspaceFile,
  streamPrompter,
} from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { BILLING, BRANCHES, LOOSE, OWN, PMS, savedSeveralPms, SEVERAL_ENV, type SeveralPms, SHOP, WORKERS } from './fixtures/several-pms';
import { MOD, pmRow, project, rail } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const LOOKS = ['boxed', 'tree', 'column'] as const;
const BUILDS = [`0 ${PMS.builds}`, '1 Gift cards at the checkout', '1 Show the delivery date', '1 Search finds nothing'];
const RELEASE = [`0 ${PMS.release}`, '1 Publish the release'];
const REST = [`[${BILLING}]`, `0 ${BILLING}`, '--', `0 ${LOOSE}`];

test.describe('several PMs in the Sessions list (issue 2354)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  const launch = async (saved: SeveralPms): Promise<Page> => {
    a = await launchApp({ home: saved.home, env: SEVERAL_ENV });
    await expect(project(a.window, SHOP)).toBeVisible({ timeout: 25_000 });
    return a.window;
  };
  const rowOf = (w: Page, id: string): Locator => rail(w).locator(`.rail-row:has([data-rail-open="${id}"])`);
  const goTo = async (w: Page, id: string): Promise<void> => {
    // on the name: a click on "waiting for you" beside it takes that away, and goes nowhere
    await rail(w).locator(`[data-rail-title="${id}"]`).click();
    await expect(rail(w).locator(`[data-rail-open="${id}"][aria-current="true"]`)).toBeVisible({ timeout: 15_000 });
  };
  const liveOf = async (id: string): Promise<string | undefined> =>
    (await a!.window.evaluate(() => window.switchboard.sessions.cards())).find((c) => c.cardId === id)?.liveId;
  /** the list, top to bottom: `[a project]`, `--` before the plain sessions, and each row with how far in it is */
  const rows = (w: Page): Promise<string[]> =>
    rail(w)
      .locator('[data-project-header], [data-plain-heading], .rail-row')
      .evaluateAll((els) =>
        els
          .filter((e) => (e as HTMLElement).checkVisibility())
          .map((e) =>
            e.hasAttribute('data-plain-heading')
              ? '--'
              : e.hasAttribute('data-project-header')
                ? `[${e.querySelector('[data-project-name]')!.textContent}]`
                : `${e.getAttribute('data-rail-depth') ?? '0'} ${e.querySelector('[data-rail-title]')!.textContent}`
          )
      );
  const choose = async (w: Page, option: 'list-look-option' | 'working-look-choice', value: string): Promise<void> => {
    const dialog = await openSettingsTab(w, 'appearance');
    await dialog.locator(`[data-${option}="${value}"]`).check();
    await closeSettings(w);
  };
  const widen = async (w: Page, to: number): Promise<void> => {
    const nav = (await rail(w).boundingBox())!;
    const handle = (await w.getByTitle('Drag to resize the rail').boundingBox())!;
    const y = handle.y + handle.height / 2;
    await w.mouse.move(handle.x + handle.width / 2, y);
    await w.mouse.down();
    await w.mouse.move(nav.x + to, y, { steps: 6 });
    await w.mouse.up();
    await expect.poll(async () => Math.round((await rail(w).boundingBox())!.width)).toBe(to);
  };
  /** 412 at work, 415 waiting for an approval, and the PM over them at work too */
  const setToWork = async (w: Page, saved: SeveralPms): Promise<void> => {
    const say = streamPrompter(a!);
    for (const [name, words] of [[WORKERS.cards, '!hang'], [WORKERS.date, '!perm x.sh'], [PMS.builds, '!hang']] as const) {
      await goTo(w, saved.id(name));
      await say(name, words);
    }
    await expect(rowOf(w, saved.id(WORKERS.cards))).toHaveAttribute('data-session-status', 'working', { timeout: 20_000 });
    await expect(rowOf(w, saved.id(WORKERS.date))).toHaveAttribute('data-needs-approval', 'true', { timeout: 20_000 });
    // so that none of the rows that are looked at is the open one, or under the pointer
    await goTo(w, saved.id(LOOSE));
    await w.mouse.move(700, 400);
  };

  test('the order, what each row has and where, in the three looks, down to the narrowest list and with wider letters', async () => {
    test.setTimeout(240_000);
    const saved = await savedSeveralPms();
    const w = await launch(saved);
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual([`[${SHOP}]`, ...BUILDS, ...RELEASE, ...OWN.map((o) => `0 ${o}`), ...REST]);
    await setToWork(w, saved);
    await expect(project(w, SHOP).locator('[data-project-summary]')).toHaveText('1 needs you · 1 working', { timeout: 15_000 });

    /** what is wrong with where things are drawn: empty, or a line for each */
    const wrong = (px: number): Promise<string[]> =>
      rail(w).evaluate((list, narrow) => {
        const out: string[] = [];
        const edge = list.getBoundingClientRect();
        const box = (from: Element, sel: string): DOMRect | undefined => from.querySelector(sel)?.getBoundingClientRect();
        for (const el of list.querySelectorAll<HTMLElement>('[data-project-card] *, .rail-row *, [data-plain-heading]')) {
          const r = el.getBoundingClientRect();
          if (r.width <= 1 || !el.checkVisibility()) continue;
          let cut = false;
          for (let p = el.parentElement; p && p !== list; p = p.parentElement) if (getComputedStyle(p).overflowX === 'hidden') cut = true;
          if (cut) continue;
          const card = el.closest('[data-project-card]')?.getBoundingClientRect() ?? edge;
          if (r.right > card.right + 0.5 || r.left < card.left - 0.5) out.push(`${el.tagName}.${el.className} "${(el.textContent ?? '').slice(0, 24)}" sticks out`);
        }
        for (const row of list.querySelectorAll<HTMLElement>('.rail-row[data-pm]')) {
          const title = row.querySelector<HTMLElement>('[data-rail-title]')!;
          const says = (what: string): number => out.push(`the PM "${title.textContent}": ${what}`);
          const word = box(row, ':is([data-pm-words], [data-rail-state])')!;
          const icon = box(row, '.ai-badge')!;
          const parts = [box(row, '[data-pm-tag]')!, title.getBoundingClientRect(), ...(narrow ? [] : [word]), icon];
          // in the narrowest lists it stands under the name, and beside nothing
          if (narrow && (word.width < 4 || word.top < parts[1].bottom - 2 || word.left < parts[1].left - 0.5 || word.right > icon.left + 0.5))
            says(`its state is not under its name: ${JSON.stringify([word, parts[1], icon])}`);
          for (const [i, r] of parts.entries()) {
            if (r.width < 4) says(`piece ${i} is not drawn`);
            if (i > 0 && r.left < parts[i - 1].right + 4) says(`piece ${i} is ${Math.floor(r.left - parts[i - 1].right)} px from the one before it`);
            // all of it in the one line
            const mid = (parts[0].top + parts[0].bottom) / 2;
            if (r.top > mid || r.bottom < mid) says(`piece ${i} is not on its line`);
          }
          // the branch goes before any of the name does
          const branch = row.querySelector<HTMLElement>('[data-pm-branch]')!.getBoundingClientRect();
          const drawn = branch.top < parts[1].bottom - 2 && branch.width > 1;
          if (drawn && title.scrollWidth > title.clientWidth) says('its name is cut, and the branch is there');
          if (drawn && (branch.left < parts[1].right || branch.right > (narrow ? icon : word).left + 0.5)) says('the branch is over something');
          if (title.scrollWidth > title.clientWidth && title.clientWidth < 48) says(`only ${title.clientWidth} px of its name`);
          // ...and is on hover, whatever there is room for
          const hint = row.title || row.dataset.lastPromptHint || '';
          if (!hint.includes(row.querySelector('[data-pm-branch]')!.textContent)) says(`no branch in "${hint}"`);
        }
        for (const head of list.querySelectorAll<HTMLElement>('[data-project-header]')) {
          for (const sel of ['[data-project-name]', '[data-project-summary]', '[data-project-add-pm]', '[data-project-menu]'])
            if (!((box(head, sel)?.width ?? 0) > 10)) out.push(`no ${sel} on the heading`);
        }
        return out;
      }, px <= 240);
    const branchDrawn = (id: string): Promise<boolean> =>
      rowOf(w, id).evaluate((row) => {
        const [name, branch] = ['[data-row-name]', '[data-pm-branch]'].map((s) => row.querySelector(s)!.getBoundingClientRect());
        return branch.top < name.bottom - 2;
      });
    const letters = await w.addStyleTag({ content: 'nav {}' });
    // every place at once, so that one run says all there is to say
    const found: string[] = [];
    for (const look of LOOKS) {
      await choose(w, 'list-look-option', look);
      await expect(rail(w)).toHaveAttribute('data-list-look', look);
      await expect.poll(async () => (await rows(w)).length).toBe(BUILDS.length + RELEASE.length + OWN.length + REST.length + 1);
      for (const px of [200, 240, 286, 420]) {
        await widen(w, px);
        for (const percent of [0, 10]) {
          await letters.evaluate((el, em) => {
            el.textContent = `nav, nav * { letter-spacing: ${em}em !important }`;
          }, percent * 0.0055);
          found.push(...(await wrong(px)).map((what) => `${look}, ${px} px, letters ${percent}% wider: ${what}`));
        }
      }
      // where there is room for all of it, all of it is there
      expect(await branchDrawn(saved.id(PMS.release)), `${look}: the branch with room`).toBe(true);
      await letters.evaluate((el) => void (el.textContent = 'nav {}'));
    }
    expect(found).toEqual([]);
    await expect(rowOf(w, saved.id(PMS.builds)).locator('[data-rail-state]')).toHaveText('working');
    await expect(rowOf(w, saved.id(PMS.builds)).locator('[data-pm-branch]')).toHaveText(BRANCHES.builds);
    await expect(rowOf(w, saved.id(BILLING)).locator('[data-rail-state]')).toHaveText('not started');
  });

  test('the line of the tree goes on past a row that runs and one that asks, in every working look (issue 2330)', async () => {
    test.setTimeout(240_000);
    const saved = await savedSeveralPms();
    const w = await launch(saved);
    await setToWork(w, saved);

    /** the line down from the first item to the last, read off the screen: the pixels that are not the line's */
    const holes = async (): Promise<{ of: number; holes: number[] }> => {
      const at = await rail(w)
        .locator(`[data-pm-workers="${saved.id(PMS.builds)}"]`)
        .evaluate((list) => {
          const items = [...list.children] as HTMLElement[];
          const [first, last] = [items[0], items[items.length - 1]];
          const turn = getComputedStyle(last, '::before');
          const box = last.getBoundingClientRect();
          return {
            x: box.left + parseFloat(turn.left),
            top: first.getBoundingClientRect().top,
            bottom: box.top + parseFloat(turn.height) - 1,
            count: items.length,
            colour: getComputedStyle(first, '::before').borderLeftColor,
          };
        });
      expect(at.count).toBe(3);
      const shot = (await w.screenshot()).toString('base64');
      return w.evaluate(
        async ([png, x, top, bottom, colour]) => {
          const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(image.width, image.height);
          const ink = canvas.getContext('2d', { willReadFrequently: true })!;
          ink.fillStyle = colour;
          ink.fillRect(0, 0, 1, 1);
          const want = ink.getImageData(0, 0, 1, 1).data;
          ink.drawImage(image, 0, 0);
          const k = image.width / innerWidth;
          const missing: number[] = [];
          for (let y = Math.ceil(top); y < Math.floor(bottom); y++) {
            const got = ink.getImageData(Math.floor((x + 0.5) * k), Math.floor((y + 0.5) * k), 1, 1).data;
            if ([0, 1, 2].some((c) => Math.abs(got[c] - want[c]) > 12)) missing.push(Math.round(y - top));
          }
          return { of: Math.floor(bottom) - Math.ceil(top), holes: missing };
        },
        [shot, at.x, at.top, at.bottom, at.colour] as const
      );
    };
    for (const look of ['tree', 'column'] as const) {
      await choose(w, 'list-look-option', look);
      await widen(w, 286);
      for (const working of ['glow', 'marquee', 'fill', 'shimmer', 'strip', 'bars']) {
        await choose(w, 'working-look-choice', working);
        for (const motion of ['no-preference', 'reduce'] as const) {
          await w.emulateMedia({ reducedMotion: motion });
          await w.mouse.move(700, 400);
          // (a drawing that has just been changed may be a frame behind)
          await expect.poll(async () => (await holes()).holes, { message: `${look}, ${working}, ${motion}` }).toEqual([]);
          expect((await holes()).of).toBeGreaterThan(40);
        }
      }
    }
  });

  test('PMs and the user’s own sessions are put in order in their project, by a drag and by the keys, and it is kept', async () => {
    test.setTimeout(240_000);
    const saved = await savedSeveralPms();
    let w = await launch(saved);
    const start = [`[${SHOP}]`, ...BUILDS, ...RELEASE, ...OWN.map((o) => `0 ${o}`), ...REST];
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual(start);
    const box = async (id: string) => (await rowOf(w, id).boundingBox())!;
    const drag = async (from: string, on: string, half: 'upper' | 'lower'): Promise<void> => {
      const f = await box(from);
      await w.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
      await w.mouse.down();
      await w.mouse.move(f.x + f.width / 2 + 4, f.y + f.height / 2 + 8, { steps: 4 });
      const t = await box(on);
      const y = half === 'upper' ? t.y + 4 : t.y + t.height - 4;
      await w.mouse.move(t.x + t.width / 2, y, { steps: 12 });
      // a browser repeats dragover while the pointer rests; Playwright sends one per move
      await w.mouse.move(t.x + t.width / 2 + 1, y);
    };
    const line = w.locator('nav [data-drop-line]');

    // ── a drag: a PM goes with its work, over another one's work too ─────────
    await drag(saved.id(PMS.builds), saved.id(PMS.release), 'lower');
    await expect(line).toHaveCount(1);
    await w.mouse.up();
    const turned = [`[${SHOP}]`, ...RELEASE, ...BUILDS];
    await expect.poll(() => rows(w)).toEqual([...turned, ...OWN.map((o) => `0 ${o}`), ...REST]);
    // ...and no PM goes among the user's own, nor out of its project
    for (const on of [saved.id(OWN[0]), saved.id(LOOSE)]) {
      await drag(saved.id(PMS.release), on, 'lower');
      await expect(line).toHaveCount(0);
      await w.mouse.up();
    }
    await drag(saved.id(OWN[1]), saved.id(OWN[0]), 'upper');
    await expect(line).toHaveCount(1);
    await w.mouse.up();
    const mine = [OWN[1], OWN[0]].map((o) => `0 ${o}`);
    await expect.poll(() => rows(w)).toEqual([...turned, ...mine, ...REST]);

    // ── the keys, on the session that is open ────────────────────────────────
    await goTo(w, saved.id(PMS.builds));
    await w.keyboard.press(`${MOD}+Alt+ArrowUp`);
    await expect.poll(() => rows(w)).toEqual([`[${SHOP}]`, ...BUILDS, ...RELEASE, ...mine, ...REST]);
    await w.keyboard.press(`${MOD}+Alt+ArrowDown`);
    await expect.poll(() => rows(w)).toEqual([...turned, ...mine, ...REST]);
    await goTo(w, saved.id(OWN[1]));
    await w.keyboard.press(`${MOD}+Alt+ArrowDown`);
    await expect.poll(() => rows(w)).toEqual([...turned, ...OWN.map((o) => `0 ${o}`), ...REST]);
    await w.keyboard.press(`${MOD}+Alt+ArrowUp`);
    await expect.poll(() => rows(w)).toEqual([...turned, ...mine, ...REST]);

    // ── Ctrl and a number go by what is on screen, from the top ──────────────
    const third = saved.id(WORKERS.cards);
    await w.keyboard.press(`${MOD}+3`);
    await expect(rail(w).locator(`[data-rail-open="${third}"][aria-current="true"]`)).toBeVisible({ timeout: 15_000 });
    await w.keyboard.press(`${MOD}+1`);
    await expect(rail(w).locator(`[data-rail-open="${saved.id(PMS.release)}"][aria-current="true"]`)).toBeVisible({ timeout: 15_000 });

    // ── kept ─────────────────────────────────────────────────────────────────
    await expectSaved(
      saved.home,
      (ws) => {
        const shop = (ws.projects as unknown as { id: string; pms?: string[] }[]).find((p) => p.id === saved.project(SHOP));
        const order = (ws.ui as { plainOrder?: string[] } | undefined)?.plainOrder ?? [];
        return shop?.pms?.join() === [PMS.release, PMS.builds].map(saved.id).join() && order.indexOf(saved.id(OWN[1])) < order.indexOf(saved.id(OWN[0]));
      },
      'both orders'
    );
    await a!.close();
    w = await launch(saved);
    await expect.poll(() => rows(w), { timeout: 15_000 }).toEqual([...turned, ...mine, ...REST]);
    expect((readWorkspaceFile(saved.home) as unknown as { pmRecords: unknown[] }).pmRecords).toHaveLength(2);
  });

  test('a PM that asks or has crashed looks it as every row does, its ✕ leaves the mark alone, and what is cut is on hover', async () => {
    test.setTimeout(240_000);
    const saved = await savedSeveralPms();
    const w = await launch(saved);
    const say = streamPrompter(a!);
    // a PM and a session of the user's own that ask, and one of each that has crashed
    const pairs = [
      { pm: PMS.builds, own: OWN[0], words: '!perm x.sh', is: 'needs-permission' },
      { pm: PMS.release, own: OWN[1], words: '!exit 3', is: 'crashed' },
    ];
    for (const { pm, own, words, is } of pairs) {
      for (const name of [pm, own]) {
        await goTo(w, saved.id(name));
        // (it is in the middle of something when it stops: after a turn, that is no crash)
        if (is === 'crashed') {
          await say(name, '!hang');
          await expect(rowOf(w, saved.id(name))).toHaveAttribute('data-session-status', 'working', { timeout: 20_000 });
        }
        await say(name, words);
        await expect(rowOf(w, saved.id(name))).toHaveAttribute('data-session-status', is, { timeout: 20_000 });
      }
    }
    // none of them is the open one, or under the pointer
    const away = async (): Promise<void> => w.mouse.move(700, 400);
    await goTo(w, saved.id(LOOSE));
    await away();

    const colour = (name: string): Promise<string> =>
      rowOf(w, saved.id(name))
        .locator('[data-rail-state]')
        .evaluate((el) => getComputedStyle(el).color);
    /** what the ✕ of this row is over, once it is there to press: empty, or a line for each */
    const under = (name: string): Promise<string[]> =>
      rowOf(w, saved.id(name)).evaluate((row) => {
        const x = row.querySelector('[data-row-actions] .rail-x')!.getBoundingClientRect();
        const out: string[] = [];
        const hit = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
        if (!hit?.closest('[data-row-actions]')) out.push(`it is not there: ${hit?.outerHTML.slice(0, 80)}`);
        const shape = row.querySelector('.need-mark .need-shape')?.getBoundingClientRect();
        if (!shape || shape.width < 4) out.push('no mark');
        else if (x.left < shape.right && x.right > shape.left && x.top < shape.bottom && x.bottom > shape.top) out.push(`the mark: ${JSON.stringify([x, shape])}`);
        else if (!document.elementFromPoint(shape.left + shape.width / 2, shape.top + shape.height / 2)?.closest('.need-mark')) out.push('something is over the mark');
        return out;
      });
    for (const look of LOOKS) {
      await choose(w, 'list-look-option', look);
      await widen(w, 286);
      await away();
      for (const { pm, own, is } of pairs) {
        // (a colour that has just been changed may still be on its way)
        await expect(async () => expect(await colour(pm), `${look}, ${is}`).toBe(await colour(own))).toPass({ timeout: 10_000 });
        // ...which is none of the quiet ones
        expect(await colour(pm), `${look}, ${is}`).not.toBe(await colour(LOOSE));
        // the marks are the looks' that have no boxes
        if (look === 'boxed') continue;
        for (const px of [200, 286]) {
          await widen(w, px);
          await rowOf(w, saved.id(pm)).locator('[data-rail-title]').hover();
          await expect.poll(() => under(pm), { message: `${look}, ${is}, ${px} px, the pointer on it` }).toEqual([]);
          await away();
          await rowOf(w, saved.id(pm)).locator('[data-row-actions] .rail-x').focus();
          await expect.poll(() => under(pm), { message: `${look}, ${is}, ${px} px, the keyboard on it` }).toEqual([]);
          await rail(w).locator(`[data-rail-open="${saved.id(LOOSE)}"]`).focus();
        }
      }
      // ── what a narrow list cuts, hover has ─────────────────────────────────
      await widen(w, 200);
      const cut = await rail(w).evaluate((list) =>
        [...list.querySelectorAll<HTMLElement>('.rail-row')].map((row) => {
          const name = row.querySelector<HTMLElement>('[data-rail-title]')!;
          const hint = row.title || row.dataset.lastPromptHint || '';
          return { name: name.textContent, has: hint.split('\n').some((l) => l.includes(name.textContent)) };
        })
      );
      expect(cut).toHaveLength(BUILDS.length + RELEASE.length + OWN.length + 2);
      expect(cut.filter((c) => !c.has), look).toEqual([]);
    }
  });

  test('the keyboard stays in the list: after a menu, a new PM, and a PM or a session that is closed', async () => {
    test.setTimeout(180_000);
    const saved = await savedSeveralPms();
    const w = await launch(saved);
    // (it asks before it closes one)
    w.on('dialog', (d) => void d.accept());
    /** where the keyboard is: a row, by its name, or a control of a heading */
    const on = (): Promise<string> =>
      w.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        if (!el.closest('nav')) return `not in the list: ${el.outerHTML.slice(0, 80)}`;
        if (el.hasAttribute('data-project-menu')) return '⋯';
        return el.closest('.rail-row')?.querySelector('[data-rail-title]')?.textContent ?? el.outerHTML.slice(0, 80);
      });
    /** ...and that it is still there when all that follows has happened */
    const staysOn = async (what: string, after: string): Promise<void> => {
      await expect.poll(on, { message: after, timeout: 15_000 }).toBe(what);
      await w.waitForTimeout(700);
      expect(await on(), `${after}, a moment later`).toBe(what);
    };
    await goTo(w, saved.id(LOOSE));

    // ── the heading's menu ───────────────────────────────────────────────────
    const dots = project(w, SHOP).locator('[data-project-menu]');
    for (const by of ['Escape', 'Enter']) {
      await dots.focus();
      await w.keyboard.press('Enter');
      await expect(w.locator('[data-group-menu-item="show"]')).toBeFocused();
      await w.keyboard.press(by);
      await expect(w.getByTestId('project-menu')).toHaveCount(0);
      await staysOn('⋯', by === 'Escape' ? 'Escape in the menu' : '"Show project"');
    }

    // ── a new PM ─────────────────────────────────────────────────────────────
    await project(w, SHOP).locator('[data-project-add-pm]').focus();
    await w.keyboard.press('Enter');
    await expect(w.locator('[data-new-pm-name]')).toBeFocused();
    await w.keyboard.press(`${MOD}+a`);
    await w.keyboard.type('Docs');
    await w.keyboard.press('Enter');
    await expect(w.locator('[data-new-pm-name]')).toHaveCount(0, { timeout: 15_000 });
    await staysOn('Docs', 'a new PM');

    // ── closed by its ✕: a session's place is the next one's; a PM keeps its row ─
    const close = async (name: string): Promise<void> => {
      await rowOf(w, saved.id(name)).locator('[data-row-actions] .rail-x').focus();
      await w.keyboard.press('Enter');
    };
    await close(OWN[0]);
    await expect(rowOf(w, saved.id(OWN[0]))).toHaveCount(0, { timeout: 15_000 });
    await staysOn(OWN[1], 'a session closed');
    await close(PMS.release);
    await expect(w.locator('[data-close-pm="keep"]')).toBeFocused();
    await w.keyboard.press('Enter');
    await staysOn(PMS.release, 'a PM closed');
    // ...until it is removed (issue 2380): then its place is the next row's. The new one, which has no job open
    const docs = rail(w).locator('.rail-row[data-pm]').filter({ hasText: 'Docs' });
    await docs.locator('[data-row-actions] .rail-x').focus();
    await w.keyboard.press('Enter');
    await w.locator('[data-close-pm="remove"]').press('Enter');
    await expect(docs).toHaveCount(0, { timeout: 15_000 });
    await staysOn(OWN[1], 'a PM removed');
  });

  test('a click on the heading folds, a click on a PM opens that PM and starts none, and the strip has the same order', async () => {
    test.setTimeout(180_000);
    const saved = await savedSeveralPms();
    const w = await launch(saved);
    // nobody has written to it: its card is shown, and nothing runs
    const fresh = saved.id(BILLING);
    await pmRow(w, BILLING).locator('[data-rail-title]').click();
    await expect(w.locator('[data-pm-first]')).toBeVisible({ timeout: 15_000 });
    expect(await liveOf(fresh)).toBeUndefined();
    // the other PM of the shop, by its own row
    await goTo(w, saved.id(PMS.release));

    // ── folded: all of it is away, and nothing else is brought up ────────────
    const heading = project(w, SHOP).locator('[data-project-toggle]');
    await project(w, SHOP).locator('[data-project-header]').click();
    await expect(heading).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => rows(w)).toEqual([`[${SHOP}]`, ...REST]);
    await heading.press('Enter');
    await expect(heading).toHaveAttribute('aria-expanded', 'true');
    await expect(rail(w).locator(`[data-rail-open="${saved.id(PMS.release)}"][aria-current="true"]`)).toBeVisible();
    // + PM is on the heading, and asks about this project
    await project(w, SHOP).locator('[data-project-add-pm]').click();
    await expect(w.locator('[data-new-pm-name]')).toBeVisible();
    await w.keyboard.press('Escape');
    await expect(heading).toHaveAttribute('aria-expanded', 'true');

    // ── across the top: a box for each project, and the sessions of none ─────
    await w.locator('[data-placement="top"]').click();
    const strip = w.getByTestId('sessions-strip');
    await expect(strip.locator('[data-strip-pill-title]')).toHaveText([LOOSE]);
    await strip.locator(`[data-strip-project="${saved.project(SHOP)}"]`).click();
    const names = [PMS.builds, 'Gift cards at the checkout', 'Show the delivery date', PMS.release, ...OWN];
    await expect(w.locator('.rail-row [data-rail-title]').filter({ visible: true })).toHaveText(names);
  });
});
