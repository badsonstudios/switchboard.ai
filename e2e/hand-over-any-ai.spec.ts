// A session on any AI, handed over in the real app (issue 2347).
//
// The units hold what each document says (`hand-over-any-ai.test.ts`). What only
// the real app can show: `main/index.ts` reading a session on an AI that keeps
// no conversation file from that session's Feed, through every door, and what
// is left of it after the app was closed and opened again.
//
// `SWITCHBOARD_FAKE_PROVIDER=both`: the Claude fake, which writes a conversation
// file as the CLI does, and the fake ACP agent, which writes none the app can
// read, as Codex. No real turns.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { expectSaved, launchApp, type LaunchedApp, pollAsync } from './fixtures/app';
import { teardown } from './fixtures/stream-session';
import { addSession, makeRepo, openPm, openProject, row } from './fixtures/two-projects';

test.afterAll(async () => teardown());

const ENV = { SWITCHBOARD_FAKE_PROVIDER: 'both', SWITCHBOARD_E2E_PM: '1' };
type Ai = 'claude-code' | 'fake-acp';
/** what a reply of each fake is read under by another session */
const REPLY: Record<Ai, string> = { 'claude-code': 'Claude: FAKE-REPLY: ', 'fake-acp': 'Fake ACP: ACP reply to: ' };

const cards = (w: Page) => w.evaluate(() => window.switchboard.sessions.cards());
const live = (w: Page, title: string): Promise<string> =>
  pollAsync(async () => (await cards(w)).find((c) => c.title === title)?.liveId ?? null, `no live session for "${title}"`);
const says = (w: Page, title: string): Locator => w.getByRole('region', { name: `Conversation — ${title}` });
const open = (w: Page, title: string): Promise<void> => row(w, title).locator('[data-rail-title]').click();
const offer = (w: Page, liveId: string) => w.evaluate((id) => window.switchboard.sessions.contextOffer(id), liveId);

/** Say something in a session, and wait for the turn to be over. */
async function say(w: Page, title: string, text: string): Promise<void> {
  await open(w, title);
  const id = await live(w, title);
  await w.evaluate(([to, words]) => window.switchboard.sessions.submitPrompt(to, words), [id, text] as const);
  await expect(says(w, title).getByText(new RegExp(`(FAKE-REPLY|ACP reply to): ${text}$`)).first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await cards(w)).find((c) => c.title === title)?.status, { timeout: 25_000 }).toMatch(/^(idle|done)$/);
}

/** Move the card in front to another AI. */
async function moveTo(w: Page, title: string, ai: Ai): Promise<void> {
  await open(w, title);
  const chip = w.locator('[data-testid="composer-ai"]');
  await expect(chip).toBeVisible({ timeout: 25_000 });
  await live(w, title);
  await chip.click();
  await w.locator('[data-testid="ai-switch-menu"]').locator(`[data-ai-row="${ai}"]`).click();
  await expect(chip).toHaveAttribute('data-provider', ai, { timeout: 25_000 });
}

/** What the app has of this session for another one, once it holds these words. */
async function contextWith(w: Page, title: string, words: string): Promise<{ coverage: string; text: string }> {
  const id = await live(w, title);
  return pollAsync(async () => {
    const got = await offer(w, id);
    const text = got?.options.find((o) => o.id === 'package')?.text ?? '';
    return got && text.includes(words) ? { coverage: got.coverage, text } : null;
  }, `"${title}" never had "${words}" to hand over`);
}

test.describe('a session on any AI is handed over (issue 2347)', () => {
  let a: LaunchedApp | undefined;
  test.afterEach(async () => {
    const launched = a;
    a = undefined;
    await teardown(launched);
  });

  test('dropped into another session, named with @ and handed to the PM: from both AIs, to both AIs', async () => {
    test.setTimeout(240_000);
    const { repo, dirs } = makeRepo('shop', ['lamp', 'bell', 'clock', 'sign']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    const refusals: string[] = [];
    w.on('dialog', (d) => {
      if (d.type() === 'alert') refusals.push(d.message());
      void d.accept();
    });
    await openProject(a, repo);
    for (const dir of dirs) await addSession(a, dir, dir !== dirs[0]);
    await moveTo(w, 'bell', 'fake-acp');
    await moveTo(w, 'sign', 'fake-acp');
    await say(w, 'lamp', 'Paint the lamp green');
    await say(w, 'bell', 'Cast the bell in bronze');

    const from = [
      { title: 'lamp', ai: 'claude-code', words: 'Paint the lamp green' },
      { title: 'bell', ai: 'fake-acp', words: 'Cast the bell in bronze' },
    ] as const;
    for (const s of from) {
      const got = await contextWith(w, s.title, REPLY[s.ai] + s.words);
      // moved to its AI before anything was said there: this is all of it
      expect(got.coverage, s.title).toBe('whole');
      expect(got.text).toContain(`## Goal\n\n${s.words}\n`);
    }

    for (const reader of ['clock', 'sign']) {
      const to = await live(w, reader);
      for (const s of from) {
        // ── named with @: what the reader is sent is what was said there ─────
        const named = await w.evaluate(([id, text]) => window.switchboard.sessions.resolveMentions(id, text), [
          to,
          `Look at @${s.title}`,
        ] as const);
        if (!named?.ok) throw new Error(`@${s.title} was refused for ${reader}`);
        expect(named.prompt).toContain(REPLY[s.ai] + s.words);

        // ── dropped on its message box: it waits there, and goes with Enter ──
        await open(w, reader);
        const zone = says(w, reader).page().locator('[data-composer-dropzone]');
        await expect(zone).toBeVisible({ timeout: 15_000 });
        await zone.evaluate((el, id) => {
          const dt = new DataTransfer();
          dt.setData('application/x-switchboard-context', id);
          for (const kind of ['dragenter', 'dragover', 'drop'])
            el.dispatchEvent(new DragEvent(kind, { dataTransfer: dt, bubbles: true, cancelable: true }));
        }, await live(w, s.title));
        const dialog = w.locator('[data-testid="context-drop"]');
        await expect(dialog).toBeVisible({ timeout: 20_000 });
        await expect(dialog.locator('[data-context-coverage="whole"]')).toBeVisible();
        await dialog.locator('[data-context-ok]').click();
        const held = w.locator('[data-sibling-message][data-sibling-kind="context"]');
        await expect(held).toContainText(`Context from "${s.title}" (session)`, { timeout: 15_000 });
        // a block must have been on screen for a moment before Enter may send it (#765)
        await w.waitForTimeout(1_500);
        const box = w.locator('[data-composer-dropzone] textarea');
        await box.fill('Carry on');
        await box.press('Enter');
        await expect(held).toHaveCount(0, { timeout: 15_000 });
        await expect(says(w, reader)).toContainText(`Context from "${s.title}" (session)`, { timeout: 30_000 });
        // the reader took it: it is in its own conversation now, whatever AI it is on
        expect((await contextWith(w, reader, `Context from "${s.title}" (session)`)).text).toContain(REPLY[s.ai] + s.words);
      }
    }

    // ── handed to the PM ─────────────────────────────────────────────────────
    const pmBox = w.locator('[data-pm-first] textarea');
    for (const s of from) {
      await row(w, s.title).click({ button: 'right' });
      await w.locator('[data-rail-menu-item="pm-hand"]').click();
      await expect(pmBox).toHaveValue(new RegExp(`This is new work from me\\.[^]*${s.words}`), { timeout: 15_000 });
      expect(await pmBox.inputValue()).toContain(REPLY[s.ai] + s.words);
      await openPm(w, 'shop');
    }
    // nobody asked anything of this one: said in words, whatever AI it is on
    const { dirs: more } = makeRepo('mill', ['wheel']);
    await addSession(a, more[0]);
    await moveTo(w, 'wheel', 'fake-acp');
    const wheel = await offer(w, await live(w, 'wheel'));
    expect(wheel).toMatchObject({ coverage: 'whole' });
    expect(wheel?.options.every((o) => o.empty)).toBe(true);
    expect(refusals).toEqual([]);
  });

  test('dispatched from a session on another AI: the task is read, on that AI and on Claude', async () => {
    test.setTimeout(240_000);
    const { repo, dirs } = makeRepo('forge', ['bell']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    await openProject(a, repo);
    await addSession(a, dirs[0]);
    await moveTo(w, 'bell', 'fake-acp');
    await say(w, 'bell', 'Cast the bell in bronze');
    const known = new Set((await cards(w)).map((c) => c.cardId));

    for (const ai of ['fake-acp', 'claude-code'] as const) {
      await open(w, 'bell');
      await w.getByTitle('Session menu').click();
      await w.getByTestId('card-menu').getByTestId('card-dispatch').click();
      const dialog = w.getByTestId('dispatch-dialog');
      await expect(dialog).toBeVisible({ timeout: 20_000 });
      // the clean-room reviewer's task is what was asked there, read from the Feed
      await expect(dialog.getByTestId('dispatch-task')).toHaveValue('Cast the bell in bronze', { timeout: 15_000 });
      // ...and the briefed doc writer is handed the whole document
      await dialog.locator('[data-dispatch-template$="doc-writer"]').click();
      await dialog.locator(`[data-dispatch-ai="${ai}"]`).click();
      await dialog.getByTestId('dispatch-go').click();
      await expect(dialog).toBeHidden({ timeout: 20_000 });
      const started = await pollAsync(async () => (await cards(w)).find((c) => c.liveId && !known.has(c.cardId)) ?? null, 'no dispatched session', 90_000);
      known.add(started.cardId);
      const sessions = (await w.evaluate(() => window.switchboard.sessions.list())) as { id: string; identity: { providerId: string } }[];
      expect(sessions.find((s) => s.id === started.liveId)?.identity.providerId).toBe(ai);
      await expect(says(w, started.title)).toContainText('Cast the bell in bronze', { timeout: 60_000 });
    }
  });

  test('what the AI did, in its adapter’s own shapes: on the card, and in what is handed over', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('forge', ['anvil']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    await openProject(a, repo);
    await addSession(a, dirs[0]);
    await moveTo(w, 'anvil', 'fake-acp');
    const send = async (text: string): Promise<void> => {
      const id = await live(w, 'anvil');
      await w.evaluate(([to, words]) => window.switchboard.sessions.submitPrompt(to, words), [id, text] as const);
    };
    await send('!call-patch');
    // the one card of a patch over three files: the first one's change, and the others by name
    const others = says(w, 'anvil').locator('[data-feed-other-files]');
    await expect(others).toContainText('b.ts', { timeout: 30_000 });
    await expect(others).toContainText('c.ts');
    await expect.poll(async () => (await cards(w)).find((c) => c.title === 'anvil')?.status, { timeout: 25_000 }).toMatch(/^(idle|done)$/);
    await send('!call-streamed');
    // shut, a box shows the first line of what was printed; open, all of it
    await says(w, 'anvil').getByRole('button', { name: /OUT$/ }).click({ timeout: 30_000 });
    await expect(says(w, 'anvil')).toContainText('3 failed, 97 passed');
    const got = await contextWith(w, 'anvil', '3 failed, 97 passed');
    expect(got.coverage).toBe('whole');
    for (const f of ['a.ts', 'b.ts', 'c.ts']) expect(got.text).toContain(f);
    // a turn that failed, as a usage limit is: where it left off, in the app's words
    await send('!error');
    const failed = await contextWith(w, 'anvil', 'reported an error');
    expect(failed.text).toMatch(/## Where it left off\n\n\[Switchboard, not the AI: a turn failed\] Fake ACP reported an error: /);
  });

  test('after a restart: reopened, all of it is there; an AI that cannot reopen it says "since the app was last started"', async () => {
    test.setTimeout(240_000);
    const { repo, dirs } = makeRepo('kiln', ['pot']);
    a = await launchApp({ env: ENV });
    let w = a.window;
    const { home } = a;
    await openProject(a, repo);
    await addSession(a, dirs[0]);
    await moveTo(w, 'pot', 'fake-acp');
    await say(w, 'pot', 'Glaze the pot blue');
    await expectSaved(home, (ws) => !!ws.sessions?.some((s) => s.nativeSessionId), 'its conversation');
    await a.close();

    a = await launchApp({ home, env: ENV });
    w = a.window;
    await open(w, 'pot');
    const reopened = await contextWith(w, 'pot', 'Fake ACP: ACP reply to: Glaze the pot blue');
    expect(reopened.coverage).toBe('whole');
    expect(reopened.text).toContain('## Goal\n\nGlaze the pot blue\n');
    await a.close();

    a = await launchApp({ home, env: { ...ENV, FAKE_ACP_CANNOT_REOPEN: '1' } });
    w = a.window;
    await say(w, 'pot', 'Now fire it');
    const since = await contextWith(w, 'pot', 'Now fire it');
    expect(since.coverage).toBe('since-start');
    expect(since.text).toContain('since the app was last started');
    expect(since.text).not.toContain('Glaze the pot blue');
    expect(since.text).not.toContain('## Goal\n\nNow fire it');
    await row(w, 'pot').click({ button: 'right' });
    await w.locator('[data-rail-menu-item="pm-hand"]').click();
    await expect(w.locator('[data-pm-first] textarea')).toHaveValue(/This is new work from me\.[^]*since the app was last started/, {
      timeout: 15_000,
    });
  });

  test('a card that was moved to another AI and back says that it is only one of its conversations', async () => {
    test.setTimeout(180_000);
    const { repo, dirs } = makeRepo('barn', ['door']);
    a = await launchApp({ env: ENV });
    const w = a.window;
    await openProject(a, repo);
    await addSession(a, dirs[0]);
    await say(w, 'door', 'Hang the door');
    expect((await contextWith(w, 'door', 'Claude: FAKE-REPLY: Hang the door')).coverage).toBe('whole');
    await moveTo(w, 'door', 'fake-acp');
    await expect(says(w, 'door')).toContainText('ACP reply to: # Briefed continuation', { timeout: 30_000 });
    await say(w, 'door', 'Paint it red');
    const there = await contextWith(w, 'door', 'Fake ACP: ACP reply to: Paint it red');
    expect(there.coverage).toBe('one-ai');
    await moveTo(w, 'door', 'claude-code');
    const back = await contextWith(w, 'door', 'Claude: FAKE-REPLY: Hang the door');
    expect(back.coverage).toBe('one-ai');
    expect(back.text).toContain('this session has run on another AI too');
  });
});
