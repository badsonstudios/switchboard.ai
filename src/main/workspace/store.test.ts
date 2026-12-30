import { GROUP_PALETTE } from '../../shared/group-palette';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  screen: { getAllDisplays: () => [] },
  BrowserWindow: class {},
}));

import {
  WorkspaceStore,
  displayFingerprint,
  PersistedSession,
  BEFORE_UPGRADE,
  CURRENT_VERSION,
  type NotificationPrefs,
} from './store';
import { PLACEHOLDER_GROUP_NAME, storedGroupsOf, storedProjectGroupsOf } from './stored-groups';
// TYPE-ONLY, and it must stay that way: `preload/index.ts` calls
// `contextBridge.exposeInMainWorld` at import time and there is no
// contextBridge in a vitest process. `import type` is erased entirely.
import type { SwitchboardApi } from '../../preload/index';
import type { AutonomyMode } from '../../shared/sessions';
import { Logger } from '../log/logger';
import { SOUND_IDS } from '../../shared/sounds';
import { SUPPRESSED_CAP, SuppressedEvent } from '../../shared/suppressed';
import { MAX_HISTORY_REPAIR_NOTICES } from '../../shared/history-repair';
import { MAX_PINNED_FOLDERS, MAX_PINS_PER_FOLDER } from '../../shared/session-history';
import {
  BUILT_IN_ID_PREFIX,
  BUILT_IN_TEMPLATES,
  RoleTemplate,
  allTemplates,
  copyOfBuiltIn,
  templateById,
} from '../../shared/dispatch';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import type { TransportKind } from '../../shared/transport';
import { MAX_KEPT_NEWS } from '../../shared/started-sessions';

/**
 * vitest's asymmetric matchers are declared `any`. Same matcher, typed
 * `unknown`, so that `any` does not spread into the object literal around it —
 * identical object, identical matching, only the static type differs.
 */
const stringContaining = (s: string): unknown => expect.stringContaining(s);
const stringMatching = (re: RegExp): unknown => expect.stringMatching(re);

let dir: string;
let file: string;
beforeEach(() => {
  dir = tempDir('sb-ws-');
  file = path.join(dir, 'workspace.json');
});

/**
 * `new WorkspaceStore(...)`, registered so teardown can flush it.
 *
 * EVERY store in this file goes through it, and that is load-bearing for the
 * cleanup below rather than a style choice — see `afterEach` (#213).
 */
const stores: WorkspaceStore[] = [];
function makeStore(...args: ConstructorParameters<typeof WorkspaceStore>): WorkspaceStore {
  const s = new WorkspaceStore(...args);
  stores.push(s);
  return s;
}

// One workspace dir per test, deleted at the end of it — but FLUSH FIRST.
//
// `saveSoon()` arms a 500ms unref'd timer, and `save()` mkdirs its parent
// before writing. A debounced save that fires AFTER the rm therefore RECREATES
// the directory, in a worker that is still alive, with nothing left tracking it
// — neither this hook nor `test-setup.ts`'s `afterAll` net can take it. The
// result looks exactly like a Windows lock race and is not one.
//
// MEASURED: 8-9 stray `sb-ws-*` folders per full unit run. Running this file
// ALONE leaks zero, because the process exits before an unref'd timer can fire
// — which is how the first pass of #213 called this file clean.
//
// `save()` clears the timer before it writes, so this is as much a cancel as a
// flush. Every store is flushed rather than only the dirty ones: a clean
// store's save just rewrites what is already on disk.
afterEach(() => {
  for (const s of stores.splice(0, stores.length)) {
    try {
      s.save();
    } catch {
      /* teardown never throws — a failed flush is a leaked dir, not a red test */
    }
  }
  cleanupTempDirs();
});

const sess = (id: string, slot = 0): PersistedSession => ({
  id,
  identity: { title: id, folder: `C:/tmp/${id}`, providerId: 'claude-code' },
  layoutSlot: slot,
  nativeSessionId: `native-${id}`,
  suspendedAt: '2026-07-19T00:00:00.000Z',
});

/**
 * The `workspace.json.corrupt-<stamp>` post-mortems sitting beside `file`,
 * oldest first (#349). Fixed-width ISO stamps make a name sort chronological.
 */
const setAsides = (): string[] =>
  fs
    .readdirSync(dir)
    .filter((n) => n.startsWith('workspace.json.corrupt-'))
    .sort();

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1920, y: 0, width: 1920, height: 1040 };

describe('WorkspaceStore (done-when: quit -> relaunch reproduces exactly)', () => {
  it('save + fresh load round-trips sessions and window byte-exactly', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one', 0));
    a.upsertSession(sess('two', 3));
    a.setWindow({
      bounds: { x: 10, y: 20, width: 1200, height: 800 },
      isMaximized: false,
      displayFingerprint: displayFingerprint([primary, left]),
    });
    a.save();

    const b = makeStore(file); // "relaunch"
    const restored = b.load();
    expect(restored).toEqual(a.snapshot());
    expect(restored.sessions.map((s) => s.id)).toEqual(['one', 'two']);
    expect(restored.sessions[1].layoutSlot).toBe(3);
    expect(restored.sessions[1].nativeSessionId).toBe('native-two');
  });

  it('upsert replaces by id; remove drops', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('a', 0));
    st.upsertSession({ ...sess('a', 5) });
    expect(st.snapshot().sessions).toHaveLength(1);
    expect(st.snapshot().sessions[0].layoutSlot).toBe(5);
    st.removeSession('a');
    expect(st.snapshot().sessions).toHaveLength(0);
  });

  it('corrupt file: backed aside, fresh start, no throw', () => {
    fs.writeFileSync(file, '{not json!!');
    const st = makeStore(file);
    const s = st.load();
    expect(s.sessions).toEqual([]);
    expect(setAsides()).toHaveLength(1);
  });

  it('garbage session entries are filtered on load', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, sessions: [sess('ok'), { id: 42 }, 'x'], window: null })
    );
    const st = makeStore(file);
    expect(st.load().sessions.map((s) => s.id)).toEqual(['ok']);
  });
});

describe('missing-display rescue (done-when part 2)', () => {
  it('same arrangement: exact geometry restored', () => {
    const st = makeStore(file);
    st.load();
    st.setWindow({
      bounds: { x: -1800, y: 50, width: 800, height: 600 },
      isMaximized: false,
      displayFingerprint: displayFingerprint([primary, left]),
    });
    const w = st.restoreWindow([primary, left]);
    expect(w.bounds).toEqual({ x: -1800, y: 50, width: 800, height: 600 });
  });

  it('display gone + bounds off every remaining display: rescue to centered, keep maximized', () => {
    const st = makeStore(file);
    st.load();
    st.setWindow({
      bounds: { x: -1800, y: 50, width: 800, height: 600 }, // on the left display
      isMaximized: true,
      displayFingerprint: displayFingerprint([primary, left]),
    });
    const w = st.restoreWindow([primary]); // left display unplugged
    expect(w.bounds).toBeNull();
    expect(w.isMaximized).toBe(true);
  });

  it('arrangement changed but bounds still visible: keep them', () => {
    const st = makeStore(file);
    st.load();
    st.setWindow({
      bounds: { x: 100, y: 100, width: 800, height: 600 },
      isMaximized: false,
      displayFingerprint: displayFingerprint([primary, left]),
    });
    const w = st.restoreWindow([primary]);
    expect(w.bounds).toEqual({ x: 100, y: 100, width: 800, height: 600 });
  });
});

describe('per-arrangement window memory (#864: monitor sleep)', () => {
  const twoMonitors = () => displayFingerprint([primary, left]);
  const oneMonitor = () => displayFingerprint([primary]);
  const onLeft = { x: -1800, y: 50, width: 800, height: 600 };
  const shoved = { x: 100, y: 100, width: 800, height: 600 };

  /** the window living on the left-hand monitor, saved there */
  const atTheDesk = (st: ReturnType<typeof makeStore>) =>
    st.setWindow({ bounds: onLeft, isMaximized: false, displayFingerprint: twoMonitors() });

  it('the shuffle-time save cannot overwrite the sleeping monitor note', () => {
    const st = makeStore(file);
    st.load();
    atTheDesk(st);
    // the monitor sleeps: Windows shoves the window onto the primary and every
    // move saves it there, under the ONE-monitor fingerprint
    st.setWindow({ bounds: shoved, isMaximized: false, displayFingerprint: oneMonitor() });

    expect(st.rememberedArrangements()[twoMonitors()].bounds).toEqual(onLeft);
  });

  it('relaunching into the returned arrangement restores the remembered monitor', () => {
    const a = makeStore(file);
    a.load();
    atTheDesk(a);
    a.setWindow({ bounds: shoved, isMaximized: false, displayFingerprint: oneMonitor() });
    a.save(); // quit while the monitors are still asleep

    const b = makeStore(file); // relaunch after they wake
    b.load();
    expect(b.restoreWindow([primary, left]).bounds).toEqual(onLeft);
  });

  it('the last save still wins when the arrangement never changed', () => {
    const st = makeStore(file);
    st.load();
    atTheDesk(st);
    const moved = { x: -1700, y: 80, width: 900, height: 700 };
    st.setWindow({ bounds: moved, isMaximized: false, displayFingerprint: twoMonitors() });
    expect(st.restoreWindow([primary, left]).bounds).toEqual(moved);
  });

  // #1277: the owner's workspace file held a note for his primary monitor ALONE
  // at `x: -2296` — on a monitor that arrangement does not have. A save fired
  // after the fingerprint changed but before the window moved, and that note was
  // later restored to.
  it('refuses to file a note under an arrangement the window is not on (#1277)', () => {
    const st = makeStore(file);
    st.load();
    atTheDesk(st);
    // the left monitor has gone, the window has NOT moved yet, and a save fires
    st.setWindow({ bounds: onLeft, isMaximized: false, displayFingerprint: oneMonitor() });

    expect(st.rememberedArrangements()[oneMonitor()]).toBeUndefined();
    // the real note is untouched
    expect(st.rememberedArrangements()[twoMonitors()].bounds).toEqual(onLeft);
  });

  // Review: a window parked half off an edge is a position people choose. It is
  // recorded; the READ side slides it back within reach if it ever must.
  it('a visible note with an awkward title bar is still recorded (#1277)', () => {
    const st = makeStore(file);
    st.load();
    const halfOff = { x: -400, y: 100, width: 800, height: 600 };
    st.setWindow({ bounds: halfOff, isMaximized: false, displayFingerprint: oneMonitor() });
    expect(st.rememberedArrangements()[oneMonitor()].bounds).toEqual(halfOff);
  });

  // The `640,296 1280x800` in the owner's log: a boot rescue, saved as the note
  // for his desk and then restored to on every wake.
  it('the boot rescue default is never recorded as a note (#1277)', () => {
    const st = makeStore(file);
    st.load();
    atTheDesk(st);
    const rescue = { x: 320, y: 120, width: 1280, height: 800 }; // centred on 1920x1040
    st.setWindow({ bounds: rescue, isMaximized: true, displayFingerprint: twoMonitors() });
    expect(st.rememberedArrangements()[twoMonitors()].bounds).toEqual(onLeft);
  });

  it('a fingerprint it cannot read keeps the old behaviour (#1277)', () => {
    const st = makeStore(file);
    st.load();
    st.setWindow({ bounds: onLeft, isMaximized: false, displayFingerprint: 'fp' });
    expect(st.rememberedArrangements().fp.bounds).toEqual(onLeft);
  });

  it('boot refuses a last save that is not on the displays it was saved on (#1277)', () => {
    const a = makeStore(file);
    a.load();
    // the poisoned shape: filed under one monitor, positioned off it
    a.setWindow({ bounds: onLeft, isMaximized: true, displayFingerprint: oneMonitor() });
    a.save();
    const b = makeStore(file);
    b.load();
    // same arrangement as the save, which used to skip every check
    const w = b.restoreWindow([primary]);
    expect(w.bounds).toBeNull(); // rescued: Electron centres it on the primary
    expect(w.isMaximized).toBe(true);
  });

  it('boot SLIDES a note whose title bar is out of reach back onto its monitor (#1277)', () => {
    const a = makeStore(file);
    a.load();
    atTheDesk(a);
    a.save();
    const b = makeStore(file);
    b.load();
    // the left monitor came back 200 px lower: the note's title bar is above it
    const lowerLeft = { x: -1920, y: 200, width: 1920, height: 1040 };
    // same place, same size, moved down just far enough to be grabbed
    expect(b.restoreWindow([primary, lowerLeft]).bounds).toEqual({ ...onLeft, y: 200 });
  });

  it('a rescued window (no bounds) records nothing', () => {
    const st = makeStore(file);
    st.load();
    atTheDesk(st);
    st.setWindow({ bounds: null, isMaximized: false, displayFingerprint: oneMonitor() });
    expect(st.rememberedArrangements()[oneMonitor()]).toBeUndefined();
    expect(st.rememberedArrangements()[twoMonitors()].bounds).toEqual(onLeft);
  });

  it('round-trips through a save/load', () => {
    const a = makeStore(file);
    a.load();
    atTheDesk(a);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.rememberedArrangements()[twoMonitors()].bounds).toEqual(onLeft);
  });

  it('a file written before this existed loads without growing the key', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [],
        window: { bounds: onLeft, isMaximized: false, displayFingerprint: twoMonitors() },
      })
    );
    const st = makeStore(file);
    st.load();
    expect(st.rememberedArrangements()).toEqual({});
    expect(st.restoreWindow([primary, left]).bounds).toEqual(onLeft);
  });

  it('a corrupt entry is dropped alone, not the whole map', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [],
        window: {
          bounds: onLeft,
          isMaximized: false,
          displayFingerprint: twoMonitors(),
          arrangements: {
            [twoMonitors()]: { bounds: onLeft, isMaximized: false },
            rotten: { bounds: { x: 0, y: 0, width: NaN, height: 10 }, isMaximized: false },
          },
        },
      })
    );
    const st = makeStore(file);
    st.load();
    const kept = st.rememberedArrangements();
    expect(kept[twoMonitors()].bounds).toEqual(onLeft);
    expect(kept.rotten).toBeUndefined();
    // that the drop is also AUDIBLE is asserted where the rest of the
    // never-a-silent-repair rule lives — see the #344 describe below
  });

  it('callers cannot edit the store memory through what they are handed', () => {
    const st = makeStore(file);
    st.load();
    atTheDesk(st);
    st.rememberedArrangements()[twoMonitors()].bounds.x = 999;
    expect(st.rememberedArrangements()[twoMonitors()].bounds.x).toBe(onLeft.x);
  });
});

// Issue 2257. Groups left the app; what 0.8.167 stored about them is the upgrade's
// to change (issue 2260), after its backup and in one write. So a store that loads
// and saves such a file by itself gives them back as it found them.
describe('what 0.8.167 stored about groups comes out as it went in (issue 2257)', () => {
  const project = (id: string, more: object = {}) => ({
    id,
    name: `Project ${id}`,
    color: '#4a90d9',
    commonDir: `c:/work/${id}/.git`,
    primaryPath: `c:/work/${id}`,
    hiddenWorktrees: [],
    ...more,
  });
  /** A file as 0.8.167 writes it, and with what a hand or an older version left in it. */
  const old = () => ({
    version: 1,
    sessions: [
      { ...sess('a', 1), groupId: 'g2' },
      { ...sess('b', 2) },
      { ...sess('c', 3), groupId: 'g1' },
      // its group is not there: that version would have dropped this on load
      { ...sess('d', 4), groupId: 'gone' },
    ],
    groups: [
      { id: 'g2', name: 'Docs', color: '#d98f3d', notifyScope: 'muted' },
      { id: 'g1', name: '', color: '#4A90D9' },
      { id: 7, name: 'not a group this version can read' },
    ],
    projects: [
      project('one', {
        worktreeOrder: ['c:/work/one-b', 'c:/work/one-gone', 'c:/work/one'],
        hiddenWorktrees: ['c:/work/one-c'],
      }),
      project('two'),
      project('three'),
    ],
    // its two projects are not beside each other, and one it names is gone
    projectGroups: [
      { id: 'pg1', name: 'Together', color: '#8f6fd8', projectIds: ['three', 'one', 'left'] },
      { id: 'pg2', name: 'Nobody', color: '#8f6fd8', projectIds: ['left'] },
    ],
    window: null,
    ui: {
      theme: 'nordic',
      railOrder: { 'group:g2': ['a'], 'group:g1': ['c'], ungrouped: ['d', 'b'], 'auto:c:/work/x': ['z'] },
      railCollapsed: ['group:g1', 'worktrees-open:one', 'project-group:pg1'],
      groupStyle: 'header',
      projectGroupStyle: 'box',
      groupColours: 'edge',
    },
  });
  interface OldFile {
    sessions: Array<{ id: string; groupId?: string }>;
    groups: unknown;
    projects: Array<{ id: string; worktreeOrder?: unknown; hiddenWorktrees?: unknown }>;
    projectGroups: unknown;
    ui: Record<string, unknown>;
  }
  /** Everything of the old arrangement, as text: order of keys and entries included. */
  const kept = (f: OldFile): string =>
    JSON.stringify([
      f.groups,
      f.projectGroups,
      ['a', 'b', 'c', 'd'].map((id) => [id, f.sessions.find((x) => x.id === id)?.groupId ?? null]),
      ['one', 'two', 'three'].map((id) => {
        const p = f.projects.find((x) => x.id === id);
        return [id, p?.worktreeOrder ?? null, p?.hiddenWorktrees];
      }),
      f.ui.railOrder,
      f.ui.railCollapsed,
      f.ui.groupStyle,
      f.ui.projectGroupStyle,
      f.ui.groupColours,
    ]);
  const onDisk = (): OldFile => JSON.parse(fs.readFileSync(file, 'utf8')) as OldFile;

  it('through a load and a save, twice', () => {
    fs.writeFileSync(file, JSON.stringify(old()));
    for (let i = 0; i < 2; i++) {
      const st = makeStore(file);
      st.load();
      st.save();
      expect(kept(onDisk())).toBe(kept(old()));
    }
  });

  it('through everything the app does beside them: sessions, projects, their order, the settings', () => {
    fs.writeFileSync(file, JSON.stringify(old()));
    const st = makeStore(file);
    st.load();
    st.upsertSession({ ...st.listSessions().find((x) => x.id === 'a')!, nativeSessionId: 'native-later' });
    st.upsertSession(sess('new', 9));
    st.upsertProject({ ...st.listProjects().find((x) => x.id === 'one')!, name: 'Renamed', color: '#8f6fd8' });
    expect(st.moveProject('two', 'one')).toBe(true);
    // what `workspace:setUi` does with one key: the rest of the settings stand
    st.setUi({ ...(st.snapshot().ui as object), theme: 'daylight', plainOrder: ['d', 'a', 'b', 'c', 'new'] });
    st.save();
    const now = onDisk();
    expect(kept(now)).toBe(kept(old()));
    // ...and a session made now is in no group
    expect(now.sessions.find((x) => x.id === 'new')).not.toHaveProperty('groupId');
    // projects stand where they are put: a group of them no longer holds them together
    expect(now.projects.map((x) => x.id)).toEqual(['two', 'one', 'three']);
  });

  it('through a session and a project being removed: only their own records go', () => {
    fs.writeFileSync(file, JSON.stringify(old()));
    const st = makeStore(file);
    st.load();
    st.removeSession('c');
    st.removeProject('three');
    st.save();
    const now = onDisk();
    expect(JSON.stringify(now.groups)).toBe(JSON.stringify(old().groups));
    expect(JSON.stringify(now.projectGroups)).toBe(JSON.stringify(old().projectGroups));
    expect(now.projects.map((x) => x.id)).toEqual(['one', 'two']);
    expect(now.sessions.map((x) => x.groupId)).toEqual(['g2', undefined, 'gone']);
  });

  it('and what can be read of them is there for the step that converts them (issue 2260)', () => {
    fs.writeFileSync(file, JSON.stringify(old()));
    const st = makeStore(file);
    st.load();
    const { groups, projectGroups, projects } = st.snapshot();
    expect(storedGroupsOf(groups).map((g) => [g.id, g.name])).toEqual([
      ['g2', 'Docs'],
      ['g1', PLACEHOLDER_GROUP_NAME],
    ]);
    expect(storedProjectGroupsOf(projectGroups, projects.map((p) => p.id))).toEqual([
      { id: 'pg1', name: 'Together', color: '#8f6fd8', projectIds: ['three', 'one'] },
    ]);
  });
});

describe('notification rules (P2-E14-03, §5.9)', () => {
  const rule = (id: string, session?: string) => ({
    id,
    event: 'done' as const,
    ...(session ? { session } : {}),
    visibility: ['visible' as const, 'hidden' as const],
    actions: [{ type: 'os-toast' }],
    source: 'notify-when-done',
  });

  it('a rule round-trips a save/load — the checkbox survives a restart', () => {
    const a = makeStore(file);
    a.load();
    a.upsertRule(rule('notify-when-done:a', 'a'));
    a.save();
    const b = makeStore(file);
    expect(b.load().rules).toEqual([rule('notify-when-done:a', 'a')]);
    expect(b.listRules()).toHaveLength(1);
  });

  it('upsert replaces by id; remove answers whether there was anything to remove', () => {
    const st = makeStore(file);
    st.load();
    st.upsertRule(rule('r1', 'a'));
    st.upsertRule({ ...rule('r1', 'a'), enabled: false });
    expect(st.listRules()).toHaveLength(1);
    expect(st.listRules()[0].enabled).toBe(false);
    expect(st.removeRule('r1')).toBe(true);
    expect(st.removeRule('r1')).toBe(false);
    expect(st.listRules()).toEqual([]);
  });

  it('refuses to store a rule it could not load back', () => {
    const st = makeStore(file);
    st.load();
    expect(st.upsertRule({ id: '', event: 'done', actions: [] })).toBe(false);
    expect(st.listRules()).toEqual([]);
  });

  it('hands out copies — a caller cannot mutate the store through its answer', () => {
    const st = makeStore(file);
    st.load();
    st.upsertRule(rule('r1', 'a'));
    st.listRules()[0].actions.push({ type: 'push' });
    expect(st.listRules()[0].actions).toHaveLength(1);
  });

  it('closing a card takes its rules with it — nothing else ever would', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('a'));
    st.upsertRule(rule('notify-when-done:a', 'a'));
    st.upsertRule(rule('notify-when-done:b', 'b'));
    st.upsertRule(rule('global')); // unscoped: not this card's to delete
    st.removeSession('a');
    expect(st.listRules().map((r) => r.id)).toEqual(['notify-when-done:b', 'global']);
  });

  it('load drops rules this build cannot use and keeps the rest', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [],
        rules: [rule('r1', 'a'), { id: 7 }, 'nope', { id: 'r2', event: 'done' }, null],
        window: null,
      })
    );
    const st = makeStore(file);
    expect(st.load().rules.map((r) => r.id)).toEqual(['r1']);
  });

  it('a rules field that is not a list costs the rules, not the workspace', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, sessions: [sess('a')], rules: 'all of them', window: null })
    );
    const st = makeStore(file);
    const s = st.load();
    expect(s.rules).toEqual([]);
    expect(s.sessions).toHaveLength(1);
  });

  it('a file written before rules existed loads with none, silently', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sessions: [sess('a')], window: null }));
    const st = makeStore(file);
    expect(st.load().rules).toEqual([]);
  });
});

describe('dispatch role templates (P2-E13-01, §5.15)', () => {
  const tmpl = (id: string, over: Partial<RoleTemplate> = {}): RoleTemplate => ({
    id,
    name: `Template ${id}`,
    rolePrompt: 'Do the thing.',
    autonomy: 'ask',
    contextPolicy: 'clean-room',
    workspacePolicy: 'same-folder',
    ...over,
  });

  /** Load `file` with a capturing logger and hand back what it warned about. */
  const loadWarns = (): Line[] => {
    const warns: Line[] = [];
    makeStore(file, fakeLogger(warns)).load();
    return warns;
  };

  it('a template round-trips a save/load — the done-when’s first half', () => {
    const a = makeStore(file);
    a.load();
    expect(a.upsertDispatchTemplate(tmpl('t1'))).toBe(true);
    a.save();
    const b = makeStore(file);
    expect(b.load().dispatchTemplates).toEqual([tmpl('t1')]);
    expect(b.listDispatchTemplates()).toHaveLength(1);
  });

  it('a template’s preferred AI is persisted with it (#1296)', () => {
    const a = makeStore(file);
    a.load();
    expect(a.upsertDispatchTemplate(tmpl('t1', { preferredProviderId: 'codex' }))).toBe(true);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.listDispatchTemplates()[0].preferredProviderId).toBe('codex');
  });

  it('the built-in three are never written to the file — the done-when’s other half', () => {
    // ⚠️ THE POINT. They are CODE (`shared/dispatch.ts`), so improving one
    // improves it for everybody on upgrade; copied into each install's
    // workspace.json on first launch, it would improve only for installs made
    // afterwards. A fresh workspace must therefore carry none of them.
    const st = makeStore(file);
    st.load();
    st.upsertDispatchTemplate(tmpl('t1'));
    st.save();
    const written = fs.readFileSync(file, 'utf8');
    expect(written).toContain('t1');
    expect(written).not.toContain(BUILT_IN_ID_PREFIX);
    for (const b of BUILT_IN_TEMPLATES) expect(written).not.toContain(b.name);
    expect(st.snapshot().dispatchTemplates.map((t) => t.id)).toEqual(['t1']);
  });

  it('a fresh workspace still HAS the three — they just are not stored', () => {
    const st = makeStore(file);
    st.load();
    expect(st.listDispatchTemplates()).toEqual([]);
    expect(allTemplates(st.listDispatchTemplates())).toHaveLength(BUILT_IN_TEMPLATES.length);
  });

  it('upsert replaces by id; remove answers whether there was anything to remove', () => {
    const st = makeStore(file);
    st.load();
    st.upsertDispatchTemplate(tmpl('t1'));
    st.upsertDispatchTemplate(tmpl('t1', { name: 'Renamed' }));
    expect(st.listDispatchTemplates()).toHaveLength(1);
    expect(st.listDispatchTemplates()[0].name).toBe('Renamed');
    expect(st.removeDispatchTemplate('t1')).toBe(true);
    expect(st.removeDispatchTemplate('t1')).toBe(false);
    expect(st.listDispatchTemplates()).toEqual([]);
  });

  it('refuses to store a template it could not load back', () => {
    const st = makeStore(file);
    st.load();
    expect(st.upsertDispatchTemplate({ ...tmpl('t1'), autonomy: 'yolo' as AutonomyMode })).toBe(
      false
    );
    expect(st.upsertDispatchTemplate(tmpl(''))).toBe(false);
    expect(st.listDispatchTemplates()).toEqual([]);
  });

  it('refuses to store anything over a built-in’s id — the built-in cannot be mutated', () => {
    // The structural half of "a user who edits one gets a copy": there is no
    // sequence of store calls that puts a user template where a built-in's id
    // resolves, so `templateById` answers from code and can never be shadowed.
    const st = makeStore(file);
    st.load();
    for (const b of BUILT_IN_TEMPLATES) {
      expect(st.upsertDispatchTemplate(tmpl(b.id, { name: 'Hijacked' }))).toBe(false);
    }
    expect(st.listDispatchTemplates()).toEqual([]);
    // The supported route: a copy under an id of the user's own.
    const copy = copyOfBuiltIn(BUILT_IN_TEMPLATES[0].id, { id: 'mine', name: 'My reviewer' })!;
    expect(st.upsertDispatchTemplate(copy)).toBe(true);
    expect(templateById(BUILT_IN_TEMPLATES[0].id, st.listDispatchTemplates())).toEqual(
      BUILT_IN_TEMPLATES[0]
    );
  });

  it('hands out copies — a caller cannot mutate the store through its answer', () => {
    const st = makeStore(file);
    st.load();
    st.upsertDispatchTemplate(tmpl('t1'));
    st.listDispatchTemplates()[0].rolePrompt = 'something else';
    expect(st.listDispatchTemplates()[0].rolePrompt).toBe('Do the thing.');
  });

  it('a policy v1 refuses still round-trips — storable is not dispatchable', () => {
    // #949 declares `fresh-worktree` and refuses it with a reason. Refusing to
    // STORE it as well would mean this item's type has to change when Phase 3
    // builds it, which is the thing the scope call was avoiding.
    const a = makeStore(file);
    a.load();
    expect(a.upsertDispatchTemplate(tmpl('t1', { workspacePolicy: 'fresh-worktree' }))).toBe(true);
    a.save();
    expect(makeStore(file).load().dispatchTemplates[0].workspacePolicy).toBe('fresh-worktree');
  });

  it('load drops templates this build cannot use, keeps the rest, and says so', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [],
        window: null,
        dispatchTemplates: [
          tmpl('t1'),
          { id: 7 },
          'nope',
          null,
          { ...tmpl('t2'), contextPolicy: 'telepathy' },
          // a build that shipped a fourth built-in, loaded here: its id is in
          // the reserved namespace, so it is not this build's user data
          tmpl(`${BUILT_IN_ID_PREFIX}test-writer`),
        ],
      })
    );
    const warns = loadWarns();
    expect(warns).toHaveLength(1);
    expect(warns[0].msg).toMatch(/dispatch template entries .* were unusable/i);
    // #344: the line says what it cost — and there IS a floor here, because the
    // built-in three are code.
    expect(warns[0].msg).toMatch(/built-in three/);
    expect(warns[0].fields).toMatchObject({ dropped: 5, kept: 1 });
    expect(makeStore(file).load().dispatchTemplates.map((t) => t.id)).toEqual(['t1']);
  });

  it('a templates field that is not a list costs the templates, not the workspace', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [sess('a')],
        window: null,
        dispatchTemplates: 'all of them',
      })
    );
    const st = makeStore(file);
    const s = st.load();
    expect(s.dispatchTemplates).toEqual([]);
    expect(s.sessions).toHaveLength(1);
  });

  it('a file written before templates existed loads with none, silently', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sessions: [sess('a')], window: null }));
    expect(loadWarns()).toEqual([]);
    expect(makeStore(file).load().dispatchTemplates).toEqual([]);
  });
});

describe('notification prefs merge-patch (review P1 #13)', () => {
  it('toggling enabled does not wipe osToasts or quiet hours', () => {
    const st = makeStore(file);
    st.load();
    st.setNotificationPrefs({ osToasts: true, quietStart: '22:00', quietEnd: '07:00' });
    st.setNotificationPrefs({ enabled: false }); // the UI's only call shape
    expect(st.getNotificationPrefs()).toEqual({
      enabled: false,
      osToasts: true,
      // P2-E14-05a's two switches survive the same patch, for the same reason
      sounds: false,
      speak: false,
      // #1267's, ON by default, survives it too
      needsYouSound: true,
      quietStart: '22:00',
      quietEnd: '07:00',
    });
    st.setNotificationPrefs({ osToasts: false });
    expect(st.getNotificationPrefs()).toMatchObject({ enabled: false, osToasts: false });
  });

  // #1267: the needs-you cue is the one notification pref that defaults ON,
  // INCLUDING for a workspace file written before the field existed — that is
  // how an existing user gets the new default without anything being rewritten.
  it('reads an absent needs-you switch as ON, and keeps an explicit OFF', () => {
    const fresh = makeStore(file);
    fresh.load();
    expect(fresh.getNotificationPrefs().needsYouSound).toBe(true);

    fs.writeFileSync(file, JSON.stringify({ notifications: { enabled: true, sounds: true } }));
    const old = makeStore(file);
    old.load();
    expect(old.getNotificationPrefs()).toMatchObject({ sounds: true, needsYouSound: true });

    old.setNotificationPrefs({ needsYouSound: false });
    old.setNotificationPrefs({ enabled: true });
    expect(old.getNotificationPrefs().needsYouSound).toBe(false);
  });

  // #1390: the announcer's voice. Free text from the OS, absent is the default,
  // and the empty string is how the picker says "System default" over IPC.
  it('stores a chosen voice, survives other patches, and clears on an empty string', () => {
    const st = makeStore(file);
    st.load();
    expect(st.getNotificationPrefs().speakVoice).toBeUndefined();
    st.setNotificationPrefs({ speakVoice: 'Microsoft Zira - English (United States)' });
    st.setNotificationPrefs({ speak: true });
    expect(st.getNotificationPrefs().speakVoice).toBe('Microsoft Zira - English (United States)');
    st.setNotificationPrefs({ speakVoice: '' });
    expect(st.getNotificationPrefs().speakVoice).toBeUndefined();
  });

  it('drops a voice that is not a usable string on load, and names the repair', () => {
    fs.writeFileSync(file, JSON.stringify({ notifications: { enabled: true, speakVoice: 42 } }));
    const warns: Line[] = [];
    const bad = makeStore(file, fakeLogger(warns));
    bad.load();
    expect(bad.getNotificationPrefs().speakVoice).toBeUndefined();
    expect(JSON.stringify(warns)).toContain('speakVoice');

    fs.writeFileSync(file, JSON.stringify({ notifications: { enabled: true, speakVoice: 'Gone voice' } }));
    const kept = makeStore(file);
    kept.load();
    // kept even though no such voice exists here: the renderer falls back at speak time
    expect(kept.getNotificationPrefs().speakVoice).toBe('Gone voice');
  });

  // P2-E14-05b. The window is the ONE pref where "stored but unreadable" and
  // "not stored" used to look identical from the outside and behave completely
  // differently — a `quietStart` of "10pm" made the dialog say quiet hours were
  // configured while silencing nothing at all.
  it('refuses a time it cannot parse rather than storing it', () => {
    const st = makeStore(file);
    st.load();
    st.setNotificationPrefs({ quietStart: '10pm', quietEnd: '07:00' });
    expect(st.getNotificationPrefs().quietStart).toBeUndefined();
    expect(st.getNotificationPrefs().quietEnd).toBeUndefined();
  });

  it('takes both ends or neither — half a window is not a window', () => {
    const st = makeStore(file);
    st.load();
    st.setNotificationPrefs({ quietEnd: '07:00' });
    expect(st.getNotificationPrefs().quietEnd).toBeUndefined();
    st.setNotificationPrefs({ quietStart: '22:00', quietEnd: '07:00' });
    expect(st.getNotificationPrefs()).toMatchObject({ quietStart: '22:00', quietEnd: '07:00' });
    // …and clearing takes both away, which is how the dialog switches it off.
    // Empty strings are what the renderer actually sends (App.tsx): they mean
    // the same thing to the sanitizer and survive the IPC hop unambiguously.
    st.setNotificationPrefs({ quietStart: '', quietEnd: '' });
    expect(st.getNotificationPrefs().quietStart).toBeUndefined();
    expect(st.getNotificationPrefs().quietEnd).toBeUndefined();
    st.setNotificationPrefs({ quietStart: '22:00', quietEnd: '07:00' });
    st.setNotificationPrefs({ quietStart: undefined, quietEnd: undefined });
    expect(st.getNotificationPrefs().quietStart).toBeUndefined();
  });
});

// ── the missed-events digest's input (P2-E14-05b, feeding #483) ────────────
describe('suppressed notifications', () => {
  const held = (id: string, at = 1): SuppressedEvent => ({
    id,
    at,
    kind: 'done',
    cardId: 'card-a',
    title: 'TradingApp',
    body: 'done',
    actions: ['os-toast'],
    ruleIds: ['r'],
    reason: 'quiet-hours',
  });

  it('survives quit -> relaunch, which is the whole reason it is persisted', () => {
    // Quiet hours run overnight and the app gets closed; a held list that lived
    // in memory would be empty exactly when the digest needs it.
    const st = makeStore(file);
    st.load();
    st.recordSuppressed(held('a'));
    st.save();
    const again = makeStore(file);
    again.load();
    expect(again.listSuppressed().map((e) => e.id)).toEqual(['a']);
    expect(again.listSuppressed()[0]).toMatchObject({ kind: 'done', reason: 'quiet-hours' });
  });

  it('is bounded — the oldest go first, and the cap is the stated one', () => {
    const st = makeStore(file);
    st.load();
    for (let i = 0; i < SUPPRESSED_CAP + 25; i++) st.recordSuppressed(held(`e${i}`, i));
    const list = st.listSuppressed();
    expect(list).toHaveLength(SUPPRESSED_CAP);
    expect(list[0].id).toBe('e25'); // FIFO: the first 25 were dropped
    expect(list[list.length - 1].id).toBe(`e${SUPPRESSED_CAP + 24}`);
  });

  it('trims an over-long list on the way IN as well as out', () => {
    // A hand-edited or older-build file must not be able to make the digest
    // unbounded just by already being unbounded.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: CURRENT_VERSION,
        suppressed: Array.from({ length: SUPPRESSED_CAP + 10 }, (_, i) => held(`e${i}`, i)),
      })
    );
    const st = makeStore(file);
    st.load();
    expect(st.listSuppressed()).toHaveLength(SUPPRESSED_CAP);
  });

  it('clears everything, or just the ids the digest marked read', () => {
    const st = makeStore(file);
    st.load();
    st.recordSuppressed(held('a'));
    st.recordSuppressed(held('b'));
    st.recordSuppressed(held('c'));
    expect(st.clearSuppressed(['a', 'c'])).toBe(2);
    expect(st.listSuppressed().map((e) => e.id)).toEqual(['b']);
    expect(st.clearSuppressed()).toBe(1);
    expect(st.listSuppressed()).toEqual([]);
    expect(st.clearSuppressed()).toBe(0); // nothing to clear ≠ it did not work
  });

  it('drops a record this build cannot read, rather than half-loading it', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: CURRENT_VERSION,
        suppressed: [held('good'), { id: 'bad', at: 'yesterday' }, null, 'nope'],
      })
    );
    const st = makeStore(file);
    st.load();
    expect(st.listSuppressed().map((e) => e.id)).toEqual(['good']);
  });

  it('refuses to WRITE an unloadable record — no point storing what will be dropped', () => {
    const st = makeStore(file);
    st.load();
    st.recordSuppressed({ ...held('x'), at: Number.NaN });
    expect(st.listSuppressed()).toEqual([]);
  });

  it('hands out copies — the digest renders the list, it does not own it', () => {
    const st = makeStore(file);
    st.load();
    st.recordSuppressed(held('a'));
    st.listSuppressed()[0].actions.push('sound');
    expect(st.listSuppressed()[0].actions).toEqual(['os-toast']);
  });
});

describe('the automatic waiting note and its switch (#1544 part 4)', () => {
  const note = { text: 'Need your call', by: 'ai' as const, at: '2026-11-06T14:18:00.000Z' };

  it('the switch is OFF on a fresh workspace, and only a literal true turns it on at load', () => {
    const a = makeStore(file);
    a.load();
    expect(a.getWaitingNotes()).toBe(false);
    a.setWaitingNotes(true);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getWaitingNotes()).toBe(true);
  });

  it('a waiting note is its own slot: it survives a relaunch and leaves the sticky note alone', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one'));
    a.setCardNote('one', { ...note, text: 'mine', by: 'user' });
    a.setCardWaitingNote('one', note);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardWaitingNote('one')).toEqual(note);
    expect(b.cardNote('one')?.text).toBe('mine');
    b.setCardWaitingNote('one', undefined);
    expect(b.cardWaitingNote('one')).toBeUndefined();
    expect(b.cardNote('one')?.text).toBe('mine');
  });
});

describe('news a starter card keeps about closed workers (issue 1865)', () => {
  const entry = { cardId: 'w1', name: 'T-1', reported: 'done' as const, untold: 'Merged.' };

  it('survives a relaunch, and an empty list removes it', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('orch'));
    expect(a.cardKeptNews('orch')).toEqual([]);
    expect(a.setCardKeptNews('orch', [entry, { cardId: 'w2', name: 'T-2' }])).toBe(true);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardKeptNews('orch')).toEqual([entry, { cardId: 'w2', name: 'T-2' }]);
    // a copy: changing it does not change the store
    b.cardKeptNews('orch')[0].name = 'x';
    expect(b.cardKeptNews('orch')[0].name).toBe('T-1');
    b.setCardKeptNews('orch', []);
    expect(b.cardKeptNews('orch')).toEqual([]);
    expect(b.listSessions().find((s) => s.id === 'orch')).not.toHaveProperty('keptNews');
  });

  it('is nowhere to be kept for a card that is gone, and goes with its card', () => {
    const st = makeStore(file);
    st.load();
    expect(st.setCardKeptNews('nope', [entry])).toBe(false);
    st.upsertSession(sess('orch'));
    st.setCardKeptNews('orch', [entry]);
    st.removeSession('orch');
    st.upsertSession(sess('orch'));
    expect(st.cardKeptNews('orch')).toEqual([]);
  });

  it('is capped, and a ragged saved list is cleaned at load', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('orch'));
    st.setCardKeptNews('orch', Array.from({ length: MAX_KEPT_NEWS + 3 }, (_, i) => ({ cardId: `w${i}`, name: `T-${i}` })));
    expect(st.cardKeptNews('orch')).toHaveLength(MAX_KEPT_NEWS);
    expect(st.cardKeptNews('orch')[0].cardId).toBe('w3');
    st.upsertSession({
      ...sess('ragged'),
      keptNews: [null, { cardId: '', name: 'x' }, { cardId: 'w9', name: 7 }, { ...entry, reported: 'maybe' }] as never,
    });
    st.upsertSession({ ...sess('empty'), keptNews: 'nonsense' as never });
    st.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardKeptNews('ragged')).toEqual([{ cardId: 'w1', name: 'T-1', untold: 'Merged.' }]);
    expect(b.listSessions().find((s) => s.id === 'empty')).not.toHaveProperty('keptNews');
  });
});

describe('a finished worker session that sleeps (issue 2377)', () => {
  it('is still asleep after a restart, with what waits for it; an older file has none, and a ragged one is awake', () => {
    const st = makeStore(file);
    st.load();
    const sleep = { at: 'T', mail: [{ id: 'm', text: 'x', from: { id: 'l', name: 'PM', starter: true as const } }], failed: { why: 'limit' as const, until: 5 } };
    for (const id of ['w', 'woken', 'old']) st.upsertSession(sess(id));
    expect(st.setCardSleep('w', sleep)).toBe(true);
    st.setCardSleep('woken', sleep);
    st.setCardSleep('woken', undefined);
    expect(st.setCardSleep('nobody', sleep)).toBe(false);
    st.upsertSession({ ...sess('ragged'), sleep: 'yes' as never });
    st.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardSleep('w')).toEqual(sleep);
    for (const id of ['woken', 'old', 'ragged']) expect(b.cardSleep(id)).toBeUndefined();
    // a copy: changing what was read changes nothing
    b.cardSleep('w')!.mail = [];
    expect(b.cardSleep('w')).toEqual(sleep);
  });
});

it('the schedules a worker session set itself are kept with its card, and with no other one (issue 2377)', () => {
  const st = makeStore(file);
  st.load();
  st.upsertSession({ ...sess('w'), startedBy: { cardId: 'pm', name: 'PM', at: 'T' } });
  st.upsertSession(sess('mine'));
  st.setCardSchedules('w', [{ id: 'a', until: 5 }]);
  st.setCardSchedules('mine', [{ id: 'a' }]);
  st.setCardSchedules('nobody', [{ id: 'a' }]);
  st.save();
  const b = makeStore(file);
  b.load();
  expect(b.cardSchedules('w')).toEqual([{ id: 'a', until: 5 }]);
  expect(b.cardSchedules('mine')).toBeUndefined();
  b.setCardSchedules('w', []);
  expect(b.cardSchedules('w')).toEqual([]);
  expect(b.listSessions().find((s) => s.id === 'w')).not.toHaveProperty('schedules');
});

describe('the sticky note on a card (#1544)', () => {
  const note = { text: 'Waiting on Tanner', by: 'user' as const, at: '2026-11-06T14:18:00.000Z' };

  it('has none until one is set, and none for a card that does not exist', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    expect(st.cardNote('one')).toBeUndefined();
    expect(st.cardNote('nope')).toBeUndefined();
  });

  it('sets, replaces and deletes, answering what it now holds', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    expect(st.setCardNote('one', note)).toEqual(note);
    expect(st.setCardNote('one', { ...note, text: 'Need a PR review' })?.text).toBe('Need a PR review');
    expect(st.setCardNote('one', undefined)).toBeUndefined();
    expect('note' in st.listSessions()[0]).toBe(false);
  });

  it('refuses an unknown card', () => {
    const st = makeStore(file);
    st.load();
    expect(st.setCardNote('ghost', note)).toBeUndefined();
  });

  it('survives quit -> relaunch', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one'));
    a.setCardNote('one', note);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardNote('one')).toEqual(note);
  });

  it('is kept when the card is rewritten by a spread-then-override upsert (a resume)', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.setCardNote('one', note);
    const prior = st.listSessions()[0];
    st.upsertSession({ ...prior, nativeSessionId: 'new-conversation' });
    expect(st.cardNote('one')).toEqual(note);
  });

  it('cleans a hand-edited note on load, and drops one with no usable text', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession({ ...sess('one'), note: { ...note, text: ` two${String.fromCharCode(10)}lines ` } });
    a.upsertSession({ ...sess('two'), note: { ...note, text: '   ' } });
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardNote('one')?.text).toBe('two lines');
    expect(b.cardNote('two')).toBeUndefined();
  });

  it('hands out copies', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.setCardNote('one', note);
    st.cardNote('one')!.text = 'mutated';
    expect(st.cardNote('one')?.text).toBe(note.text);
  });
});

describe('accept messages from other sessions automatically (P2-E11-05, §5.4)', () => {
  it('is OFF for a card nobody has touched, and for a card that does not exist', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    expect(st.cardAcceptsSiblings('one')).toBe(false);
    expect(st.cardAcceptsSiblings('nope')).toBe(false);
  });

  it('switches on and off, answering what it now holds', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    expect(st.setCardAcceptsSiblings('one', true)).toBe(true);
    expect(st.cardAcceptsSiblings('one')).toBe(true);
    expect(st.setCardAcceptsSiblings('one', false)).toBe(false);
    expect(st.cardAcceptsSiblings('one')).toBe(false);
  });

  it('OFF deletes the field rather than storing false — an untouched workspace carries nothing', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.setCardAcceptsSiblings('one', true);
    st.setCardAcceptsSiblings('one', false);
    expect('acceptFromSiblings' in st.listSessions()[0]).toBe(false);
  });

  it('refuses an unknown card, answering false', () => {
    const st = makeStore(file);
    st.load();
    expect(st.setCardAcceptsSiblings('ghost', true)).toBe(false);
    expect(st.cardAcceptsSiblings('ghost')).toBe(false);
  });

  it('survives quit -> relaunch, so a deliberate pipeline survives a restart', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one'));
    a.setCardAcceptsSiblings('one', true);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardAcceptsSiblings('one')).toBe(true);
  });

  it('a hand-edited truthy value that is not `true` is OFF — a safety gate does not open on "yes"', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession({ ...sess('one'), acceptFromSiblings: 'yes' as unknown as boolean });
    expect(st.cardAcceptsSiblings('one')).toBe(false);
  });

  it('is kept when the card record is rewritten by a spread-then-override upsert', () => {
    // `sessions:create` rewrites the card on every start with `{...prior, …}`.
    // A field that record did not carry forward would silently switch a user's
    // pipeline off on the next resume.
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.setCardAcceptsSiblings('one', true);
    const prior = st.listSessions()[0];
    st.upsertSession({ ...prior, suspendedAt: 'later' });
    expect(st.cardAcceptsSiblings('one')).toBe(true);
  });
});

describe('per-session sounds (P2-E14-05a, §5.11)', () => {
  it('gives the first cards different cues without anyone configuring one', () => {
    // the done-when — "two sessions ring distinguishably" — before any UI
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.upsertSession(sess('two'));
    st.upsertSession(sess('three'));
    const ids = ['one', 'two', 'three'].map((id) => st.cardSound(id).id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(SOUND_IDS).toContain(id);
  });

  it('an auto cue is not pinned, and a chosen one is', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    expect(st.cardSound('one').pinned).toBe(false);
    st.setCardSound('one', 'bell');
    expect(st.cardSound('one')).toEqual({ id: 'bell', pinned: true });
  });

  it('a pinned cue survives quit -> relaunch', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one'));
    a.setCardSound('one', 'knock');
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardSound('one')).toEqual({ id: 'knock', pinned: true });
  });

  it('null hands the card back to auto', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.setCardSound('one', 'knock');
    st.setCardSound('one', null);
    expect(st.cardSound('one').pinned).toBe(false);
  });

  it('a cue this build cannot play is refused rather than stored', () => {
    // a hand-edited file or a newer renderer must not leave a name behind that
    // resolves to nothing
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.setCardSound('one', 'airhorn');
    expect(st.cardSound('one').pinned).toBe(false);
  });

  it('setting a cue on a card that is not there is a no-op, not a throw', () => {
    const st = makeStore(file);
    st.load();
    expect(() => st.setCardSound('ghost', 'bell')).not.toThrow();
    expect(st.listSessions()).toEqual([]);
  });

  it('an unknown card still gets a cue — silence is the wrong failure', () => {
    const st = makeStore(file);
    st.load();
    expect(SOUND_IDS).toContain(st.cardSound('ghost').id);
    expect(st.cardSound('ghost').pinned).toBe(false);
  });

  it('a pinned cue does not move when the card ahead of it is closed', () => {
    // the stated cost of assigning by position, and the reason pinning exists
    const st = makeStore(file);
    st.load();
    st.upsertSession(sess('one'));
    st.upsertSession(sess('two'));
    st.setCardSound('two', 'ping');
    st.removeSession('one');
    expect(st.cardSound('two')).toEqual({ id: 'ping', pinned: true });
  });
});

describe('update prefs (P2-E19-03)', () => {
  it('defaults to auto-check ON with nothing skipped', () => {
    const st = makeStore(file);
    st.load();
    expect(st.getUpdatePrefs()).toEqual({ autoCheck: true });
  });

  it('round-trips through the file, and merge-patches like the other prefs', () => {
    const a = makeStore(file);
    a.load();
    a.setUpdatePrefs({ skippedVersion: '0.2.0' });
    a.setUpdatePrefs({ lastCheck: '2026-08-05T10:00:00.000Z' }); // main's own bookkeeping
    a.setUpdatePrefs({ autoCheck: false }); // the About-panel toggle's only shape
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getUpdatePrefs()).toEqual({
      autoCheck: false,
      skippedVersion: '0.2.0',
      lastCheck: '2026-08-05T10:00:00.000Z',
    });
  });

  it('reads a hand-edited or hostile file tolerantly', () => {
    // A `skippedVersion` of null must not become the string "null" and
    // suppress a release nobody skipped.
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, updates: { autoCheck: 'yes', skippedVersion: null, lastCheck: 7 } })
    );
    const st = makeStore(file);
    st.load();
    expect(st.getUpdatePrefs()).toEqual({ autoCheck: true });
  });

  it('the beta channel (#1380): off by default, on only for a literal true, off written as absent', () => {
    const a = makeStore(file);
    a.load();
    expect(a.getUpdatePrefs().betaChannel).toBeUndefined();
    a.setUpdatePrefs({ betaChannel: true });
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getUpdatePrefs()).toEqual({ autoCheck: true, betaChannel: true });
    b.setUpdatePrefs({ betaChannel: false });
    expect(b.getUpdatePrefs()).toEqual({ autoCheck: true });
    // a hand-edit is never an opt-in
    for (const bad of ['true', 1, 'yes', null]) {
      fs.writeFileSync(file, JSON.stringify({ version: 1, updates: { betaChannel: bad } }));
      const c = makeStore(file);
      c.load();
      expect(c.getUpdatePrefs().betaChannel, String(bad)).toBeUndefined();
    }
  });

  it('a file written before this feature existed simply gets the defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sessions: [], autoTrust: false }));
    const st = makeStore(file);
    st.load();
    expect(st.getUpdatePrefs()).toEqual({ autoCheck: true });
    expect(st.snapshot().autoTrust).toBe(false); // …and nothing else moved
    // auto labels default ON for a file that predates them (P2-E7-06): the
    // feature is what the setting is for, and off is the exception
    expect(st.getAutoLabels()).toBe(true);
  });

  it('the auto-label switch survives a reload (P2-E7-06)', () => {
    const a = makeStore(file);
    a.load();
    expect(a.getAutoLabels()).toBe(true);
    a.setAutoLabels(false);
    a.save();

    const b = makeStore(file);
    b.load();
    expect(b.getAutoLabels()).toBe(false);
  });

  it('AI labels default ON, and only an explicit false turns them off (#883)', () => {
    // ⚠️ THIS ASSERTION WAS THE EXACT OPPOSITE UNTIL #883, and it is flipped
    // rather than relaxed. #758 shipped the feature opt-in, reasoning that
    // anything spending the owner's subscription should be switched on by hand;
    // having used it in v0.8.92 he asked for the reverse. So absent now means
    // ON — including for a workspace file written before the feature existed.
    const st = makeStore(file);
    st.load();
    expect(st.getAiLabels()).toBe(true);

    // The `!== false` shape: junk is not a choice, so it lands on the default
    // like every other pref in this file rather than silently disabling.
    for (const junk of ['false', 0, {}, null]) {
      fs.writeFileSync(file, JSON.stringify({ version: 1, aiLabels: junk }));
      const s = makeStore(file);
      s.load();
      expect(s.getAiLabels(), `aiLabels: ${JSON.stringify(junk)}`).toBe(true);
    }

    // …and an explicit `false` IS a choice, and is honoured.
    fs.writeFileSync(file, JSON.stringify({ version: 1, aiLabels: false }));
    const off = makeStore(file);
    off.load();
    expect(off.getAiLabels()).toBe(false);
  });

  it('detailed performance capture defaults OFF, and only an explicit true turns it on (#923)', () => {
    // The `=== true` shape, and the strict direction is the point. E21 exists
    // because every performance number we hold was measured on the wrong
    // machine; tier 2 instruments the keystroke path itself, so a corrupt file
    // that silently switched it on would be a file that quietly changed the
    // measurement. Junk lands OFF.
    const st = makeStore(file);
    st.load();
    expect(st.getPerfCapture()).toBe(false);

    for (const junk of ['true', 1, {}, null, 'yes']) {
      fs.writeFileSync(file, JSON.stringify({ version: 1, perfCapture: junk }));
      const s = makeStore(file);
      s.load();
      expect(s.getPerfCapture(), `perfCapture: ${JSON.stringify(junk)}`).toBe(false);
    }

    // …and an explicit `true` IS a choice, and is honoured.
    fs.writeFileSync(file, JSON.stringify({ version: 1, perfCapture: true }));
    const on = makeStore(file);
    on.load();
    expect(on.getPerfCapture()).toBe(true);
  });

  it('the task label size defaults to full and rejects anything else (#877)', () => {
    // NOT the `!== false` shape the switch above uses, because this is not a
    // boolean: it is a closed vocabulary, so the load path resolves anything
    // outside it to the default. That direction is deliberate — the default
    // shows MORE, so a corrupt file loses nobody's labels.
    const st = makeStore(file);
    st.load();
    expect(st.getTaskLabelSize()).toBe('full');

    for (const junk of ['FULL', 'tiny', '', 3, true, null, {}]) {
      fs.writeFileSync(file, JSON.stringify({ version: 1, taskLabelSize: junk }));
      const s = makeStore(file);
      s.load();
      expect(s.getTaskLabelSize(), `taskLabelSize: ${JSON.stringify(junk)}`).toBe('full');
    }

    // …and a real member of the vocabulary IS honoured.
    fs.writeFileSync(file, JSON.stringify({ version: 1, taskLabelSize: 'compact' }));
    const compact = makeStore(file);
    compact.load();
    expect(compact.getTaskLabelSize()).toBe('compact');
  });

  it('the task label size survives a reload (#877)', () => {
    const a = makeStore(file);
    a.load();
    a.setTaskLabelSize('medium');
    a.save();

    const b = makeStore(file);
    b.load();
    expect(b.getTaskLabelSize()).toBe('medium');
  });

  it('the AI-label switch survives a reload once it is turned on (#758)', () => {
    const a = makeStore(file);
    a.load();
    a.setAiLabels(true);
    a.save();

    const b = makeStore(file);
    b.load();
    expect(b.getAiLabels()).toBe(true);
    // and off again, so the owner can stop the spending as easily as they
    // started it
    b.setAiLabels(false);
    b.save();
    const c = makeStore(file);
    c.load();
    expect(c.getAiLabels()).toBe(false);
  });

  it('a card remembers who set its label (P2-E7-06)', () => {
    // `labelSource` is what makes "typing pins it forever" survive a restart.
    const a = makeStore(file);
    a.load();
    a.upsertSession({ ...sess('a'), taskLabel: 'mine', labelSource: 'user' });
    a.save();

    const b = makeStore(file);
    b.load();
    expect(b.listSessions()[0].labelSource).toBe('user');
    expect(b.listSessions()[0].taskLabel).toBe('mine');
  });

  it('two stores do not share the defaults object', () => {
    const a = makeStore(file);
    a.load();
    a.setUpdatePrefs({ skippedVersion: '9.9.9' });
    const b = makeStore(path.join(dir, 'other.json'));
    b.load();
    expect(b.getUpdatePrefs()).toEqual({ autoCheck: true });
  });
});

describe('service-health prefs (P2-E14-07)', () => {
  it('defaults to polling ON', () => {
    const st = makeStore(file);
    st.load();
    expect(st.getServiceHealthPrefs()).toEqual({ poll: true });
  });

  it('round-trips the About-panel toggle through the file', () => {
    const a = makeStore(file);
    a.load();
    a.setServiceHealthPrefs({ poll: false });
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getServiceHealthPrefs()).toEqual({ poll: false });
  });

  it('a mangled value leaves the feature working rather than silently off', () => {
    // the claim `sanitizeHealth` makes about itself: an unusable pref must not
    // be the way this quietly stops running
    fs.writeFileSync(file, JSON.stringify({ version: 1, health: { poll: 'nope' } }));
    const st = makeStore(file);
    st.load();
    expect(st.getServiceHealthPrefs()).toEqual({ poll: true });
  });

  it('a file written before this feature existed simply gets the default', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sessions: [], autoTrust: false }));
    const st = makeStore(file);
    st.load();
    expect(st.getServiceHealthPrefs()).toEqual({ poll: true });
    expect(st.snapshot().autoTrust).toBe(false); // …and nothing else moved
  });

  it('two stores do not share the defaults object', () => {
    const a = makeStore(file);
    a.load();
    a.setServiceHealthPrefs({ poll: false });
    const b = makeStore(path.join(dir, 'health-other.json'));
    b.load();
    expect(b.getServiceHealthPrefs()).toEqual({ poll: true });
  });
});

describe('phone-push prefs (P2-E14-06)', () => {
  it('defaults to both channels OFF — the app is fully functional unconfigured', () => {
    const st = makeStore(file);
    st.load();
    expect(st.getPushPrefs()).toEqual({ push: false, service: 'ntfy', webhook: false });
  });

  it('round-trips the switches and the server through the file', () => {
    const a = makeStore(file);
    a.load();
    a.setPushPrefs({ push: true, service: 'pushover' });
    a.setPushPrefs({ ntfyServer: 'https://ntfy.example.test' }); // merge-patch
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getPushPrefs()).toEqual({
      push: true,
      service: 'pushover',
      webhook: false,
      ntfyServer: 'https://ntfy.example.test',
    });
  });

  // The §5.29 claim, asserted against the BYTES. This shape has nowhere to put
  // a credential, and this test is what keeps it that way.
  it('cannot persist a credential, however it is handed one', () => {
    const st = makeStore(file);
    st.load();
    st.setPushPrefs({
      push: true,
      // a caller (or a hand-edited file) trying to sneak one through
      topic: 'topic-9f3a-SECRET',
      token: 'app-token',
    } as unknown as Parameters<typeof st.setPushPrefs>[0]);
    st.save();
    const bytes = fs.readFileSync(file, 'utf8');
    expect(bytes).not.toContain('topic-9f3a-SECRET');
    expect(bytes).not.toContain('app-token');
    expect(st.getPushPrefs()).toEqual({ push: true, service: 'ntfy', webhook: false });
  });

  it('a mangled value leaves the channels OFF rather than sending something', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({ version: 1, push: { push: 'yes', webhook: 1, service: 'telegram' } })
    );
    const st = makeStore(file);
    st.load();
    expect(st.getPushPrefs()).toEqual({ push: false, service: 'ntfy', webhook: false });
  });

  it('a file written before this feature existed simply gets the defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ version: 1, sessions: [], autoTrust: false }));
    const st = makeStore(file);
    st.load();
    expect(st.getPushPrefs()).toEqual({ push: false, service: 'ntfy', webhook: false });
    expect(st.snapshot().autoTrust).toBe(false);
  });

  it('two stores do not share the defaults object', () => {
    const a = makeStore(file);
    a.load();
    a.setPushPrefs({ push: true });
    const b = makeStore(path.join(dir, 'push-other.json'));
    b.load();
    expect(b.getPushPrefs().push).toBe(false);
  });
});

describe('ui blob (P2-E12-08 focus/view-tab state)', () => {
  it('round-trips opaque ui state', () => {
    const a = makeStore(file);
    a.load();
    a.setUi({ focusedCardId: 'c1', 'viewTab.c1': 'terminal', autonomy: 'plan' });
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getUi()).toEqual({ focusedCardId: 'c1', 'viewTab.c1': 'terminal', autonomy: 'plan' });
  });
});

/** A logger that keeps only what was warned about, for the assertions below. */
type Line = { msg: string; fields?: Record<string, unknown> };
const fakeLogger = (warns: Line[]): Logger => {
  const l: Logger = {
    debug: () => {},
    info: () => {},
    warn: (msg, fields) => warns.push({ msg, fields }),
    error: () => {},
    child: () => l,
  };
  return l;
};

describe('a failed save is audible (#165)', () => {
  it('a write that throws still fails open — but says so, naming the file and the cause', () => {
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    st.load();
    st.upsertSession(sess('a', 0));

    const boom = new Error('EPERM: operation not permitted, rename');
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw boom;
    });
    try {
      // fail-open holds: a doomed save must never propagate into the caller,
      // which on the quit path is an Electron `close` handler (#86)
      expect(() => st.save()).not.toThrow();
    } finally {
      spy.mockRestore();
    }

    expect(warns).toHaveLength(1);
    expect(warns[0].msg).toMatch(/workspace save failed/);
    expect(warns[0].fields).toMatchObject({ file, error: stringContaining('EPERM') });
  });

  it('a save that works stays silent', () => {
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    st.load();
    st.upsertSession(sess('a', 0));
    st.save();
    expect(warns).toEqual([]);
    expect(makeStore(file).load().sessions.map((x) => x.id)).toEqual(['a']);
  });
});

// #165 made a failed write audible in the LOG. This is the other half: it was
// still invisible in the app, which is the same silent-loss shape #168 fixed
// for read-only mode — the layout on disk quietly stops keeping up with the one
// on screen, and the next launch restores a stale workspace with no hint why.
//
// The three things this design is: a THRESHOLD (one EBUSY blip is not news),
// a RETRY (the only thing that can still save the run's work, and the only
// thing that can notice the disk recovering), and RECOVERY (the notice has to
// come down, which #168's never had to).
describe('saving that keeps failing is said on screen (#207)', () => {
  /** Mirrors `SAVE_FAILURES_BEFORE_NOTICE`, deliberately not exported. */
  const BEFORE_NOTICE = 3;
  /** Mirrors `SAVE_RETRY_MS`; the schedule doubles from here. */
  const RETRY_MS = 1000;
  /** Mirrors `MAX_SAVE_RETRY_MS` — where that doubling stops. */
  const MAX_RETRY_MS = 10_000;

  type Level = 'warn' | 'info';
  type Said = { level: Level; msg: string; fields?: Record<string, unknown> };
  /** `fakeLogger`, but it keeps the good news too — recovery is an info line. */
  const recordingLogger = (said: Said[]): Logger => {
    const at =
      (level: Level) =>
      (msg: string, fields?: Record<string, unknown>): void => {
        said.push({ level, msg, fields });
      };
    const l: Logger = {
      debug: () => {},
      info: at('info'),
      warn: at('warn'),
      error: () => {},
      child: () => l,
    };
    return l;
  };

  /** Break the rename that finishes every save — the real Windows failure
   *  (a scanner or an indexer holding the file for a moment). */
  const failSaves = () =>
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' });
    });

  /** A store wired to a listener, with everything the assertions need. */
  function failingStore(): {
    st: WorkspaceStore;
    said: Said[];
    pushed: Array<{ failing: boolean; file: string }>;
  } {
    const said: Said[] = [];
    const pushed: Array<{ failing: boolean; file: string }> = [];
    const st = makeStore(file, recordingLogger(said), (s) => pushed.push({ ...s }));
    st.load();
    st.upsertSession(sess('a', 0));
    return { st, said, pushed };
  }

  it('save() says whether the write landed (#1664: the quit logs it)', () => {
    const { st } = failingStore();
    expect(st.save()).toBe(true);
    const spy = failSaves();
    try {
      expect(st.save()).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('one failure is not news — nothing is pushed and no notice is raised', () => {
    // A backup agent or an indexer touching workspace.json for a moment is an
    // ordinary event; a banner for it is noise, and noise is how a warning
    // stops being read.
    const { st, said, pushed } = failingStore();
    const spy = failSaves();
    try {
      st.save();
    } finally {
      spy.mockRestore();
    }
    expect(pushed).toEqual([]);
    expect(st.saveState()).toEqual({ failing: false, file });
    // #165's line is still said, first time, unchanged
    expect(said.filter((s) => s.level === 'warn')).toHaveLength(1);
    expect(said[0].msg).toMatch(/workspace save failed/);
  });

  it('three in a row raises it — once — naming the file the user has to go look at', () => {
    const { st, said, pushed } = failingStore();
    const spy = failSaves();
    try {
      for (let i = 0; i < BEFORE_NOTICE + 2; i++) st.save();
    } finally {
      spy.mockRestore();
    }
    // pushed exactly once, on the transition, not once per failure
    expect(pushed).toEqual([{ failing: true, file }]);
    expect(st.saveState()).toEqual({ failing: true, file });
    // and the log did not repeat #165's line five times: the first failure,
    // then the one that put it on screen
    const warns = said.filter((s) => s.level === 'warn');
    expect(warns).toHaveLength(2);
    expect(warns[1].msg).toMatch(/keeps failing/);
    expect(warns[1].fields).toMatchObject({ attempts: BEFORE_NOTICE, file });
  });

  it('retries on its own, backing off, with nothing else touching the store', () => {
    // Without this a run that goes quiet after one failed save sits unsaved
    // until the user happens to change something else — which may be never.
    vi.useFakeTimers();
    const { st, pushed } = failingStore();
    const spy = failSaves();
    try {
      st.save(); // failure 1 — retry armed at RETRY_MS
      vi.advanceTimersByTime(RETRY_MS - 1);
      expect(pushed).toEqual([]);
      vi.advanceTimersByTime(1); // failure 2 — next retry at 2x
      expect(pushed).toEqual([]);
      vi.advanceTimersByTime(2 * RETRY_MS - 1);
      expect(pushed).toEqual([]); // to the millisecond: still two failures
      vi.advanceTimersByTime(1); // failure 3 — the threshold
      expect(pushed).toEqual([{ failing: true, file }]);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('stops backing off at the cap, so a fixed disk is noticed within seconds', () => {
    // Without the ceiling the delays keep doubling — 16s, 32s, a minute — and a
    // user who frees up space sits under a stale banner long after the problem
    // is gone. Deleting the `Math.min` used to leave every other test green.
    vi.useFakeTimers();
    const { st, pushed } = failingStore();
    const spy = failSaves();
    try {
      st.save(); // failure 1; the schedule from here is 1s, 2s, 4s, 8s, 10s, 10s…
      for (const ms of [1000, 2000, 4000, 8000]) vi.advanceTimersByTime(ms);
      spy.mockRestore(); // failure 5 has been and gone; the next retry is the capped one
      vi.advanceTimersByTime(MAX_RETRY_MS - 1);
      expect(pushed).toEqual([{ failing: true, file }]); // not yet — still waiting
      vi.advanceTimersByTime(1);
      expect(pushed).toEqual([
        { failing: true, file },
        { failing: false, file },
      ]);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('a re-load drops a pending retry along with the streak', () => {
    vi.useFakeTimers();
    const { st, pushed } = failingStore();
    const spy = failSaves();
    try {
      for (let i = 0; i < BEFORE_NOTICE; i++) st.save();
      expect(st.saveState().failing).toBe(true);
      st.load(); // a fresh file: nothing from the last one carries over
      expect(st.saveState().failing).toBe(false);
      expect(pushed).toEqual([
        { failing: true, file },
        { failing: false, file },
      ]);
      // and no retry survived it — the writes would still fail if one fired
      vi.advanceTimersByTime(60_000);
      expect(pushed).toHaveLength(2);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('takes the notice back down when saving works again, and says so', () => {
    // The half #168 never needed. A notice that outlives its condition teaches
    // people to ignore notices.
    vi.useFakeTimers();
    const { st, said, pushed } = failingStore();
    const spy = failSaves();
    try {
      for (let i = 0; i < BEFORE_NOTICE; i++) st.save();
      expect(st.saveState().failing).toBe(true);
      spy.mockRestore();
      // the disk relents; the store's OWN retry is what finds out
      vi.advanceTimersByTime(4 * RETRY_MS);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
    expect(pushed).toEqual([
      { failing: true, file },
      { failing: false, file },
    ]);
    expect(st.saveState()).toEqual({ failing: false, file });
    // and the run's work is actually on disk, which is the point of retrying
    expect(makeStore(file).load().sessions.map((x) => x.id)).toEqual(['a']);
    const recovered = said.find((s) => s.msg.includes('recovered'));
    expect(recovered?.level).toBe('info');
    expect(recovered?.fields).toMatchObject({ attempts: BEFORE_NOTICE });
  });

  it('starts counting again from scratch after a recovery', () => {
    // "three failures ever" would put a banner up over three unrelated blips
    // spread across an afternoon. It is three IN A ROW.
    const { st, pushed } = failingStore();
    for (let i = 0; i < BEFORE_NOTICE - 1; i++) {
      const spy = failSaves();
      try {
        st.save();
      } finally {
        spy.mockRestore();
      }
      st.save(); // works — the streak is over
    }
    expect(pushed).toEqual([]);
    expect(st.saveState().failing).toBe(false);
  });

  it('a listener that throws costs the save nothing (P6)', () => {
    // The notice must never become the failure it is reporting.
    const st = makeStore(file, undefined, () => {
      throw new Error('the renderer went away mid-push');
    });
    st.load();
    st.upsertSession(sess('a', 0));
    const spy = failSaves();
    try {
      for (let i = 0; i < BEFORE_NOTICE; i++) expect(() => st.save()).not.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(st.saveState().failing).toBe(true);
    expect(() => st.save()).not.toThrow(); // and recovery pushes through it too
    expect(st.saveState().failing).toBe(false);
  });

  it('a read-only workspace never raises it — it attempts no writes at all', () => {
    // #168's banner already owns that case, and a second one behind it would
    // be a notice for a failure that cannot happen.
    fs.writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION + 1, sessions: [] }));
    const pushed: unknown[] = [];
    const st = makeStore(file, undefined, (s) => pushed.push(s));
    st.load();
    expect(st.isReadOnly()).toBe(true);
    for (let i = 0; i < BEFORE_NOTICE + 2; i++) st.save();
    expect(pushed).toEqual([]);
    expect(st.saveState().failing).toBe(false);
  });

  it('a save HELD BACK for a post-mortem rescue is not a failed save', () => {
    // #352's deferral is bounded, self-resolving, and ends in a save that
    // works. Counting it would flash "saving is failing" at a user whose saving
    // is about to be fine — and the deferral already logs its own line.
    fs.writeFileSync(file, '{half a workspace');
    const pushed: unknown[] = [];
    const st = makeStore(file, undefined, (s) => pushed.push(s));
    const copy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw Object.assign(new Error('EPERM: copyFileSync refused'), { code: 'EPERM' });
    });
    try {
      st.load(); // the set-aside failed, so the first saves are held back
      st.upsertSession(sess('a', 0));
      for (let i = 0; i < BEFORE_NOTICE; i++) st.save();
    } finally {
      copy.mockRestore();
    }
    expect(pushed).toEqual([]);
    expect(st.saveState().failing).toBe(false);
  });
});

// A hand-edited or half-written file can hold a group with no name. The reader
// gives it one, so a product made from it (issue 2260) has a name to show; the
// file stays as it is (issue 2257).
describe('a blank group name is read as a placeholder (#327)', () => {
  const write = (groups: unknown[], sessions: PersistedSession[] = []): void =>
    fs.writeFileSync(file, JSON.stringify({ version: 1, sessions, groups, window: null }));
  const read = (warns: Line[] = []) => {
    const st = makeStore(file, fakeLogger(warns));
    st.load();
    return st;
  };
  const groupsOf = (st: WorkspaceStore) => storedGroupsOf(st.snapshot().groups);

  it('an empty name becomes a placeholder — the group and its members survive', () => {
    write(
      [{ id: 'g1', name: '', color: '#4a90d9', notifyScope: 'muted' }],
      [{ ...sess('a'), groupId: 'g1' }]
    );
    const st = read();
    expect(groupsOf(st)).toEqual([
      { id: 'g1', name: 'Untitled group', color: '#4a90d9', notifyScope: 'muted' },
    ]);
    expect(st.listSessions()[0].groupId).toBe('g1');
  });

  it('a whitespace-only name counts as blank — it renders just as empty', () => {
    write([{ id: 'g1', name: ' \t\n ', color: '#4a90d9' }]);
    expect(groupsOf(read())[0].name).toBe(PLACEHOLDER_GROUP_NAME);
  });

  it('a name that renders is left exactly as written, padding and all', () => {
    write([
      { id: 'g1', name: 'IT', color: '#4a90d9' },
      { id: 'g2', name: '  Dev  ', color: '#8f6fd8' },
    ]);
    const warns: Line[] = [];
    expect(groupsOf(read(warns)).map((g) => g.name)).toEqual(['IT', '  Dev  ']);
    expect(warns).toEqual([]);
  });

  it('a structurally broken group is still left out — a placeholder is for recoverable fields', () => {
    write([{ id: 'g1', name: 42, color: '#4a90d9' }, { id: 'g2', color: '#8f6fd8' }]);
    expect(groupsOf(read())).toEqual([]);
  });
});

// Every one of these repairs used to happen in silence — the whole-file one
// most loudly of all: `void err;` threw away the parse error, the fact, and the
// path the corpse went to, and the user got "my workspace is suddenly empty"
// with nothing written anywhere to explain it. Nothing is surfaced in the UI
// (that posture question is #207); the log line IS the diagnosis, so it has to
// name what was lost and why.
describe('load-time repairs are audible (#344)', () => {
  const write = (content: unknown): void =>
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  /** Load `file` with a capturing logger and hand back what it warned about. */
  const loadWarns = (): Line[] => {
    const warns: Line[] = [];
    makeStore(file, fakeLogger(warns)).load();
    return warns;
  };

  describe('the whole file is unreadable', () => {
    it('says so, naming the cause and where the bad file went', () => {
      write('{not json!!');
      const warns = loadWarns();

      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/workspace file could not be read/i);
      // the WHY: whatever JSON.parse objected to, verbatim
      expect(warns[0].fields).toMatchObject({
        file,
        error: stringContaining('JSON'),
        // a timestamped name since #349, and the line names the exact one
        setAside: stringMatching(/\.corrupt-\d{4}-\d\d-\d\dT[\d.-]+Z$/),
      });
      // followable: the path in the log is a file that is really there
      expect(fs.existsSync(String(warns[0].fields?.setAside))).toBe(true);
      expect(setAsides()).toHaveLength(1);
    });

    it('names the deliberate throw for valid JSON that is not a workspace', () => {
      write('[1,2]');
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].fields?.error).toMatch(/not a JSON object/);
    });

    it('a missing file is first launch, not a fault — silent', () => {
      expect(fs.existsSync(file)).toBe(false);
      expect(loadWarns()).toEqual([]);
    });

    it('a failed set-aside copy is reported in the same line, not swallowed', () => {
      write('{not json!!');
      const spy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
        throw new Error('EPERM: operation not permitted, copyfile');
      });
      let warns: Line[];
      try {
        warns = loadWarns();
      } finally {
        spy.mockRestore();
      }

      expect(warns).toHaveLength(1);
      expect(warns[0].fields).toMatchObject({ setAsideError: stringContaining('EPERM') });
      expect(warns[0].fields?.setAside).toBeUndefined(); // nothing was set aside to point at
    });
  });

  describe('field-level repairs', () => {
    // #864: the remembered-monitor map is the newest thing that can rot, and it
    // rots one entry at a time. Losing every remembered monitor because one key
    // went bad would be a worse trade than saying so — so the drop is partial,
    // and it is still audible.
    it('a rotten remembered-monitor entry is named, and the rest of the map survives', () => {
      write({
        version: 1,
        sessions: [],
        window: {
          bounds: { x: 10, y: 20, width: 1200, height: 800 },
          isMaximized: false,
          displayFingerprint: 'fp',
          arrangements: {
            good: { bounds: { x: 10, y: 20, width: 1200, height: 800 }, isMaximized: false },
            rotten: { bounds: { x: 0, y: 0, width: NaN, height: 10 }, isMaximized: false },
          },
        },
      });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].fields).toMatchObject({ unusable: ['arrangements'] });
    });

    it('dropped session entries are counted', () => {
      write({ version: 1, sessions: [sess('ok'), { id: 42 }, 'x'] });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/session entries .* were unusable/);
      expect(warns[0].fields).toMatchObject({ file, dropped: 2, kept: 1 });
    });

    it('a list that is not a list loses everything in it — and says which list', () => {
      write({ version: 1, sessions: { a: 1 } });
      expect(loadWarns().map((w) => w.msg)).toEqual([stringMatching(/^the session list .* was not a list/)]);
    });

    it('an ignored window rect says so, and which field was unusable', () => {
      write({
        version: 1,
        window: { bounds: { x: 0, y: 0, width: 10, height: 10 }, displayFingerprint: 'fp' },
      });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/saved window position .* unusable — opening centred/);
      expect(warns[0].fields).toMatchObject({ file, unusable: ['bounds'] });
    });

    it('a window record with no fingerprint is ignored whole', () => {
      write({ version: 1, window: { bounds: { x: 1, y: 2, width: 800, height: 600 } } });
      expect(loadWarns()[0].fields).toMatchObject({ unusable: ['displayFingerprint'] });
    });

    // The rect survived, so the window opens exactly where it was saved: a line
    // promising a centred window would be a confidently wrong diagnosis.
    it('a repair that does NOT move the window says the smaller thing', () => {
      write({
        version: 1,
        window: {
          bounds: { x: 1, y: 2, width: 800, height: 600 },
          isMaximized: 'yes',
          displayFingerprint: 'fp',
        },
      });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/^part of the saved window state/);
      expect(warns[0].msg).not.toMatch(/centred/);
      expect(warns[0].fields).toMatchObject({ unusable: ['isMaximized'] });
    });

    it('a rescued window (bounds legitimately null) stays silent', () => {
      write({ version: 1, window: { bounds: null, isMaximized: true, displayFingerprint: 'fp' } });
      expect(loadWarns()).toEqual([]);
    });

    it('defaulted notification prefs name the keys that were thrown out', () => {
      write({ version: 1, notifications: { enabled: 'yes', quietStart: 7 } });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/notification settings .* were unusable/);
      expect(warns[0].fields).toMatchObject({ file, unusable: ['enabled', 'quietStart'] });
    });

    it('defaulted update prefs name the keys that were thrown out', () => {
      write({ version: 1, updates: { autoCheck: 'yes', skippedVersion: null, lastCheck: 7 } });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/update settings .* were unusable/);
      // `skippedVersion: null` is "nothing skipped", not a broken value
      expect(warns[0].fields).toMatchObject({ unusable: ['autoCheck', 'lastCheck'] });
    });

    it('a prefs block that is not an object is one repair, not four', () => {
      write({ version: 1, notifications: 'off', updates: 3 });
      expect(loadWarns().map((w) => w.fields?.unusable)).toEqual([['notifications'], ['updates']]);
    });

    // `typeof [] === 'object'`, so an array block would otherwise slip past the
    // block check, find no bad FIELDS, and lose every setting in silence.
    it('an array where a settings block belongs is caught, not walked', () => {
      write({ version: 1, notifications: [], updates: [], window: [] });
      expect(loadWarns().map((w) => w.fields?.unusable)).toEqual([
        ['window'],
        ['notifications'],
        ['updates'],
      ]);
    });

    it('a mangled provider-status pref says polling stayed on', () => {
      write({ version: 1, health: { poll: 'nope' } });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/provider-status setting .* was unusable/);
      expect(warns[0].fields).toMatchObject({ unusable: ['poll'] });
    });

    it('a non-boolean auto-trust says it stayed on', () => {
      write({ version: 1, autoTrust: 'sure' });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/auto-trust .* leaving it on/);
    });

    it('a non-boolean auto-label setting says it stayed on too (P2-E7-06)', () => {
      write({ version: 1, autoLabels: 'sure' });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/auto-label .* leaving it on/);
    });

    it('a non-boolean AI-label setting says it stayed ON (#883)', () => {
      // Flipped with the default: junk is not a choice either way, so it lands
      // on the default like every other repair note in this block. Until #883
      // this said "off", for the opt-in reasoning the owner has since reversed.
      write({ version: 1, aiLabels: 'yes please' });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/AI-label .* leaving it on/);
    });

    it('a non-boolean performance-capture setting says it stayed OFF (#923)', () => {
      // The one repair note in this block whose sentence ends the other way,
      // because the pref defaults off. The user has to be told the capture is
      // NOT running — a silent off is how someone works a whole day on the
      // laptop and then finds the file empty.
      write({ version: 1, perfCapture: 'on please' });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/performance capture .* leaving it off/);
    });
  });

  // A file from the FUTURE is not damaged — this build just cannot read all of
  // it, and never writes it back. "those cards do not come back" would be a lie
  // about a file that still has them, and it would bury the one line that
  // explains the whole situation.
  it('a file from a newer version reports only that — its unread fields are not "repairs"', () => {
    write({
      version: CURRENT_VERSION + 1,
      sessions: [sess('a'), { shapeThisBuildCannotRead: true }],
      notifications: { enabled: 'sometimes' },
    });
    const warns = loadWarns();
    expect(warns).toHaveLength(1);
    expect(warns[0].msg).toMatch(/newer version/i);
  });

  // #873: the Terminal tab and the ⋯ transport switch are gone, so a card that
  // stored `transport: 'pty'` would spawn a CLI with no surface anywhere in the
  // app that could show it — running where nobody can see it.
  describe('v1 -> v2: the removed Terminal transport (#873)', () => {
    it('clears a stored Terminal choice, keeps the others, and says how many moved', () => {
      write({
        version: 1,
        sessions: [
          { ...sess('a'), transport: 'pty' },
          { ...sess('b'), transport: 'stream' },
          sess('c'),
        ],
      });
      const warns: Line[] = [];
      const state = makeStore(file, fakeLogger(warns)).load();

      // CLEARED rather than rewritten to 'stream'. Absent means "never chose",
      // which is exactly what is true once the control that did the choosing is
      // gone — so the card follows DEFAULT_SESSION_TRANSPORT *and* still
      // honours a SWITCHBOARD_TRANSPORT override. Pinning 'stream' would
      // dead-end the one route PTY has left, which E18-16 needs kept open.
      expect('transport' in state.sessions.find((s) => s.id === 'a')!).toBe(false);
      // an explicit Direct choice is not touched — only 'pty' is lifted
      expect(state.sessions.find((s) => s.id === 'b')?.transport).toBe('stream');
      // and a card that never chose stays that way
      expect('transport' in state.sessions.find((s) => s.id === 'c')!).toBe(false);

      // audible, like every other load-time repair in this file
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/removed Terminal transport/i);
      expect(warns[0].fields).toMatchObject({ sessions: 1 });
    });

    it('says nothing when no card was on the Terminal', () => {
      // the note has to be about something that HAPPENED — a line on every
      // launch would be noise, and would train the reader to skip the file
      write({ version: 1, sessions: [sess('a'), { ...sess('b'), transport: 'stream' }] });
      expect(loadWarns()).toEqual([]);
    });

    // ⚠️ THIS CASE INVERTED IN #952, AND THE INVERSION IS THE POINT.
    //
    // It used to assert SILENCE: a v2 file was already the current shape, so its
    // migration was the identity and a `'pty'` in it STAYED — hand-edited, or
    // re-persisted by a developer running `SWITCHBOARD_TRANSPORT=pty`, which
    // `sessions:create` wrote back on every spawn. Counting the INPUT would have
    // claimed a migration on every launch for ever about a card that never moved,
    // which is why the count is a DIFFERENCE across the dispatch.
    //
    // #952 deleted the transport, so that surviving `'pty'` is no longer a
    // choice this host can honour — it is a card that would refuse every dispatch
    // and ask the adapter for something that does not exist. v2 -> v3 lifts it,
    // and the line is now correct rather than false.
    //
    // The difference-based count is what let the same reporting code tell these
    // two apart without being edited.
    it('lifts a v2 file that still holds a pty card, and says so', () => {
      write({ version: 2, sessions: [{ ...sess('a'), transport: 'pty' }] });
      const warns: Line[] = [];
      const state = makeStore(file, fakeLogger(warns)).load();

      // the stored choice is CLEARED, not rewritten: absent means "never chose",
      // which is what is true once there is nothing to have chosen
      expect(state.sessions.find((s) => s.id === 'a')?.transport).toBeUndefined();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/moved off the removed Terminal transport/);
    });

    // A file from the FUTURE is read-only — this build will never write it — so
    // a "we moved your sessions" line would contradict the "changes made this
    // run will NOT be saved" note raised beside it.
    it('is silent on a file from the future, which is never written back', () => {
      write({ version: CURRENT_VERSION + 1, sessions: [{ ...sess('a'), transport: 'pty' }] });
      const warns = loadWarns();
      expect(warns).toHaveLength(1);
      expect(warns[0].msg).toMatch(/newer version/i);
      expect(warns.map((w) => w.msg).join(' ')).not.toMatch(/removed Terminal transport/i);
    });
  });

  // The whole reason the notes are collected and emitted after the load: a warn
  // raised inside the try would be caught by the corrupt-file handler, and a
  // dangling groupId would cost the user their entire workspace.
  it('a logger that throws costs nothing — no wipe, no .corrupt, no exception', () => {
    write({ version: 1, sessions: [{ ...sess('a'), groupId: 'ghost' }] });
    const angry: Logger = {
      debug: () => {},
      info: () => {},
      warn: () => {
        throw new Error('the log volume is full');
      },
      error: () => {},
      child: () => angry,
    };
    const st = makeStore(file, angry);

    let loaded: ReturnType<typeof st.load> | undefined;
    expect(() => (loaded = st.load())).not.toThrow();
    expect(loaded?.sessions.map((s) => s.id)).toEqual(['a']); // the repair still happened
    expect(setAsides()).toEqual([]); // and nothing was thrown away
  });

  it('a whole, healthy file is silent — every field set, nothing repaired', () => {
    write({
      version: 1,
      sessions: [{ ...sess('a'), groupId: 'g1' }],
      groups: [{ id: 'g1', name: 'IT', color: '#4a90d9' }],
      window: {
        bounds: { x: 0, y: 0, width: 1200, height: 800 },
        isMaximized: false,
        displayFingerprint: 'fp',
      },
      layout: { grid: 'opaque' },
      ui: { focusedCardId: 'a' },
      notifications: { enabled: true, osToasts: false, quietStart: '22:00', quietEnd: '07:00' },
      autoTrust: false,
      updates: { autoCheck: false, skippedVersion: '0.2.0' },
      health: { poll: false },
      push: { push: true, service: 'ntfy', webhook: false, ntfyServer: 'https://ntfy.example.test' },
    });
    expect(loadWarns()).toEqual([]);
  });

  it('a file this app just wrote reloads silently — the repairs never fire on our own output', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession({ ...sess('a'), groupId: 'g1' });
    a.setWindow({
      bounds: { x: 10, y: 20, width: 1200, height: 800 },
      isMaximized: false,
      displayFingerprint: displayFingerprint([primary]),
    });
    a.setNotificationPrefs({ osToasts: true });
    a.setUpdatePrefs({ skippedVersion: '0.2.0' });
    a.save();
    expect(loadWarns()).toEqual([]);
  });
});

// The set-aside used to be one fixed path, `workspace.json.corrupt`, so a
// SECOND bad load overwrote the copy of the FIRST corruption — the file that
// explains how the damage started, gone at exactly the moment there is a
// pattern worth looking at. Post-mortems are now write-once and bounded.
describe('set-asides are never overwritten (#349)', () => {
  const warnsFor = (content: string): Line[] => {
    fs.writeFileSync(file, content);
    const warns: Line[] = [];
    makeStore(file, fakeLogger(warns)).load();
    return warns;
  };
  const read = (name: string): string => fs.readFileSync(path.join(dir, name), 'utf8');
  /** A post-mortem already on disk, with a stamp of our choosing. */
  const seed = (stamp: string): string => {
    const name = `workspace.json.corrupt-${stamp}`;
    fs.writeFileSync(path.join(dir, name), `old post-mortem ${stamp}`);
    return name;
  };
  /** `count` seeded post-mortems, oldest first. */
  const seedMany = (count: number): string[] =>
    Array.from({ length: count }, (_, i) =>
      seed(`2026-01-${String(i + 1).padStart(2, '0')}T00-00-00.000Z`)
    );

  it('a second bad load keeps the FIRST post-mortem, bytes intact', () => {
    warnsFor('{first corruption');
    warnsFor('{second corruption');

    const kept = setAsides();
    expect(kept).toHaveLength(2);
    expect(kept.map(read)).toEqual(['{first corruption', '{second corruption']);
  });

  it('two set-asides in the same millisecond both survive', () => {
    vi.useFakeTimers({ now: new Date('2026-08-08T14:23:05.123Z') });
    try {
      warnsFor('{first corruption');
      const warns = warnsFor('{second corruption');
      // the clock did not move, so the second copy had to find its own name
      expect(warns[0].fields?.setAside).toMatch(/\.corrupt-2026-08-08T14-23-05\.123Z\.2$/);
    } finally {
      vi.useRealTimers();
    }
    expect(setAsides().map(read)).toEqual(['{first corruption', '{second corruption']);
  });

  it('bounds the folder at five, keeping the OLDEST and the newest', () => {
    const seeded = seedMany(6); // the newcomer makes seven, so two have to go
    const warns = warnsFor('{corrupt again');

    const kept = setAsides();
    expect(kept).toHaveLength(5);
    // the origin (first) survives, the middle two go, the recent ones stay
    expect(kept.slice(0, 4)).toEqual([seeded[0], seeded[3], seeded[4], seeded[5]]);
    expect(read(kept[4])).toBe('{corrupt again'); // and this load's own copy
    expect(warns[0].fields).toMatchObject({
      pruned: [seeded[1], seeded[2]].map((n) => path.join(dir, n)),
      prunedCount: 2,
    });
  });

  it('nothing is deleted while there is room', () => {
    const seeded = seedMany(2);
    const warns = warnsFor('{corrupt again');
    expect(setAsides()).toHaveLength(3);
    expect(seeded.every((n) => fs.existsSync(path.join(dir, n)))).toBe(true);
    expect(warns[0].fields?.pruned).toBeUndefined(); // no line about a loss there wasn't
  });

  // If the clock ran backwards — a VM snapshot, an NTP correction — the copy
  // this load just wrote sorts among the OLD ones. Pruning by name alone would
  // delete it and then log a `setAside` path that is not there.
  it('never prunes the copy it just wrote, even with a clock that went backwards', () => {
    const seeded = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'].map((d) =>
      seed(`${d}T00-00-00.000Z`)
    );
    vi.useFakeTimers({ now: new Date('2026-08-08T14:23:05.123Z') }); // a year "before" them
    let warns: Line[];
    try {
      warns = warnsFor('{corrupt again');
    } finally {
      vi.useRealTimers();
    }

    const mine = String(warns[0].fields?.setAside);
    expect(fs.existsSync(mine)).toBe(true);
    expect(warns[0].fields?.pruned).not.toContain(mine);
    // it sorts FIRST here, and is still not what got spared as "the oldest"
    expect(setAsides()[0]).toBe(path.basename(mine));
    expect(setAsides()).toHaveLength(5);
    expect(fs.existsSync(path.join(dir, seeded[0]))).toBe(true); // the spared origin
  });

  // Both of these are deliberately named so they sort INTO the range that gets
  // pruned — only being the wrong shape, or not a file, saves them.
  it('leaves names it did not write alone — a renamed keepsake and a stray folder', () => {
    const keepsake = 'workspace.json.corrupt-2026-01-03-MINE'; // right prefix, not a stamp
    const strayDir = 'workspace.json.corrupt-2026-01-02T12-00-00.000Z'; // perfect stamp, a folder
    fs.writeFileSync(path.join(dir, keepsake), 'the one I care about');
    fs.mkdirSync(path.join(dir, strayDir));
    const seeded = seedMany(6);
    const warns = warnsFor('{corrupt again');

    expect(read(keepsake)).toBe('the one I care about');
    expect(fs.existsSync(path.join(dir, strayDir))).toBe(true);
    // neither was even a candidate: only this code's own files were pruned, and
    // the folder never became a permanent, un-clearable prune error
    expect(warns[0].fields).toMatchObject({
      pruned: [seeded[1], seeded[2]].map((n) => path.join(dir, n)),
    });
    expect(warns[0].fields?.pruneError).toBeUndefined();
  });

  it('a bare `.corrupt` from an older build is neither overwritten nor pruned', () => {
    // the 0.1.2 manual told the user to keep this file; nothing here may touch it
    fs.writeFileSync(`${file}.corrupt`, 'pre-#349 post-mortem');
    seedMany(6);
    warnsFor('{corrupt again');
    expect(fs.readFileSync(`${file}.corrupt`, 'utf8')).toBe('pre-#349 post-mortem');
  });

  it('a set-aside that cannot be copied prunes nothing', () => {
    const seeded = seedMany(6);
    const spy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw new Error('EPERM: operation not permitted, copyfile');
    });
    let warns: Line[];
    try {
      warns = warnsFor('{corrupt again');
    } finally {
      spy.mockRestore();
    }
    // spending the history to make room for a copy that never happened would be
    // the original bug with extra steps
    expect(setAsides()).toEqual(seeded);
    expect(warns[0].fields?.pruned).toBeUndefined();
    expect(warns[0].fields?.setAsideError).toMatch(/EPERM/);
  });

  it('a prune that fails is reported, and the new post-mortem still stands', () => {
    seedMany(7); // enough that a prune is definitely attempted
    const spy = vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw new Error('EBUSY: resource busy or locked');
    });
    let warns: Line[];
    try {
      warns = warnsFor('{corrupt again');
    } finally {
      spy.mockRestore();
    }
    expect(warns[0].fields?.setAside).toBeDefined();
    expect(warns[0].fields?.pruneError).toMatch(/EBUSY/);
    expect(warns[0].fields?.pruned).toBeUndefined(); // nothing actually went
  });

  it('a folder it cannot even list is its own field, not a failed delete', () => {
    const spy = vi.spyOn(fs, 'readdirSync').mockImplementation(() => {
      throw new Error('EACCES: permission denied, scandir');
    });
    let warns: Line[];
    try {
      warns = warnsFor('{corrupt again');
    } finally {
      spy.mockRestore();
    }
    expect(warns[0].fields?.setAside).toBeDefined(); // the post-mortem still landed
    expect(warns[0].fields?.pruneListError).toMatch(/EACCES/);
    expect(warns[0].fields?.pruneError).toBeUndefined();
  });

  it('running out of unused names says so instead of going quiet', () => {
    const spy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw Object.assign(new Error('EEXIST: file already exists, copyfile'), { code: 'EEXIST' });
    });
    let warns: Line[];
    try {
      warns = warnsFor('{corrupt again');
    } finally {
      spy.mockRestore();
    }
    expect(warns[0].fields?.setAside).toBeUndefined();
    expect(warns[0].fields?.setAsideError).toMatch(/no unused set-aside name/);
  });
});

// #349 made the set-aside SUCCESS path safe. This is the other half: when the
// copy itself CANNOT be made — a full disk, an anti-virus sitting on the folder
// — the damaged `workspace.json` is the only evidence there is, and it is the
// exact file the first save of the fresh empty workspace lands on. It used to
// go without a trace, on precisely the machines whose owner needs the
// post-mortem most. Now the save waits, and tries again three different ways.
describe('a failed set-aside is retried before the file is overwritten (#352)', () => {
  const CORRUPT = '{half a workspace';
  /** How many saves may be held back before the live workspace wins. Mirrors
   *  `MAX_RESCUE_ATTEMPTS`, which is deliberately not exported. */
  const RESCUE_ATTEMPTS = 5;

  const read = (name: string): string => fs.readFileSync(path.join(dir, name), 'utf8');
  const savedIds = (): string[] =>
    (JSON.parse(fs.readFileSync(file, 'utf8')) as { sessions: PersistedSession[] }).sessions.map(
      (s) => s.id
    );
  const last = (warns: Line[]): Line => warns[warns.length - 1];
  const boom = (code: string, op: string): Error =>
    Object.assign(new Error(`${code}: ${op} refused`), { code });
  /** Fail `fs[name]` only for the post-mortem names, so the store's own tmp +
   *  rename still work and a blocked rescue never masquerades as a dead disk. */
  const blockPostMortems = (name: 'writeFileSync' | 'renameSync', code: string) => {
    const real = fs[name] as (...args: unknown[]) => unknown;
    return vi.spyOn(fs, name).mockImplementation((...args: unknown[]) => {
      // renameSync's DESTINATION is the second argument; writeFileSync's is the first
      const target = String(name === 'renameSync' ? args[1] : args[0]);
      if (target.includes('.corrupt-')) throw boom(code, name);
      return real(...args);
    });
  };
  const failCopies = () =>
    vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw boom('EPERM', 'copyFileSync');
    });
  /** Make the READ of the workspace file fail, so the store holds no bytes. */
  const failTheRead = () => {
    const real = fs.readFileSync as (...args: unknown[]) => unknown;
    return vi.spyOn(fs, 'readFileSync').mockImplementation(((...args: unknown[]) => {
      if (String(args[0]) === file) throw boom('EACCES', 'readFileSync');
      return real(...args);
    }) as never);
  };

  it('writes the bytes it read when the save comes, instead of losing them', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    try {
      st.load();
      // nothing on disk yet — and the log says the attempt is still pending
      expect(setAsides()).toEqual([]);
      expect(warns[0].fields).toMatchObject({
        setAsideError: stringContaining('EPERM'),
        setAsideRetry: true,
      });
      st.upsertSession(sess('a'));
      st.save(); // the write that used to eat the evidence
    } finally {
      copy.mockRestore();
    }

    const kept = setAsides();
    expect(kept).toHaveLength(1);
    expect(read(kept[0])).toBe(CORRUPT); // the damaged file, byte for byte
    expect(savedIds()).toEqual(['a']); // and the save itself still happened
    expect(last(warns).msg).toMatch(/set aside on a later try/);
    expect(last(warns).fields).toMatchObject({ setAsideHow: 'written-from-memory' });
  });

  it('a file it could not even READ is rescued by copying it', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const readSpy = failTheRead();
    const copy = failCopies();
    try {
      st.load(); // no bytes to hold, and the copy refused
    } finally {
      readSpy.mockRestore();
      copy.mockRestore();
    }
    st.upsertSession(sess('a'));
    st.save();

    const kept = setAsides();
    expect(kept).toHaveLength(1);
    expect(read(kept[0])).toBe(CORRUPT);
    expect(savedIds()).toEqual(['a']);
    expect(last(warns).fields).toMatchObject({ setAsideHow: 'copied' });
  });

  // The case a copy can never win: no room for a second copy of anything. A
  // rename inside the directory needs none, and we are about to destroy that
  // file anyway, so moving it is pure gain.
  it('a disk too full to take a copy still gets the file MOVED out of the way', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    const write = blockPostMortems('writeFileSync', 'ENOSPC');
    try {
      st.load();
      st.upsertSession(sess('a'));
      st.save();
    } finally {
      copy.mockRestore();
      write.mockRestore();
    }

    const kept = setAsides();
    expect(kept).toHaveLength(1);
    expect(read(kept[0])).toBe(CORRUPT);
    expect(last(warns).fields).toMatchObject({ setAsideHow: 'moved' });
    expect(savedIds()).toEqual(['a']); // the move left the name free for the save
  });

  // A `wx` write that dies two thirds of the way through (the disk filling up
  // as it goes) leaves a TRUNCATED post-mortem squatting on the honest name —
  // worse than none, and it would push the route that actually works onto `.2`.
  it('a write that dies partway leaves no truncated post-mortem behind', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    const real = fs.writeFileSync;
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation((...args: unknown[]) => {
      const target = String(args[0]);
      if (!target.includes('.corrupt-')) return (real as (...a: unknown[]) => unknown)(...args);
      real(target, CORRUPT.slice(0, 4)); // got some of it down, then...
      throw boom('ENOSPC', 'writeFileSync');
    });
    try {
      st.load();
      st.upsertSession(sess('a'));
      st.save();
    } finally {
      copy.mockRestore();
      write.mockRestore();
    }

    const kept = setAsides();
    expect(kept).toHaveLength(1); // the half-file was taken back out
    expect(read(kept[0])).toBe(CORRUPT);
    expect(kept[0]).not.toMatch(/\.\d$/); // and the move got the honest name
    expect(last(warns).fields).toMatchObject({ setAsideHow: 'moved' });
  });

  it('the late set-aside is pruned like any other — the folder stays bounded', () => {
    // six already there; the rescued one makes seven, so two go
    const seeded = Array.from({ length: 6 }, (_, i) => {
      const name = `workspace.json.corrupt-2026-01-0${i + 1}T00-00-00.000Z`;
      fs.writeFileSync(path.join(dir, name), `old post-mortem ${i}`);
      return name;
    });
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    try {
      st.load();
      expect(setAsides()).toEqual(seeded); // a failed copy prunes nothing (#349)
      st.save();
    } finally {
      copy.mockRestore();
    }
    expect(setAsides()).toHaveLength(5);
    expect(last(warns).fields).toMatchObject({
      pruned: [seeded[1], seeded[2]].map((n) => path.join(dir, n)),
      prunedCount: 2,
    });
  });

  it('holds the save back rather than overwrite, then gives up loudly', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    const write = blockPostMortems('writeFileSync', 'ENOSPC');
    const rename = blockPostMortems('renameSync', 'EPERM');
    try {
      st.load();
      st.upsertSession(sess('a'));
      for (let i = 1; i < RESCUE_ATTEMPTS; i++) expect(() => st.save()).not.toThrow();
      // every route is refused, so the only copy of the damage is still there
      expect(fs.readFileSync(file, 'utf8')).toBe(CORRUPT);
      expect(setAsides()).toEqual([]);
      // said once, not once per held-back save
      expect(warns.filter((w) => /not saving over the damaged/.test(w.msg))).toHaveLength(1);

      st.save(); // the last attempt: the live workspace wins from here
      expect(last(warns).msg).toMatch(/could not set the damaged workspace file aside/);
      expect(last(warns).fields).toMatchObject({ attempts: RESCUE_ATTEMPTS });
      expect(savedIds()).toEqual(['a']);

      // and it really did give up — no further save is held back or re-reported
      const after = warns.length;
      st.upsertSession(sess('b'));
      st.save();
      expect(savedIds()).toEqual(['a', 'b']);
      expect(warns).toHaveLength(after);
    } finally {
      copy.mockRestore();
      write.mockRestore();
      rename.mockRestore();
    }
  });

  it('stops holding the save back when the damaged file has gone anyway', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const readSpy = failTheRead();
    const copy = failCopies();
    try {
      st.load(); // nothing held: the read failed too
    } finally {
      readSpy.mockRestore();
      copy.mockRestore();
    }
    fs.rmSync(file); // someone took the damaged file away themselves
    st.upsertSession(sess('a'));
    st.save();

    expect(savedIds()).toEqual(['a']); // straight through, nothing to protect
    expect(setAsides()).toEqual([]);
    expect(warns).toHaveLength(1); // just the load's own line
  });

  // The move is the one operation in the store that CAN destroy a post-mortem:
  // `renameSync` replaces its destination on both platforms. #349's whole
  // guarantee rests on the check in front of it.
  it('the move refuses to land on a post-mortem that is already there', () => {
    vi.useFakeTimers({ now: new Date('2026-08-08T14:23:05.123Z') });
    const taken = 'workspace.json.corrupt-2026-08-08T14-23-05.123Z'; // the name this load will pick
    fs.writeFileSync(path.join(dir, taken), 'the post-mortem from last time');
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    const write = blockPostMortems('writeFileSync', 'ENOSPC'); // forces the move route
    try {
      st.load();
      st.save();
    } finally {
      copy.mockRestore();
      write.mockRestore();
      vi.useRealTimers();
    }

    expect(read(taken)).toBe('the post-mortem from last time'); // untouched
    expect(setAsides()).toEqual([taken, `${taken}.2`]);
    expect(read(`${taken}.2`)).toBe(CORRUPT);
    expect(last(warns).fields).toMatchObject({ setAsideHow: 'moved' });
  });

  // The retry is a TIMER, not something the next mutation happens to trigger:
  // a run that goes quiet after one save must still end up with its evidence.
  it('retries on its own a second later, with nothing else touching the store', () => {
    vi.useFakeTimers();
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    const write = blockPostMortems('writeFileSync', 'ENOSPC');
    const rename = blockPostMortems('renameSync', 'EPERM');
    try {
      st.load();
      st.upsertSession(sess('a'));
      st.save(); // every route refused: held back, and a retry armed
      expect(setAsides()).toEqual([]);
      expect(fs.readFileSync(file, 'utf8')).toBe(CORRUPT);

      copy.mockRestore();
      write.mockRestore();
      rename.mockRestore();
      vi.advanceTimersByTime(999); // RESCUE_RETRY_MS, to the millisecond
      expect(setAsides()).toEqual([]);
      vi.advanceTimersByTime(1);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }

    const kept = setAsides();
    expect(kept).toHaveLength(1);
    expect(read(kept[0])).toBe(CORRUPT);
    expect(savedIds()).toEqual(['a']); // and the save it was holding went through
  });

  // A file from the FUTURE is loaded read-only, and a read-only store never
  // writes — so there is nothing for a rescue to protect the file from. The one
  // way to get here: a future file whose reader then chokes (see `load`).
  it('a read-only future file promises no retry — nothing will overwrite it', () => {
    const onDisk = '{"version":99}';
    fs.writeFileSync(file, onDisk);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const realParse = JSON.parse;
    const parse = vi.spyOn(JSON, 'parse').mockImplementation(((text: string): unknown =>
      text === onDisk
        ? {
            version: 99,
            get groups(): never {
              throw new Error('a shape this build cannot read');
            },
          }
        : realParse(text)) as never);
    const copy = failCopies();
    try {
      st.load();
    } finally {
      parse.mockRestore();
      copy.mockRestore();
    }

    expect(st.isReadOnly()).toBe(true);
    const failed = warns.find((w) => /could not be read/.test(w.msg));
    expect(failed?.fields).toMatchObject({ setAsideError: stringContaining('EPERM') });
    expect(failed?.fields?.setAsideRetry).toBeUndefined(); // no promise that cannot be kept
    // and no save ever comes for it, so the file is exactly as it was
    st.upsertSession(sess('a'));
    st.save();
    expect(fs.readFileSync(file, 'utf8')).toBe(onDisk);
    expect(setAsides()).toEqual([]);
  });

  it('an absurdly large damaged file is not pinned in memory — it is copied instead', () => {
    const huge = `{${'x'.repeat(4 * 1024 * 1024)}`; // one byte over MAX_HELD_POST_MORTEM_BYTES
    fs.writeFileSync(file, huge);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const copy = failCopies();
    try {
      st.load();
    } finally {
      copy.mockRestore();
    }
    st.save();

    const kept = setAsides();
    expect(kept).toHaveLength(1);
    // held bytes would have made this 'written-from-memory'; they were not held
    expect(last(warns).fields).toMatchObject({ setAsideHow: 'copied' });
    expect(fs.statSync(path.join(dir, kept[0])).size).toBe(huge.length);
    expect(savedIds()).toEqual([]);
  });

  it('says nothing about retrying when the set-aside worked first time', () => {
    fs.writeFileSync(file, CORRUPT);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    st.load();
    st.upsertSession(sess('a'));
    st.save();
    expect(warns).toHaveLength(1);
    expect(warns[0].fields?.setAsideRetry).toBeUndefined();
    expect(savedIds()).toEqual(['a']);
  });
});

describe('schema version dispatch (P2-E15-13, §5.26 / AR-P2-9)', () => {
  /** A file on disk with an arbitrary `version` value and real content. */
  const writeFile = (version: unknown): void =>
    fs.writeFileSync(
      file,
      JSON.stringify({
        version,
        sessions: [sess('a', 2)],
        groups: [{ id: 'g1', name: 'IT', color: '#4a90d9' }],
        window: null,
        layout: { grid: 'opaque' },
        ui: { focusedCardId: 'a' },
      })
    );

  it.each([
    ['absent', undefined],
    ['v0', 0],
    ['v1', 1],
    ['a v1 string', '1'],
    ['unusable garbage', 'abc'],
    ['null', null],
    ['v4, what 0.8.167 wrote', 4],
  ])('%s loads as v1 — sanitized, writable, and silent', (_label, version) => {
    writeFile(version);
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const s = st.load();

    // lifted no further than this: the last step is main/upgrade's, after its backup
    expect(s.version).toBe(BEFORE_UPGRADE);
    expect(st.needsUpgrade()).toBe(true);
    expect(s.sessions.map((x) => x.id)).toEqual(['a']);
    expect(s.groups).toEqual([{ id: 'g1', name: 'IT', color: '#4a90d9' }]);
    expect(s.layout).toEqual({ grid: 'opaque' });
    expect(st.isReadOnly()).toBe(false);
    expect(warns).toEqual([]);

    st.upsertSession(sess('b', 3));
    st.save();
    expect(makeStore(file).load().sessions.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('a FUTURE version loads read-only: shown in memory, never written back', () => {
    writeFile(99);
    const before = fs.readFileSync(file, 'utf8');
    const warns: Line[] = [];
    const st = makeStore(file, fakeLogger(warns));
    const s = st.load();

    // fail-open: the app still boots on what it recognizes
    expect(s.sessions.map((x) => x.id)).toEqual(['a']);
    expect(s.groups).toEqual([{ id: 'g1', name: 'IT', color: '#4a90d9' }]);
    expect(st.isReadOnly()).toBe(true);

    // ...but nothing this run does can overwrite the newer file
    st.upsertSession(sess('b', 3));
    st.setUi({ wiped: true });
    st.removeSession('a');
    st.save();
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('a FUTURE version says so in the log, naming both versions', () => {
    writeFile(CURRENT_VERSION + 1);
    const warns: Line[] = [];
    makeStore(file, fakeLogger(warns)).load();
    expect(warns).toHaveLength(1);
    expect(warns[0].msg).toMatch(/newer version/i);
    expect(warns[0].fields).toMatchObject({
      fileVersion: CURRENT_VERSION + 1,
      supportedVersion: CURRENT_VERSION,
    });
  });

  it('a numeric STRING version is coerced, not read as v1 and overwritten', () => {
    writeFile(String(CURRENT_VERSION + 1)); // sloppy writer, still from the future
    const st = makeStore(file);
    st.load();
    expect(st.isReadOnly()).toBe(true);
  });

  it('read-only survives the debounce: saveSoon never fires a write', () => {
    vi.useFakeTimers();
    try {
      writeFile(CURRENT_VERSION + 1);
      const before = fs.readFileSync(file, 'utf8');
      const st = makeStore(file);
      st.load();
      st.upsertSession(sess('b', 3)); // goes through saveSoon()
      expect(vi.getTimerCount()).toBe(0); // no pointless write is even armed
      vi.runAllTimers();
      expect(fs.readFileSync(file, 'utf8')).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('read-only is per-load, not sticky', () => {
    writeFile(CURRENT_VERSION + 1);
    const st = makeStore(file);
    st.load();
    expect(st.isReadOnly()).toBe(true);
    writeFile(CURRENT_VERSION); // e.g. the user restored a backup
    st.load();
    expect(st.isReadOnly()).toBe(false);
    st.upsertSession(sess('b', 3));
    st.save();
    expect(makeStore(file).load().sessions.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['valid JSON that is not a workspace', 'null'],
    ['a bare array', '[1,2]'],
  ])('%s is backed aside and restarts writable', (_label, content) => {
    fs.writeFileSync(file, content);
    const st = makeStore(file);
    const s = st.load();
    expect(s.sessions).toEqual([]);
    expect(st.isReadOnly()).toBe(false);
    expect(setAsides()).toHaveLength(1);
  });

  // Latent since P1-E2-04, surfaced by the stores this suite builds: the
  // fresh-start state used to alias the module-level EMPTY, so one store's
  // sessions leaked into the next store's "empty" workspace.
  it('two stores that both start empty do not share state', () => {
    fs.writeFileSync(file, '{not json'); // forces the fresh-start path
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('a'));

    const other = path.join(dir, 'other.json');
    const b = makeStore(other);
    expect(b.load().groups).toEqual([]);
    expect(b.snapshot().sessions).toEqual([]);
  });
});

describe('fingerprint stability', () => {
  it('is order-independent', () => {
    expect(displayFingerprint([primary, left])).toBe(displayFingerprint([left, primary]));
  });
});

// P2-E18-17 — the #404 audit's fifth finding.
//
// `transport` survives a quit and a relaunch today by deep-clone happenstance:
// `upsertSession` and `listSessions` `JSON.parse(JSON.stringify(...))` whole
// records and the loader hands `raw.sessions` through, so nothing ever names
// the field. That is exactly the shape #153's follow-up already broke ONCE, on
// this same field, in `sessions:create` — where a record rebuilt field by field
// wiped it on every start and Direct mode could not survive a relaunch.
//
// What this protects is not a preference, it is the promise that makes flipping
// the default safe (#381): a card that explicitly chose Terminal keeps Terminal.
// Lose the field on disk and "never chose" is what comes back — which follows
// the default, i.e. silently migrates that card to Direct.
describe('PersistedSession.transport survives quit -> relaunch (P2-E18-17)', () => {
  const withTransport = (id: string, transport: TransportKind): PersistedSession => ({
    ...sess(id),
    transport,
  });

  // ⚠️ THIS TEST LOST ITS ONLY USABLE VALUE (#952), AND THAT IS WHY IT IS GONE
  // RATHER THAN REWRITTEN.
  //
  // It pinned that an explicit Terminal choice survived a reload, and it used
  // `'pty'` deliberately: with Direct the default, a card that came back saying
  // `'stream'` proves nothing, because that is exactly what an ABSENT field
  // produces downstream. `'pty'` was *the value no default can supply*, which is
  // what made the round trip observable at all.
  //
  // `TransportKind` is now a union of one, so there is no longer a value that a
  // default could not have supplied, and the assertion cannot distinguish a
  // stored choice from silence. The FIELD is still stored and still round-trips
  // (see the test below, which pins the shape rather than the value) — it is the
  // persistence half of §5.3's adapter contract, and the day a second provider
  // brings a second kind, this test is the one to bring back.

  it('an explicit Direct choice round-trips as a VALUE, not as silence', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(withTransport('one', 'stream'));
    a.save();

    const b = makeStore(file);
    b.load();
    // `toBe('stream')` alone would pass on a record that lost the field and was
    // re-defaulted somewhere; `in` is what says the card's own answer is there.
    expect('transport' in b.listSessions()[0]).toBe(true);
    expect(b.listSessions()[0].transport).toBe('stream');
  });

  // The third population, and the one a "helpful" migration would destroy:
  // absent means "never chose" and must come back absent, so the card keeps
  // following whatever the default is at the time it starts.
  it('a card that never chose comes back with no transport at all', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one'));
    a.save();

    const b = makeStore(file);
    b.load();
    expect(b.listSessions()[0].transport).toBeUndefined();
  });

  // Named for what it actually pins: `upsertSession` REPLACES the record whole
  // (`store.ts`: `this.state.sessions[i] = copy`), so this is de-duplication by
  // id plus the field riding along on a FULL record — not preservation across a
  // partial upsert, which the store does not offer and a caller must not assume.
  it('upserting the same card replaces rather than duplicates, transport included', () => {
    const st = makeStore(file);
    st.load();
    st.upsertSession(withTransport('one', 'stream'));
    st.upsertSession({ ...withTransport('one', 'stream'), layoutSlot: 4 });

    expect(st.snapshot().sessions).toHaveLength(1);
    expect(st.snapshot().sessions[0].transport).toBe('stream');
  });

  // Not shared refs with the caller, on the field's own account: the store
  // clones in and out, so a caller mutating its copy cannot rewrite a stored
  // transport choice from under the next session start.
  it('the caller cannot mutate a stored choice through its own object', () => {
    const st = makeStore(file);
    st.load();
    const mine = withTransport('one', 'stream');
    st.upsertSession(mine);

    (mine as { transport?: string }).transport = 'something-else';

    expect(st.listSessions()[0].transport).toBe('stream');
  });
});

// #484 — a card's conversation identity is a CHAIN, and the chain is the only
// thing standing between a resume that never got a turn and an orphaned
// conversation. It has to survive the round trip the same way the id does.
describe('PersistedSession.nativeSessionLineage survives quit -> relaunch (#484)', () => {
  const withChain = (id: string, lineage?: string[]): PersistedSession => ({
    ...sess(id),
    nativeSessionId: 'conv-c',
    nativeSessionLineage: lineage,
  });

  it('round-trips the ancestors, in order', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(withChain('one', ['conv-b', 'conv-a']));
    a.save();

    const b = makeStore(file); // "relaunch"
    b.load();
    expect(b.listSessions()[0].nativeSessionLineage).toEqual(['conv-b', 'conv-a']);
    expect(b.listSessions()[0].nativeSessionId).toBe('conv-c');
  });

  it('a card written before the field existed comes back with no chain, not a broken one', () => {
    // every card in every existing workspace file is in this shape
    const a = makeStore(file);
    a.load();
    a.upsertSession({ ...sess('one'), nativeSessionId: 'conv-a' });
    a.save();

    const b = makeStore(file);
    b.load();
    expect(b.listSessions()[0].nativeSessionLineage).toBeUndefined();
    expect(b.listSessions()[0].nativeSessionId).toBe('conv-a');
  });

  it('a hand-edited chain is normalized rather than dropping the card', () => {
    // the resume walk asks the provider about each of these in turn, so a
    // number or a blank in the list would become a question about `''`
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [
          {
            ...sess('one'),
            nativeSessionId: 'conv-c',
            nativeSessionLineage: ['conv-b', 7, '', 'conv-b', null, 'conv-a'],
          },
        ],
        groups: [],
        window: null,
        layout: null,
      })
    );

    const st = makeStore(file);
    st.load();
    expect(st.listSessions()).toHaveLength(1); // the card survives
    expect(st.listSessions()[0].nativeSessionLineage).toEqual(['conv-b', 'conv-a']);
  });

  it('a chain that is not a list at all degrades to no chain, keeping the head', () => {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessions: [{ ...sess('one'), nativeSessionId: 'conv-c', nativeSessionLineage: 'conv-b' }],
        groups: [],
        window: null,
        layout: null,
      })
    );

    const st = makeStore(file);
    st.load();
    expect(st.listSessions()[0].nativeSessionLineage).toBeUndefined();
    expect(st.listSessions()[0].nativeSessionId).toBe('conv-c');
  });
});

// #539 — two cards pointing at ONE conversation is a state #484's repair sweep
// was fenced against creating but could not undo. The load unties it, once, and
// nothing is destroyed doing so: the loser keeps the pointer in `cededNativeIds`.
describe('duplicate conversation pointers are untied at load (#539)', () => {
  const write = (sessions: unknown[], version = CURRENT_VERSION): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ version, sessions, groups: [], window: null, layout: null })
    );
  };
  /**
   * A card in THE SAME FOLDER as its neighbours — which is what makes two cards
   * duplicates at all. `sess()` gives every card a folder of its own, and a
   * conversation is `<root>/<slug of the folder>/<id>.jsonl`, so two cards in
   * different folders holding one id name two different files and are correctly
   * left alone.
   */
  const inFolder = (id: string) => ({
    ...sess(id),
    identity: { ...sess(id).identity, folder: 'C:/Projects/shared' },
  });

  it('leaves one owner and hands the other card its pointer back on the ceded list', () => {
    // the owner-reported pair: `Switchboard.ai` and `Switchboard.ai-2`, one id
    write([
      { ...inFolder('one'), nativeSessionId: 'conv-x' },
      { ...inFolder('two'), nativeSessionId: 'conv-x' },
    ]);
    const st = makeStore(file);
    st.load();

    const [a, b] = st.listSessions();
    expect(a.nativeSessionId).toBe('conv-x');
    expect(b.nativeSessionId).toBeUndefined();
    expect(b.cededNativeIds).toEqual(['conv-x']); // NOT deleted
    expect(st.listUntangled()).toEqual([
      {
        cardId: 'two',
        cardTitle: 'two',
        nativeSessionId: 'conv-x',
        keptByCardId: 'one',
        keptByTitle: 'one',
      },
    ]);
  });

  it('says so in the log — a repair the user cannot see is the bug it repairs', () => {
    write([
      { ...inFolder('one'), nativeSessionId: 'conv-x' },
      { ...inFolder('two'), nativeSessionId: 'conv-x' },
    ]);
    const notes: string[] = [];
    const st = makeStore(file, { warn: (m: string) => notes.push(m) } as never);
    st.load();
    expect(notes.some((n) => n.includes('same conversation'))).toBe(true);
  });

  it('persists the cede, so the next launch does not undo it', () => {
    write([
      { ...inFolder('one'), nativeSessionId: 'conv-x' },
      { ...inFolder('two'), nativeSessionId: 'conv-x' },
    ]);
    const a = makeStore(file);
    a.load();
    a.save();

    const b = makeStore(file); // "relaunch"
    b.load();
    expect(b.listSessions()[1].cededNativeIds).toEqual(['conv-x']);
    expect(b.listUntangled()).toEqual([]); // nothing left to untie
  });


  it('leaves alone two cards holding one id in DIFFERENT folders', () => {
    // a conversation is `<root>/<slug of the folder>/<id>.jsonl`, so this is two
    // files, not one — and `sess()` gives every card its own folder, which is
    // why the fixtures above have to opt into sharing one
    write([
      { ...sess('one'), nativeSessionId: 'conv-x' },
      { ...sess('two'), nativeSessionId: 'conv-x' },
    ]);
    const st = makeStore(file);
    st.load();
    expect(st.listSessions().map((x) => x.nativeSessionId)).toEqual(['conv-x', 'conv-x']);
    expect(st.listUntangled()).toEqual([]);
  });

  it('changes nothing, and says nothing, on an ordinary workspace', () => {
    write([
      { ...sess('one'), nativeSessionId: 'conv-a' },
      { ...sess('two'), nativeSessionId: 'conv-b' },
    ]);
    const st = makeStore(file);
    st.load();
    expect(st.listSessions().map((x) => x.nativeSessionId)).toEqual(['conv-a', 'conv-b']);
    expect(st.listUntangled()).toEqual([]);
  });

  it('does NOT untie a file from the future — nothing on that path is written', () => {
    // read-only: this build cannot see all of the file, so it must not act on a
    // reading it already knows is partial
    write(
      [
        { ...inFolder('one'), nativeSessionId: 'conv-x' },
        { ...inFolder('two'), nativeSessionId: 'conv-x' },
      ],
      CURRENT_VERSION + 1
    );
    const st = makeStore(file);
    st.load();
    expect(st.isReadOnly()).toBe(true);
    expect(st.listSessions().map((x) => x.nativeSessionId)).toEqual(['conv-x', 'conv-x']);
    expect(st.listUntangled()).toEqual([]);
  });

  it('round-trips a ceded list and normalizes a hand-edited one', () => {
    write([{ ...sess('one'), nativeSessionId: 'conv-a', cededNativeIds: ['x', 7, '', 'x', 'y'] }]);
    const st = makeStore(file);
    st.load();
    expect(st.listSessions()[0].cededNativeIds).toEqual(['x', 'y']);
  });

  it('leaves a card written before the field existed with no ceded list', () => {
    write([{ ...sess('one'), nativeSessionId: 'conv-a' }]);
    const st = makeStore(file);
    st.load();
    expect(st.listSessions()[0].cededNativeIds).toBeUndefined();
  });

  it('schedules the save itself — a cede that only lived in memory is a lie', () => {
    // NOTHING else here writes: no `save()` call, no upsert. If `load()` does
    // not arm the debounce, the next launch undoes the untangle and re-shows the
    // notice the user already read.
    write([
      { ...inFolder('one'), nativeSessionId: 'conv-x' },
      { ...inFolder('two'), nativeSessionId: 'conv-x' },
    ]);
    vi.useFakeTimers();
    try {
      makeStore(file).load();
      vi.advanceTimersByTime(1000);
    } finally {
      vi.useRealTimers();
    }
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      sessions: { cededNativeIds?: string[] }[];
    };
    expect(onDisk.sessions[1].cededNativeIds).toEqual(['conv-x']);
  });

  it('arms nothing on an ordinary workspace', () => {
    write([{ ...sess('one'), nativeSessionId: 'conv-a' }]);
    const before = fs.readFileSync(file, 'utf8');
    vi.useFakeTimers();
    try {
      makeStore(file).load();
      vi.advanceTimersByTime(1000);
    } finally {
      vi.useRealTimers();
    }
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });
});

// #539 — the notice outlives the run, because both repairs happen once and then
// the state that produced them is gone. Held in memory it would be lost the
// first time the user quit without opening the drawer.
describe('unacknowledged history repairs survive a quit (#539)', () => {
  const notice = (id: string) => ({
    id,
    kind: 'ceded' as const,
    cardId: 'two',
    cardTitle: 'Switchboard.ai-2',
    nativeSessionId: 'conv-x',
    keptByTitle: 'Switchboard.ai',
  });

  it('round-trips', () => {
    const a = makeStore(file);
    a.load();
    a.setHistoryRepairs([notice('ceded:two:conv-x')]);
    a.save();

    const b = makeStore(file); // "relaunch"
    b.load();
    expect(b.listHistoryRepairs()).toEqual([notice('ceded:two:conv-x')]);
  });

  it('a fresh workspace has none, rather than undefined', () => {
    const st = makeStore(file);
    st.load();
    expect(st.listHistoryRepairs()).toEqual([]);
  });

  it('drops a record this build cannot render rather than half-saying it', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: CURRENT_VERSION,
        historyRepairs: [notice('ok'), { id: 'bad', kind: 'invented' }, 7],
      })
    );
    const st = makeStore(file);
    st.load();
    expect(st.listHistoryRepairs().map((n) => n.id)).toEqual(['ok']);
  });

  it('caps what it takes off disk as well as what it writes', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: CURRENT_VERSION,
        historyRepairs: Array.from({ length: 40 }, (_, i) => notice(`n-${i}`)),
      })
    );
    const st = makeStore(file);
    st.load();
    expect(st.listHistoryRepairs()).toHaveLength(MAX_HISTORY_REPAIR_NOTICES);
  });

  it('the caller cannot mutate the list through its own array', () => {
    const st = makeStore(file);
    st.load();
    const mine = [notice('ceded:two:conv-x')];
    st.setHistoryRepairs(mine);
    mine[0].cardTitle = 'tampered';
    expect(st.listHistoryRepairs()[0].cardTitle).toBe('Switchboard.ai-2');
  });
});

// Found in review of P2-E14-05b: the sanitizer's all-or-nothing rule was doing
// the right thing silently, which #344 says a repair may not do — and it was
// still letting an EQUAL pair through, which is the exact "looks configured,
// silences nothing" failure the item set out to close.
describe('the quiet window is all-or-nothing, and says when it dropped one', () => {
  const load = (notifications: unknown): { prefs: ReturnType<WorkspaceStore['getNotificationPrefs']>; notes: string[] } => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION, notifications }));
    const notes: string[] = [];
    const st = makeStore(file, {
      warn: (m: string) => void notes.push(m),
      info: () => {},
      error: () => {},
      debug: () => {},
    } as unknown as Logger);
    st.load();
    return { prefs: st.getNotificationPrefs(), notes };
  };

  it('refuses an equal pair — a zero-length window, not a 24-hour one', () => {
    const { prefs } = load({ enabled: true, quietStart: '09:00', quietEnd: '09:00' });
    expect(prefs.quietStart).toBeUndefined();
    expect(prefs.quietEnd).toBeUndefined();
  });

  it('drops a lone end, and NAMES the good half it took with it (#344)', () => {
    const { prefs, notes } = load({ enabled: true, quietStart: '22:00' });
    expect(prefs.quietStart).toBeUndefined();
    expect(notes.some((n) => n.includes('notification settings'))).toBe(true);
  });

  it('names both ends when one is unparseable, because both are lost', () => {
    const { prefs, notes } = load({ enabled: true, quietStart: '22:00', quietEnd: '10pm' });
    expect(prefs.quietStart).toBeUndefined();
    expect(prefs.quietEnd).toBeUndefined();
    expect(notes.some((n) => n.includes('notification settings'))).toBe(true);
  });

  it('a good pair is kept and says nothing', () => {
    const { prefs, notes } = load({ enabled: true, quietStart: '22:00', quietEnd: '07:00' });
    expect(prefs).toMatchObject({ quietStart: '22:00', quietEnd: '07:00' });
    expect(notes.filter((n) => n.includes('notification settings'))).toEqual([]);
  });
});

// #618 — the notification prefs are one declaration, not two.
//
// `notifications:getPrefs` returns `workspace.getNotificationPrefs()` VERBATIM,
// so main's record and the preload's `NotifPrefs` were the same object described
// twice, on opposite sides of a boundary that carries JSON and therefore
// compares nothing. They had drifted before: the preload's copy was INLINE three
// times until P2-E14-05a added `sounds` and `speak`, and naming it fixed the
// three against each other while leaving the gap that mattered wide open. Both
// are now `NotificationPrefs` in `shared/notifications.ts`.
//
// TYPECHECK gates, not runtime ones — the assignments fail `tsc`, and the
// `expect`s exist only so `noUnusedLocals` keeps the locals alive. (Same helper
// as `sessions/transport-seam.test.ts`; it is four tokens of type algebra, and
// exporting it from product code to share it would be the tail wagging the dog.)
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

describe('the prefs record crosses IPC as one type (#618)', () => {
  it("what `getPrefs` resolves with is what the store holds", () => {
    const derived: Exact<Awaited<ReturnType<SwitchboardApi['notifications']['getPrefs']>>, NotificationPrefs> =
      true;
    expect(derived).toBe(true);
  });

  it('...and `setPrefs` takes a patch of the same record, not a lookalike', () => {
    // `Partial<>` on BOTH sides deliberately: the dialog writes one switch at a
    // time (`setPrefs({ sounds: next })`), and main merges. A patch typed
    // against a second declaration is how a field gets written that nothing
    // reads.
    const patch: Exact<
      Parameters<SwitchboardApi['notifications']['setPrefs']>[0],
      Partial<NotificationPrefs>
    > = true;
    expect(patch).toBe(true);
  });
});

describe("a card's persisted autonomy is the shared vocabulary (#618)", () => {
  it('the workspace file and the wire agree about the four profiles', () => {
    // The card's stored choice is the copy furthest from the boundary and the
    // easiest to forget: `sessions:create` reads it back and hands it to the
    // spawn. A fifth profile added everywhere but here would round-trip through
    // the workspace file as `undefined`.
    const stored: Exact<PersistedSession['autonomy'], AutonomyMode | undefined> = true;
    expect(stored).toBe(true);
  });
});

describe('saved colours are moved off the family reserved for "needs you" (#1165)', () => {
  const session = (id: string, accentColor?: string): Record<string, unknown> => ({
    id,
    layoutSlot: 0,
    identity: { title: id, folder: 'C:/proj/' + id, providerId: 'claude', ...(accentColor ? { accentColor } : {}) },
  });
  const write = (body: Record<string, unknown>): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION, ...body }));
  };

  it('⭐ a session saved as amber or orange comes back indigo or magenta, each its own', () => {
    write({
      sessions: [session('a', '#e3b341'), session('b', '#f0883e'), session('c', '#39c5bb'), session('d')],
    });
    const st = makeStore(file);
    st.load();
    const colours = Object.fromEntries(
      st.listSessions().map((s) => [s.id, s.identity.accentColor])
    );
    expect(colours).toEqual({
      a: '#7c8cf8',
      b: '#cf7bea',
      c: '#39c5bb', // not reserved: untouched
      d: undefined, // none saved: none invented
    });
  });

  it('a group saved in a retired colour comes back in its successor', () => {
    write({
      sessions: [],
      groups: [
        { id: 'g1', name: 'Backend', color: '#d98f3d' },
        { id: 'g2', name: 'Docs', color: '#a3a83e' },
        { id: 'g3', name: 'Web', color: '#4a90d9' },
      ],
    });
    const st = makeStore(file);
    st.load();
    expect(storedGroupsOf(st.snapshot().groups).map((g) => [g.id, g.color])).toEqual([
      ['g1', '#5b6ee1'],
      ['g2', '#a35fd0'],
      ['g3', '#4a90d9'],
    ]);
  });

  it('a yellow from nowhere (a hand-edited file) goes to the nearest allowed colour', () => {
    write({ sessions: [session('a', '#ffff00')], groups: [{ id: 'g1', name: 'X', color: '#ffd700' }] });
    const st = makeStore(file);
    st.load();
    // pure yellow is 60 degrees: coral (5) is nearer than green (128)
    expect(st.listSessions()[0].identity.accentColor).toBe('#f0776b');
    const group = storedGroupsOf(st.snapshot().groups)[0].color;
    expect(group).not.toBe('#ffd700');
    expect(GROUP_PALETTE as readonly string[]).toContain(group);
  });

  it('loading the moved file again changes nothing', () => {
    write({ sessions: [session('a', '#e3b341')] });
    const first = makeStore(file);
    first.load();
    const moved = first.listSessions()[0].identity.accentColor;
    write({ sessions: [session('a', moved)] });
    const second = makeStore(file);
    second.load();
    expect(second.listSessions()[0].identity.accentColor).toBe(moved);
  });
});

// E40 item 11 (#1294): a card holds one conversation PER AI. v3 -> v4.
describe('v3 -> v4: one conversation per AI (#1294)', () => {
  const fixture = path.join(__dirname, 'fixtures', 'workspace-v3.json');
  const write = (content: unknown): void => fs.writeFileSync(file, JSON.stringify(content));

  it('a real v3 file loads with every card exactly as it was, and saves as v4', () => {
    fs.copyFileSync(fixture, file);
    const before = JSON.parse(fs.readFileSync(fixture, 'utf8')) as { sessions: PersistedSession[] };
    const warns: Line[] = [];
    const store = makeStore(file, fakeLogger(warns));
    const state = store.load();
    // a v3 card IS a v4 card that never switched: nothing to lift, nothing said
    expect(warns).toEqual([]);
    expect(store.isReadOnly()).toBe(false);
    for (const want of before.sessions) {
      const got = state.sessions.find((s) => s.id === want.id);
      expect(got).toEqual(want);
      expect(got?.conversations).toBeUndefined();
      expect(got?.aiSwitches).toBeUndefined();
    }
    store.save();
    const after = JSON.parse(fs.readFileSync(file, 'utf8')) as { version: number; sessions: PersistedSession[] };
    expect(after.version).toBe(4);
    expect(BEFORE_UPGRADE).toBe(4);
    expect(after.sessions).toEqual(before.sessions);
  });

  // #1433 removed the project-type badge, and nothing writes `identity.langBadge`
  // any more — but every workspace saved before then carries it (this fixture's
  // first card does). It must load as it always did: no warning, no read-only
  // fallback, no version bump, the card intact.
  it('a card still carrying the retired identity.langBadge loads unchanged (#1433)', () => {
    fs.copyFileSync(fixture, file);
    const before = JSON.parse(fs.readFileSync(fixture, 'utf8')) as { sessions: PersistedSession[] };
    const legacy = before.sessions.find((s) => s.identity.langBadge !== undefined);
    expect(legacy, 'the v3 fixture must keep a card with langBadge').toBeDefined();
    const warns: Line[] = [];
    const store = makeStore(file, fakeLogger(warns));
    const state = store.load();
    expect(warns).toEqual([]);
    expect(store.isReadOnly()).toBe(false);
    expect(state.sessions.find((s) => s.id === legacy!.id)).toEqual(legacy);
  });

  it('a switched card round-trips: its parked conversations and its marks come back', () => {
    const mark = {
      kind: 'ai-switch',
      id: 'm1',
      from: { providerId: 'claude-code', name: 'Claude Code' },
      to: { providerId: 'codex', name: 'Codex' },
      at: '2026-10-16T10:00:00.000Z',
      briefed: false,
    };
    const s1 = makeStore(file);
    s1.load();
    s1.upsertSession({
      ...sess('a'),
      identity: { ...sess('a').identity, providerId: 'codex' },
      nativeSessionId: 'codex-1',
      conversations: {
        'claude-code': { nativeSessionId: 'claude-1', nativeSessionLineage: ['claude-0'], parkedAt: mark.at, model: 'opus' },
      },
      aiSwitches: [mark as never],
    });
    s1.save();
    const back = makeStore(file).load().sessions[0];
    expect(back.identity.providerId).toBe('codex');
    expect(back.nativeSessionId).toBe('codex-1');
    expect(back.conversations).toEqual({
      'claude-code': { nativeSessionId: 'claude-1', nativeSessionLineage: ['claude-0'], parkedAt: mark.at, model: 'opus' },
    });
    expect(back.aiSwitches).toEqual([mark]);
  });

  // #1317: an ACP card's model and effort, kept with the conversation
  it('kept conversation settings round-trip, on the head and on a parked conversation', () => {
    const s1 = makeStore(file);
    s1.load();
    s1.upsertSession({
      ...sess('a'),
      identity: { ...sess('a').identity, providerId: 'codex' },
      nativeSessionId: 'codex-1',
      conversationSettings: { conversation: 'codex-1', model: 'gpt-6-luna', effort: 'low' },
      conversations: {
        gemini: {
          nativeSessionId: 'g-1',
          parkedAt: '2026-10-16T10:00:00.000Z',
          conversationSettings: { conversation: 'g-1', model: 'gemini-pro' },
        },
      },
    });
    s1.save();
    const back = makeStore(file).load().sessions[0];
    expect(back.conversationSettings).toEqual({ conversation: 'codex-1', model: 'gpt-6-luna', effort: 'low' });
    expect(back.conversations?.gemini.conversationSettings).toEqual({ conversation: 'g-1', model: 'gemini-pro' });
  });

  it('a card written before kept settings loads unchanged, and ragged ones are dropped (agent defaults)', () => {
    write({
      version: 4,
      sessions: [
        sess('old'),
        { ...sess('b'), conversationSettings: { model: 'no-conversation' } },
        { ...sess('c'), conversationSettings: { conversation: 'native-c', model: 7, effort: '' } },
        { ...sess('d'), conversationSettings: { conversation: 'native-d', effort: 'x'.repeat(500), model: 'm', extra: 'no' } },
      ],
    });
    const [old, b, c, d] = makeStore(file).load().sessions;
    expect(old).toEqual(sess('old'));
    expect('conversationSettings' in old).toBe(false);
    expect(b.conversationSettings).toBeUndefined();
    expect(c.conversationSettings).toBeUndefined();
    expect(d.conversationSettings).toEqual({ conversation: 'native-d', model: 'm' });
  });

  it('a hand-edited per-AI half is repaired, not trusted', () => {
    write({
      version: 4,
      sessions: [
        {
          ...sess('a'),
          conversations: {
            codex: { nativeSessionId: 'codex-1', nativeSessionLineage: ['', 7, 'codex-0', 'codex-0'] },
            // the AI the card is ON keeps its conversation in the head; a copy
            // here would be the one a switch away overwrote the head with
            'claude-code': { nativeSessionId: 'stale' },
            'bad id!': { nativeSessionId: 'x' },
            gemini: { nativeSessionId: '' },
            qwen: 'not an object',
          },
          aiSwitches: [
            { kind: 'ai-switch', id: 'ok', from: { providerId: 'a', name: 'A' }, to: { providerId: 'b', name: 'B' }, at: '2026-10-16T10:00:00.000Z', briefed: false },
            { kind: 'ai-switch', id: 'no-date', from: { providerId: 'a', name: 'A' }, to: { providerId: 'b', name: 'B' }, at: 'never', briefed: false },
            { kind: 'something-else' },
          ],
        },
      ],
    });
    const card = makeStore(file).load().sessions[0];
    expect(card.nativeSessionId).toBe('native-a');
    expect(card.conversations).toEqual({
      codex: { nativeSessionId: 'codex-1', nativeSessionLineage: ['codex-0'], cededNativeIds: undefined, parkedAt: '' },
    });
    expect(card.aiSwitches?.map((m) => m.id)).toEqual(['ok']);
  });

  // THE OTHER DIRECTION: what an OLDER build does with this file. A v3 build
  // reads a v4 file through the newer-file rule this file pins below for any
  // `CURRENT_VERSION + 1` — the same code, unchanged since #873 (compare
  // `git show 2de78924:src/main/workspace/store.ts`, `fileVersion >
  // CURRENT_VERSION`). So the v3 build's run is this test, one version down:
  it('an older build opens a newer file read-only — cards on the AI they are on, the parked half untouched', () => {
    const newer = {
      version: CURRENT_VERSION + 1,
      sessions: [
        {
          ...sess('a'),
          identity: { ...sess('a').identity, providerId: 'codex' },
          nativeSessionId: 'codex-1',
          conversations: { 'claude-code': { nativeSessionId: 'claude-1', parkedAt: 'x' } },
          aiSwitches: [],
          someFieldFromTheFuture: { anything: true },
        },
      ],
    };
    write(newer);
    const warns: Line[] = [];
    const store = makeStore(file, fakeLogger(warns));
    const card = store.load().sessions[0];
    expect(store.isReadOnly()).toBe(true);
    expect(warns.map((w) => w.msg)).toEqual([expect.stringMatching(/newer version/i)]);
    // it shows the user the AI this card is on, and that AI's conversation
    expect(card.identity.providerId).toBe('codex');
    expect(card.nativeSessionId).toBe('codex-1');
    // and NOTHING it does this run can write the file — the parked Claude
    // conversation it cannot see is still on disk afterwards
    store.upsertSession({ ...card, nativeSessionId: 'something-else' });
    store.save();
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(newer);
  });
});

describe('where a card works now (#1616)', () => {
  it('survives quit -> relaunch, and a ragged or start-folder value is dropped on load', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession({ ...sess('one'), workFolder: 'C:/tmp/one/.claude/worktrees/x' });
    a.upsertSession({ ...sess('two'), workFolder: 'not/absolute' });
    a.upsertSession({ ...sess('three', 1), workFolder: 'c:/TMP/three/' });
    a.save();
    const b = makeStore(file);
    b.load();
    const byId = new Map(b.listSessions().map((s) => [s.id, s]));
    expect(byId.get('one')?.workFolder).toBe('C:/tmp/one/.claude/worktrees/x');
    expect('workFolder' in byId.get('two')!).toBe(false);
    expect('workFolder' in byId.get('three')!).toBe(false);
  });
});

describe('pinned conversations (issue 1657)', () => {
  const A = 'C:/work/app';
  const B = 'C:/work/other';

  it('a fresh workspace has none', () => {
    const st = makeStore(file);
    st.load();
    expect(st.pinnedConversations()).toEqual([]);
    expect(st.pinnedConversations(A)).toEqual([]);
  });

  it('survives a restart: pinned in one run, still pinned in the next', () => {
    const st = makeStore(file);
    st.load();
    expect(st.setConversationPinned(A, 'conv-1', true, 1_000)).toBe(true);
    expect(st.setConversationPinned(B, 'conv-2', true, 2_000)).toBe(true);
    st.save();
    const again = makeStore(file);
    again.load();
    expect(again.pinnedConversations(A)).toEqual([{ nativeId: 'conv-1', pinnedAt: 1_000 }]);
    expect(again.pinnedConversations(B)).toEqual([{ nativeId: 'conv-2', pinnedAt: 2_000 }]);
    expect(again.pinnedConversations().map((p) => p.nativeId)).toEqual(['conv-1', 'conv-2']);
  });

  it('one folder under two spellings is one folder', () => {
    const st = makeStore(file);
    st.load();
    // backslashes and a trailing separator, built from code points so no
    // editor or shell can eat them on the way into this file
    const backslashed = ['C:', 'work', 'app', ''].join(String.fromCharCode(92));
    st.setConversationPinned(backslashed, 'conv-1', true, 1);
    st.setConversationPinned('C:/work/app', 'conv-2', true, 2);
    expect(st.pinnedConversations('C:/work/app').map((p) => p.nativeId)).toEqual(['conv-1', 'conv-2']);
    expect(st.snapshot().pinnedConversations).toHaveLength(1);
  });

  it('pinning one already pinned changes nothing, whichever folder asks', () => {
    const st = makeStore(file);
    st.load();
    st.setConversationPinned(A, 'conv-1', true, 1);
    expect(st.setConversationPinned(A, 'conv-1', true, 9)).toBe(false);
    expect(st.setConversationPinned(B, 'conv-1', true, 9)).toBe(false);
    expect(st.pinnedConversations()).toEqual([{ nativeId: 'conv-1', pinnedAt: 1 }]);
  });

  it('unpin takes it out of EVERY folder: the CLI re-files a conversation under a worktree', () => {
    const st = makeStore(file);
    st.load();
    st.setConversationPinned(A, 'conv-1', true, 1);
    expect(st.setConversationPinned(`${A}/.claude/worktrees/x`, 'conv-1', false)).toBe(true);
    expect(st.pinnedConversations()).toEqual([]);
    // an emptied folder does not linger in the file
    expect(st.snapshot().pinnedConversations).toEqual([]);
    expect(st.setConversationPinned(A, 'conv-1', false)).toBe(false);
  });

  it('refuses an id that is not a conversation id, and an empty folder', () => {
    const st = makeStore(file);
    st.load();
    expect(st.setConversationPinned(A, '../../etc/passwd', true)).toBe(false);
    expect(st.setConversationPinned('', 'conv-1', true)).toBe(false);
    expect(st.pinnedConversations()).toEqual([]);
  });

  it('a folder keeps its newest pins past the cap, and the stalest folder goes past the folder cap', () => {
    const st = makeStore(file);
    st.load();
    for (let i = 0; i < MAX_PINS_PER_FOLDER + 3; i += 1) st.setConversationPinned(A, `conv-${i}`, true, i);
    const pins = st.pinnedConversations(A);
    expect(pins).toHaveLength(MAX_PINS_PER_FOLDER);
    expect(pins[0].nativeId).toBe('conv-3');
    for (let i = 0; i < MAX_PINNED_FOLDERS; i += 1) st.setConversationPinned(`C:/f/${i}`, `other-${i}`, true, i);
    expect(st.snapshot().pinnedConversations).toHaveLength(MAX_PINNED_FOLDERS);
    // A was pinned in before all of those, so it is the one that went
    expect(st.pinnedConversations(A)).toEqual([]);
  });

  it('drops the ones it is told are gone, and only those', () => {
    const st = makeStore(file);
    st.load();
    st.setConversationPinned(A, 'conv-1', true, 1);
    st.setConversationPinned(A, 'conv-2', true, 2);
    st.setConversationPinned(B, 'conv-3', true, 3);
    expect(st.dropPinnedConversations(['conv-1', 'conv-3', 'never-pinned'])).toBe(2);
    expect(st.pinnedConversations()).toEqual([{ nativeId: 'conv-2', pinnedAt: 2 }]);
    expect(st.snapshot().pinnedConversations.map((f) => f.folder)).toEqual([A]);
    expect(st.dropPinnedConversations([])).toBe(0);
  });

  it('reads a hand-edited file tolerantly: bad entries go, each id once, named fields only', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: CURRENT_VERSION,
        pinnedConversations: [
          {
            folder: A,
            pins: [
              { nativeId: 'conv-1', pinnedAt: 1, extra: 'dropped' },
              { nativeId: '-flag', pinnedAt: 2 },
              { nativeId: 'conv-2', pinnedAt: 'yesterday' },
              7,
            ],
          },
          { folder: B, pins: [{ nativeId: 'conv-1', pinnedAt: 5 }, { nativeId: 'conv-3', pinnedAt: 6 }] },
          { folder: 'C:/empty', pins: [] },
          { folder: 42, pins: [] },
          'nonsense',
        ],
      })
    );
    const st = makeStore(file);
    st.load();
    expect(st.snapshot().pinnedConversations).toEqual([
      { folder: A, pins: [{ nativeId: 'conv-1', pinnedAt: 1 }] },
      { folder: B, pins: [{ nativeId: 'conv-3', pinnedAt: 6 }] },
    ]);
  });

  it('a list that is not a list costs the pins, never the workspace', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ version: CURRENT_VERSION, sessions: [sess('one')], pinnedConversations: { nope: true } })
    );
    const st = makeStore(file);
    st.load();
    expect(st.pinnedConversations()).toEqual([]);
    expect(st.listSessions().map((s) => s.id)).toEqual(['one']);
  });

  it('the caller cannot change the store through the list it was handed', () => {
    const st = makeStore(file);
    st.load();
    st.setConversationPinned(A, 'conv-1', true, 1);
    st.pinnedConversations(A)[0].pinnedAt = 999;
    expect(st.pinnedConversations(A)[0].pinnedAt).toBe(1);
  });
});

describe('Remote Control for every session (#1847)', () => {
  it('is on until somebody turns it off', () => {
    const st = makeStore(file);
    st.load();
    expect(st.getRemoteControlAuto()).toBe(true);
  });

  it('turned off, it is still off after a relaunch; turned back on, likewise', () => {
    const a = makeStore(file);
    a.load();
    a.setRemoteControlAuto(false);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getRemoteControlAuto()).toBe(false);
    b.setRemoteControlAuto(true);
    b.save();
    const c = makeStore(file);
    c.load();
    expect(c.getRemoteControlAuto()).toBe(true);
  });

  it('a file from before the setting, or one holding nonsense, reads as on', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION, sessions: [sess('one')] }));
    const old = makeStore(file);
    old.load();
    expect(old.getRemoteControlAuto()).toBe(true);
    fs.writeFileSync(
      file,
      JSON.stringify({ version: CURRENT_VERSION, sessions: [sess('one')], remoteControlAuto: 'no' })
    );
    const odd = makeStore(file);
    odd.load();
    expect(odd.getRemoteControlAuto()).toBe(true);
    expect(odd.listSessions().map((s) => s.id)).toEqual(['one']);
  });
});

describe('extra Claude command-line options (issue 1651)', () => {
  it('are empty until set, and survive a relaunch', () => {
    const a = makeStore(file);
    a.load();
    expect(a.getClaudeExtraArgs()).toEqual([]);
    a.setClaudeExtraArgs(['--model opus', '--brief']);
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getClaudeExtraArgs()).toEqual(['--model opus', '--brief']);
  });

  it('a hand-edited file keeps only its text lines (the deny-list runs where they are used)', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ version: CURRENT_VERSION, sessions: [sess('one')], claudeExtraArgs: ['--brief', 7, ' '] })
    );
    const odd = makeStore(file);
    odd.load();
    expect(odd.getClaudeExtraArgs()).toEqual(['--brief']);
    fs.writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION, sessions: [sess('one')], claudeExtraArgs: 'x' }));
    const worse = makeStore(file);
    worse.load();
    expect(worse.getClaudeExtraArgs()).toEqual([]);
    expect(worse.listSessions().map((s) => s.id)).toEqual(['one']);
  });
});

describe('the old setting "Let sessions start other sessions" (issue 2258)', () => {
  // Nothing reads it any more. It stays in the file as it was: 0.8.167 opens the
  // same file, and there an Off has to be an Off again.
  it.each([
    [{ startedSessionsOn: false }],
    [{ startedSessionsOn: true }],
    [{ maxStartedSessions: 0 }],
    [{ maxStartedSessions: 10, startedSessionsOn: false }],
    [{ startedSessionsOn: 'no', maxStartedSessions: 'four' }],
  ])('%j: loads, and is written back as it was', (extra) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: CURRENT_VERSION, sessions: [sess('one')], ...extra }));
    const st = makeStore(file);
    st.load();
    expect(st.listSessions().map((s) => s.id)).toEqual(['one']);
    expect(st.isReadOnly()).toBe(false);
    st.save();
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject(extra);
  });

  it('is not written into a file that never had it', () => {
    const st = makeStore(file);
    st.load();
    st.save();
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as object;
    expect(saved).not.toHaveProperty('startedSessionsOn');
    expect(saved).not.toHaveProperty('maxStartedSessions');
  });
});

describe('the idle note setting and its spent stretch (#1618)', () => {
  it('is on at 60 minutes on a fresh workspace, and a change survives a relaunch', () => {
    const a = makeStore(file);
    a.load();
    expect(a.getIdleNotes()).toEqual({ on: true, minutes: 60 });
    expect(a.setIdleNotes({ minutes: 90 })).toEqual({ on: true, minutes: 90 });
    expect(a.setIdleNotes({ on: false })).toEqual({ on: false, minutes: 90 });
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.getIdleNotes()).toEqual({ on: false, minutes: 90 });
  });

  it('clamps the minutes into range', () => {
    const a = makeStore(file);
    a.load();
    expect(a.setIdleNotes({ minutes: 1 }).minutes).toBe(5);
    expect(a.setIdleNotes({ minutes: 99_999 }).minutes).toBe(1440);
  });

  it('the spent stretch is per card and survives a relaunch, with the auto marker on the note', () => {
    const a = makeStore(file);
    a.load();
    a.upsertSession(sess('one'));
    expect(a.cardIdleNoteStretch('one')).toBeUndefined();
    a.setCardIdleNoteStretch('one', 1_765_530_000_000);
    a.setCardNote('one', { text: 'Left off on tests', by: 'ai', at: '2026-12-12T10:00:00.000Z', auto: { idleMinutes: 60 } });
    a.save();
    const b = makeStore(file);
    b.load();
    expect(b.cardIdleNoteStretch('one')).toBe(1_765_530_000_000);
    expect(b.cardNote('one')).toEqual({
      text: 'Left off on tests',
      by: 'ai',
      at: '2026-12-12T10:00:00.000Z',
      auto: { idleMinutes: 60 },
    });
    // an unknown card has none, and a write to it is a no-op
    b.setCardIdleNoteStretch('ghost', 5);
    expect(b.cardIdleNoteStretch('ghost')).toBeUndefined();
  });
});
