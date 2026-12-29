// A project with several PMs, for the specs that look at the Sessions list
// (issue 2354): the shop has two, one with work in every state and one that
// waits, and two sessions of the user's own beside them; a second project has
// the one PM that nobody has written to; and one session is in no project.
//
// Written into a saved workspace, as `full-list.ts` is, so it costs one launch
// and nothing in it runs until a spec starts it. Every name is made up.
import { execFileSync } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { expect } from '@playwright/test';
import { expectSaved, launchApp, pollAsync, readWorkspaceFile, tempProjectFolder, writeWorkspaceFile } from './app';
import { makeRepo, openProject, row } from './two-projects';

export const SEVERAL_ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_PM: '1' };
const AT = '2026-12-22T09:00:00.000Z';

export const SHOP = 'storefront';
export const BILLING = 'billing-api';
/** the shop's PMs, in their order, and the branch each works on */
export const PMS = { builds: 'Builds', release: 'Release 1.2' };
export const BRANCHES = { builds: 'develop', release: 'release/1.2' };
/** the user's own: two in the shop's folders, and one in no project */
export const OWN = ['Look for the slow page', 'Ideas for the new menu'];
export const LOOSE = 'Notes for Thursday';
export const WORKERS = { cards: 'T-412 gift cards', date: 'T-415 delivery date', review: 'Review of T-412' };

export interface SeveralPms {
  home: string;
  id: (title: string) => string;
  project: (name: string) => string;
}

/** What a PM left for the user, as 0.9.1 saved it: one it was told to hold, and one whose finish command did not get through. */
export const HOLD = 'On hold at your request. Tell me when to start it.';
export const RED = 'the checks are red';
export const CALLED = { hold: { id: '418', title: 'Search finds nothing' }, stuck: { id: '431', title: 'Tag the release' } };

export async function savedSeveralPms(opts: { review?: boolean; calls?: boolean } = {}): Promise<SeveralPms> {
  const shop = makeRepo(SHOP, ['own']).repo;
  const billing = makeRepo(BILLING, ['own']).repo;
  const parent = path.dirname(shop);
  const elsewhere = path.join(fs.realpathSync.native(tempProjectFolder()), 'notes');
  fs.mkdirSync(elsewhere);
  const tree = (branch: string): string => {
    const folder = path.join(parent, `${SHOP}-worktrees`, branch.replace(/[^a-z0-9]+/gi, '-'));
    execFileSync('git', ['worktree', 'add', '-q', '-b', branch, folder], { cwd: shop, stdio: 'ignore', windowsHide: true });
    return folder;
  };

  // one session and the two projects, for the file as the app itself writes it
  const first = await launchApp({ seedFolder: elsewhere, env: SEVERAL_ENV });
  await expect(row(first.window, 'notes')).toBeVisible({ timeout: 25_000 });
  for (const repo of [shop, billing]) await openProject(first, repo);
  await pollAsync(async () => {
    const list = await first.window.evaluate(() => window.switchboard.projects.list());
    return list.length === 2 && list.every((p) => p.pms?.length === 1) ? true : null;
  }, 'two projects, each with its PM');
  await expectSaved(first.home, (ws) => (ws.sessions ?? []).length === 3, 'the projects and their PMs');
  await first.close();

  interface File {
    sessions: Array<Record<string, unknown> & { id: string; identity: { title: string; folder: string } }>;
    projects: Array<{ id: string; name: string; color: string; pms: string[] }>;
    pmRecords?: unknown[];
    layout?: unknown;
    workspaces?: unknown;
    ui?: Record<string, unknown>;
  }
  const ws = readWorkspaceFile(first.home) as unknown as File;
  const like = ws.sessions.find((s) => s.identity.title === 'notes')!;
  const projectOf = (name: string) => ws.projects.find((p) => p.name === name)!;
  const store = projectOf(SHOP);
  store.color = '#5e81ac';
  projectOf(BILLING).color = '#b48ead';
  const builds = ws.sessions.find((s) => s.id === store.pms[0])!;
  const ids = new Map<string, string>();
  const add = (title: string, folder: string, from: Record<string, unknown> = like, more: Record<string, unknown> = {}): string => {
    const id = randomUUID();
    ids.set(title, id);
    ws.sessions.push({ ...structuredClone(from), id, identity: { ...like.identity, title, folder }, layoutSlot: ws.sessions.length, nativeSessionId: undefined, ...more });
    return id;
  };
  ws.sessions = ws.sessions.filter((s) => s !== like);
  builds.identity = { ...builds.identity, title: PMS.builds, folder: tree(BRANCHES.builds) };
  ids.set(PMS.builds, builds.id);
  const billingPm = ws.sessions.find((s) => s.id === projectOf(BILLING).pms[0])!;
  billingPm.identity = { ...billingPm.identity, title: BILLING };
  ids.set(BILLING, billingPm.id);
  store.pms = [builds.id, add(PMS.release, tree(BRANCHES.release), builds)];
  const by = { startedBy: { cardId: builds.id, name: PMS.builds, at: AT } };
  add(WORKERS.cards, tree('feature/412-gift-cards'), like, by);
  add(WORKERS.date, tree('feature/415-delivery-date'), like, by);
  if (opts.review) add(WORKERS.review, tree('review-412'), like, by);
  for (const title of OWN) add(title, path.join(shop, 'own'));
  add(LOOSE, elsewhere);

  const on = (name: string, purpose = 'work'): unknown => ({ cardId: ids.get(name), name, at: AT, purpose });
  const job = (text: string, items: { id: string; title: string; stage: string; sessions?: unknown[]; needsYou?: { reason: string; at: string }; ending?: unknown; after?: unknown }[]): unknown => ({
    id: randomUUID(),
    text,
    folder: shop,
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Review', 'PR', 'Done'] },
    atOnce: 4,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items: items.map((i) => ({ sessions: [], history: [{ stage: i.stage, at: AT }], ...i })),
  });
  ws.pmRecords = [
    {
      cardId: builds.id,
      past: [],
      standing: true,
      job: job('The tickets for the spring release', [
        { id: '412', title: 'Gift cards at the checkout', stage: 'Working', sessions: [on(WORKERS.cards), ...(opts.review ? [on(WORKERS.review, 'review')] : [])] },
        { id: '415', title: 'Show the delivery date', stage: 'Working', sessions: [on(WORKERS.date)] },
        { ...CALLED.hold, stage: 'Queued', ...(opts.calls ? { needsYou: { reason: HOLD, at: AT } } : {}) },
      ]),
    },
    {
      cardId: ids.get(PMS.release),
      past: [],
      standing: true,
      job: job('Publish 1.2', [
        { id: '430', title: 'Publish the release', stage: 'Queued' },
        ...(opts.calls
          ? [
              {
                ...CALLED.stuck,
                stage: 'Done',
                ending: { kind: 'done', at: AT },
                // the words of 0.9.1, which nothing rewrites in the file
                needsYou: { reason: `The finish command needs you: ${RED}`, at: AT },
                after: { step: 'stuck', rule: 'close-keep', left: [] },
              },
            ]
          : []),
      ]),
    },
  ];
  delete ws.layout;
  delete ws.workspaces;
  // nothing comes to the front by itself, over a row a spec has just clicked
  ws.ui = { ...ws.ui, presentation: {}, focusedCardId: undefined, focusPolicy: { global: 'urgent' } };
  writeWorkspaceFile(first.home, ws as never);
  return { home: first.home, id: (title) => ids.get(title)!, project: (name) => projectOf(name).id };
}
