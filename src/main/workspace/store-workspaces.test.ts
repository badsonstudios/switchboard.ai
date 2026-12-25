// The arrangements of the projects that are not on screen, in the workspace
// file, and the one copy of the file from before there were any (issue 2252).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  screen: { getAllDisplays: () => [] },
  BrowserWindow: class {},
}));

import { beforeProjectsPathOf, WorkspaceStore } from './store';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';

// real writes, flushed to the disk: see store-backup.test.ts
const DISK_MS = 30_000;
let file: string;
let kept: string;
const stores: WorkspaceStore[] = [];
const open = (): WorkspaceStore => {
  const s = new WorkspaceStore(file);
  stores.push(s);
  s.load();
  return s;
};

beforeEach(() => {
  file = path.join(tempDir('sb-ws-proj-'), 'workspace.json');
  kept = beforeProjectsPathOf(file);
});
afterEach(() => {
  for (const s of stores.splice(0)) s.save();
  cleanupTempDirs();
}, DISK_MS);

const LAYOUT = { grid: { root: 'today' } };
const SPLIT = { showing: 'p1', kept: { home: { joining: ['session-a'] } } };

describe('a workspace for each project, in the file', { timeout: DISK_MS }, () => {
  it('comes back as the renderer wrote it', () => {
    const st = open();
    st.setWorkspaces(SPLIT);
    st.save();
    expect(open().getWorkspaces()).toEqual(SPLIT);
  });

  it('is null in a file from before, and in a new one', () => {
    expect(open().getWorkspaces()).toBeNull();
  });

  it('keeps the file as it was before the split, once', () => {
    const old = open();
    old.setLayout(LAYOUT);
    old.save();
    const before = fs.readFileSync(file, 'utf8');
    fs.rmSync(kept, { force: true });

    const st = open();
    expect(fs.readFileSync(kept, 'utf8')).toBe(before);
    st.setWorkspaces(SPLIT);
    st.setLayout({ grid: { root: 'later' } });
    st.save();
    open();
    expect(fs.readFileSync(kept, 'utf8')).toBe(before);
  });

  it('keeps none for a workspace that is split already, or that never had an arrangement', () => {
    const st = open();
    st.save();
    open();
    expect(fs.existsSync(kept)).toBe(false);
    st.setLayout(LAYOUT);
    st.setWorkspaces(SPLIT);
    st.save();
    open();
    expect(fs.existsSync(kept)).toBe(false);
  });

  it('a copy that cannot be written does not cost the start', () => {
    const old = open();
    old.setLayout(LAYOUT);
    old.save();
    fs.rmSync(kept, { force: true });
    // something else stands where the copy is written first
    fs.mkdirSync(`${kept}.tmp`);
    expect(open().getLayout()).toEqual(LAYOUT);
    expect(fs.existsSync(kept)).toBe(false);
  });
});
