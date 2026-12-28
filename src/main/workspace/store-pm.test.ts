// What the workspace file keeps for PM sessions (issue 2143): the role on the
// card, the jobs, the settings, and what becomes of data it cannot read.
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import { pmDefaults, type PmRecord } from '../../shared/pm';
import { addItems, linkSession, newJob } from '../pm/job-record';
import { WorkspaceStore, type PersistedSession } from './store';

const AT = '2026-12-22T10:00:00.000Z';
let file: string;

beforeEach(() => {
  file = path.join(tempDir('sb-ws-'), 'workspace.json');
});

const sess = (id: string, over: Partial<PersistedSession> = {}): PersistedSession => ({
  id,
  identity: { title: id, folder: `C:/tmp/${id}`, providerId: 'claude-code' },
  layoutSlot: 0,
  suspendedAt: AT,
  ...over,
});

function record(cardId: string): PmRecord {
  const added = addItems(
    newJob({
      text: 'Tickets',
      folder: 'C:/tmp/pm',
      template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
      atOnce: 4,
      overrides: { mergePolicy: 'open-pr' },
      startedAt: AT,
    }),
    [{ id: '12', title: 'Fix it', link: 'https://x.test/12' }],
    AT
  );
  if (!added.ok) throw new Error(added.reason);
  const linked = linkSession(added.job, '12', { cardId: 'w', name: 'T-12', at: AT, purpose: 'work' });
  if (!linked.ok) throw new Error(linked.reason);
  return { cardId, job: linked.job, past: [] };
}

const open = (): WorkspaceStore => {
  const s = new WorkspaceStore(file);
  s.load();
  return s;
};
/** Change the saved file the way a hand, or an older app, would. */
function damage(change: (raw: Record<string, unknown>) => void): void {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  change(raw);
  fs.writeFileSync(file, JSON.stringify(raw));
}

describe('across a relaunch', () => {
  it('the role and the whole job come back', () => {
    const a = open();
    a.upsertSession({ ...sess('pm'), pm: true });
    a.upsertSession({ ...sess('other') });
    a.setPmRecord(record('pm'));
    const saved = a.pmRecord('pm');
    a.save();
    const b = open();
    expect(b.pmCards()).toEqual(['pm']);
    expect(b.pmRecord('pm')).toEqual(saved);
    expect(b.pmRecord('other')).toBeUndefined();
  });

  it('a card saved again by its session keeps the role', () => {
    const a = open();
    a.upsertSession({ ...sess('pm'), pm: true });
    // what `sessions:create` does on every resume: the record it read, written back
    a.upsertSession({ ...a.listSessions()[0], suspendedAt: '2026-12-23T00:00:00.000Z' });
    expect(a.pmCards()).toEqual(['pm']);
  });

  it('a fresh workspace, and one from before PM sessions, has the defaults', () => {
    const a = open();
    expect(a.getPmSettings()).toEqual(pmDefaults());
    a.upsertSession(sess('pm'));
    a.save();
    damage((raw) => {
      delete raw.pmSettings;
      delete raw.pmRecords;
    });
    const b = open();
    expect(b.getPmSettings()).toEqual(pmDefaults());
    expect(b.pmCards()).toEqual([]);
    expect(b.listSessions()).toHaveLength(1);
  });
});

describe("a project's PMs (issue 2352)", () => {
  const project = { id: 'p', name: 'Repo', color: '#fff', commonDir: 'C:/tmp/r/.git', primaryPath: 'C:/tmp/r', hiddenWorktrees: [] };
  const back = () => open().listProjects().find((p) => p.id === 'p');

  it('come back in their order, and an empty list is not the same as none', () => {
    const a = open();
    a.upsertProject({ ...project, pms: ['two', 'one'] });
    a.save();
    expect(back()?.pms).toEqual(['two', 'one']);
    a.upsertProject({ ...project, pms: [] });
    a.save();
    expect(back()?.pms).toEqual([]);
    a.upsertProject(project);
    a.save();
    expect(back()).not.toHaveProperty('pms');
  });

  it('a file from 0.9.0 opens with the one it had, and no list yet', () => {
    const a = open();
    a.upsertProject({ ...project, pm: 'one' });
    a.save();
    expect(back()?.pm).toBe('one');
    expect(back()).not.toHaveProperty('pms');
  });

  it('what is no card is dropped from a damaged list, and the project stays', () => {
    const a = open();
    a.upsertProject({ ...project, pms: ['one'] });
    a.save();
    const set = (pms: unknown) => damage((raw) => void ((raw.projects as Record<string, unknown>[])[0].pms = pms));
    set(['one', 7, null, '', 'one', 'two']);
    expect(back()?.pms).toEqual(['one', 'two']);
    set('one');
    expect(back()).toMatchObject({ name: 'Repo' });
    expect(back()).not.toHaveProperty('pms');
  });

  it('are handed out as a copy', () => {
    const a = open();
    a.upsertProject({ ...project, pms: ['one'] });
    a.listProjects()[0].pms!.push('x');
    expect(a.listProjects()[0].pms).toEqual(['one']);
  });
});

describe('what is handed out is a copy', () => {
  it('changing it changes nothing until it is set', () => {
    const a = open();
    a.upsertSession(sess('pm'));
    a.setPmRecord(record('pm'));
    a.pmRecord('pm')!.job!.items.length = 0;
    a.getPmSettings().stageTemplates.length = 0;
    expect(a.pmRecord('pm')?.job?.items).toHaveLength(1);
    expect(a.getPmSettings().stageTemplates).toHaveLength(3);
  });
});

describe('a card that closes', () => {
  it('takes its jobs with it, and nothing is kept for a card that is not there', () => {
    const a = open();
    a.upsertSession(sess('pm'));
    a.setPmRecord(record('pm'));
    a.setPmRecord(record('ghost'));
    expect(a.pmRecord('ghost')).toBeUndefined();
    a.removeSession('pm');
    a.save();
    expect(fs.readFileSync(file, 'utf8')).not.toContain('Fix it');
  });
});

describe('bad data on disk', () => {
  it('costs the bad part only: the sessions, the good jobs and the good settings stay', () => {
    const a = open();
    a.upsertSession({ ...sess('pm'), pm: true });
    a.upsertSession({ ...sess('two'), pm: true });
    a.setPmRecord(record('pm'));
    a.save();
    damage((raw) => {
      (raw.sessions as Record<string, unknown>[])[1].pm = 'yes';
      (raw.pmRecords as unknown[]).push(null, { cardId: 'two', job: { id: 'x' }, past: 'y' }, { cardId: 'gone', job: {}, past: [] });
      raw.pmSettings = { atOnce: 'lots', mergePolicy: 'open-pr', stageTemplates: [{ id: 1 }] };
    });
    const b = open();
    expect(b.listSessions()).toHaveLength(2);
    expect(b.pmCards()).toEqual(['pm']);
    expect(b.pmRecord('pm')?.job?.items).toHaveLength(1);
    expect(b.pmRecord('two')).toBeUndefined();
    expect(b.getPmSettings()).toEqual({ ...pmDefaults(), mergePolicy: 'open-pr' });
  });

  it('of the wrong kind altogether is as if there were none', () => {
    const a = open();
    a.upsertSession(sess('pm'));
    a.save();
    for (const junk of [null, 7, 'x', [], {}]) {
      damage((raw) => {
        raw.pmSettings = junk;
        raw.pmRecords = junk;
      });
      const b = open();
      expect(b.getPmSettings()).toEqual(pmDefaults());
      expect(b.pmRecord('pm')).toBeUndefined();
      expect(b.listSessions()).toHaveLength(1);
    }
  });
});
