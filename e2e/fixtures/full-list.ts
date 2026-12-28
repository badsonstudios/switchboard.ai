// A workspace as full as one gets in a working week: four projects, one of them
// at work on seven items with a worker session or a reviewer on most, fifteen
// plain sessions, and names longer than the list is wide. For the specs that
// look at the Sessions list (issue 2256).
//
// Written into a saved workspace instead of clicked together, so it costs one
// launch and not thirty sessions. Nothing in it runs until a spec starts it.
// Every name is made up.
import { execFileSync } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { expect } from '@playwright/test';
import {
  expectSaved,
  launchApp,
  pollAsync,
  readWorkspaceFile,
  tempProjectFolder,
  writeWorkspaceFile,
} from './app';
import { makeRepo, openProject, row } from './two-projects';

export const FULL_ENV = { SWITCHBOARD_FAKE_PROVIDER: 'stream', SWITCHBOARD_E2E_PM: '1' };
const AT = '2026-12-22T09:00:00.000Z';

export const STORE = 'storefront';
export const LONG = 'warehouse-stock-and-returns-service';
export const PROJECTS = [STORE, 'billing-api', LONG, 'mobile-app'];

interface Item {
  id: string;
  title: string;
  stage: string;
  by?: string;
  review?: string;
  over?: boolean;
}
/** what the storefront's PM has on its board, in the order of the board */
export const ITEMS: Item[] = [
  { id: '412', title: 'Gift cards at the checkout', stage: 'Working', by: 'T-412 gift cards' },
  { id: '415', title: 'Show the delivery date before the customer has to pay for it', stage: 'Review', by: 'T-415 delivery date before paying', review: 'Review of T-415' },
  { id: '418', title: 'Search finds nothing for words with an accent', stage: 'Working', by: 'T-418 accents' },
  { id: '421', title: 'Sold-out sizes can still be put in the basket', stage: 'PR', by: 'T-421 sold-out sizes', review: 'Review of T-421' },
  { id: '426', title: 'Faster pictures on the front page', stage: 'Working', by: 'T-426 pictures' },
  { id: '430', title: 'Remember the address', stage: 'Queued' },
  { id: '431', title: 'A page for the returns policy', stage: 'Queued' },
  { id: '409', title: 'The old basket page', stage: 'Done', by: 'T-409 old basket', over: true },
];
/** the sessions of the user's own: a name, and the project whose folder it is in */
export const PLAIN: { name: string; at?: string; under?: string; sent?: true }[] = [
  { name: 'Try the new checkout by hand', at: STORE },
  { name: 'Why is the test suite so slow on the build machine', at: STORE },
  { name: 'Look into the slow start', under: 'Why is the test suite so slow on the build machine' },
  { name: 'Read the invoices spec', at: 'billing-api' },
  { name: 'Check that against the tax tables', under: 'Read the invoices spec', sent: true },
  { name: 'Notes for Thursday' },
  { name: 'Rename the backup script' },
  { name: 'Colours for the slides of the spring presentation' },
  { name: 'Old photos' },
  { name: 'Learn Rust', at: 'mobile-app' },
  { name: 'Router settings' },
  { name: 'Recipe site' },
  { name: 'What changed in the last release', at: LONG },
  { name: 'Tidy the downloads' },
  { name: 'A letter to the landlord' },
];

export interface FullList {
  home: string;
  id: (title: string) => string;
}

/** The saved workspace, with no app running on it. */
export async function savedFullList(): Promise<FullList> {
  const repos = Object.fromEntries(
    PROJECTS.map((name) => [name, makeRepo(name, name === STORE ? [...ITEMS.flatMap((i) => (i.by ? [i.id] : [])), 'own'] : ['own']).repo])
  );
  const parent = path.dirname(repos[STORE]);
  const elsewhere = path.join(fs.realpathSync.native(tempProjectFolder()), 'notes');
  fs.mkdirSync(elsewhere);

  // one session and the four projects, for the file as the app itself writes it
  const first = await launchApp({ seedFolder: elsewhere, env: FULL_ENV });
  await expect(row(first.window, 'notes')).toBeVisible({ timeout: 25_000 });
  for (const name of PROJECTS) await openProject(first, repos[name]);
  await pollAsync(async () => {
    const list = await first.window.evaluate(() => window.switchboard.projects.list());
    return list.length === PROJECTS.length && list.every((p) => p.pms?.length === 1) ? true : null;
  }, 'four projects, each with its PM');
  await expectSaved(first.home, (ws) => (ws.projects ?? []).length === PROJECTS.length && (ws.sessions ?? []).length === PROJECTS.length + 1, 'the projects and their PMs');
  await first.close();

  interface File {
    sessions: Array<Record<string, unknown> & { id: string; identity: { title: string; folder: string } }>;
    projects: Array<{ id: string; name: string; pms: string[] }>;
    pmRecords?: Array<Record<string, unknown> & { cardId: string }>;
    layout?: unknown;
    workspaces?: unknown;
    ui?: Record<string, unknown>;
  }
  const ws = readWorkspaceFile(first.home) as unknown as File;
  const like = ws.sessions.find((s) => s.identity.title === 'notes')!;
  const pm = ws.projects.find((p) => p.name === STORE)!.pms[0];
  const ids = new Map<string, string>();
  const add = (title: string, folder: string, startedBy?: string): void => {
    const id = randomUUID();
    ids.set(title, id);
    ws.sessions.push({
      ...structuredClone(like),
      id,
      identity: { ...like.identity, title, folder },
      layoutSlot: ws.sessions.length,
      nativeSessionId: undefined,
      ...(startedBy ? { startedBy: { cardId: startedBy, name: [...ids].find(([, i]) => i === startedBy)?.[0] ?? `PM: ${STORE}`, at: AT } } : {}),
    });
  };
  ws.sessions = ws.sessions.filter((s) => s !== like);
  for (const i of ITEMS) {
    if (!i.by) continue;
    // each on a branch in a folder of its own, as a real one is
    const folder = path.join(parent, `${STORE}-worktrees`, i.id);
    execFileSync('git', ['worktree', 'add', '-q', '-b', `feature/${i.id}-${i.title.toLowerCase().replace(/[^a-z]+/g, '-')}`, folder], { cwd: repos[STORE], stdio: 'ignore', windowsHide: true });
    add(i.by, folder, pm);
    if (i.review) add(i.review, folder, pm);
  }
  const lineage: Record<string, string> = {};
  for (const p of PLAIN) {
    // a folder of its own for each, as they have in life
    const own = path.join(path.dirname(elsewhere), p.name.toLowerCase().replace(/[^a-z]+/g, '-'));
    if (!p.at) fs.mkdirSync(own, { recursive: true });
    add(p.name, p.at ? path.join(repos[p.at], 'own') : own, p.under && !p.sent ? ids.get(p.under) : undefined);
    if (p.under && p.sent) lineage[ids.get(p.name)!] = ids.get(p.under)!;
  }
  const on = (name: string, purpose: 'work' | 'review'): unknown => ({ cardId: ids.get(name), name, at: AT, purpose });
  ws.pmRecords = [
    ...(ws.pmRecords ?? []).filter((r) => r.cardId !== pm),
    {
      cardId: pm,
      past: [],
      standing: true,
      job: {
        id: randomUUID(),
        text: 'The tickets for the spring release',
        folder: repos[STORE],
        template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Review', 'PR', 'Done'] },
        atOnce: 5,
        overrides: {},
        state: 'running',
        startedAt: AT,
        items: ITEMS.map((i) => ({
          id: i.id,
          title: i.title,
          stage: i.stage,
          history: [{ stage: i.stage, at: AT }],
          sessions: [...(i.by ? [on(i.by, 'work')] : []), ...(i.review ? [on(i.review, 'review')] : [])],
          ...(i.over ? { ending: { kind: 'done', at: AT } } : {}),
        })),
      },
    },
  ];
  delete ws.layout;
  delete ws.workspaces;
  // `urgent`: a session that needs the user is marked and counted, and nothing
  // moves by itself. With the default, a PM whose turn ended or whose worker
  // asks comes to the front, over the row that a spec has just clicked.
  ws.ui = { ...ws.ui, dispatchLineage: lineage, presentation: {}, focusedCardId: undefined, focusPolicy: { global: 'urgent' } };
  writeWorkspaceFile(first.home, ws as never);
  for (const p of ws.projects) ids.set(`PM: ${p.name}`, p.pms[0]);
  return { home: first.home, id: (title) => ids.get(title)! };
}

/** A saved workspace of this many plain sessions, `session 01` first, and no project. No app runs on it and nothing in it runs. */
export async function savedPlainList(count: number): Promise<{ home: string; titles: string[] }> {
  const base = path.join(fs.realpathSync.native(tempProjectFolder()), 'notes');
  fs.mkdirSync(base);
  const first = await launchApp({ seedFolder: base, env: FULL_ENV });
  await expect(row(first.window, 'notes')).toBeVisible({ timeout: 25_000 });
  await expectSaved(first.home, (ws) => (ws.sessions ?? []).length === 1, 'the one session');
  await first.close();
  const ws = readWorkspaceFile(first.home) as unknown as {
    sessions: Array<Record<string, unknown> & { identity: Record<string, unknown> }>;
    layout?: unknown;
    workspaces?: unknown;
    ui?: Record<string, unknown>;
  };
  const [like] = ws.sessions;
  const titles = Array.from({ length: count }, (_, i) => `session ${String(i + 1).padStart(2, '0')}`);
  ws.sessions = titles.map((title, i) => {
    const folder = path.join(path.dirname(base), title.replace(' ', '-'));
    fs.mkdirSync(folder);
    return { ...structuredClone(like), id: randomUUID(), identity: { ...like.identity, title, folder }, layoutSlot: i, nativeSessionId: undefined };
  });
  delete ws.layout;
  delete ws.workspaces;
  ws.ui = { ...ws.ui, presentation: {}, focusedCardId: undefined };
  writeWorkspaceFile(first.home, ws as never);
  return { home: first.home, titles };
}
