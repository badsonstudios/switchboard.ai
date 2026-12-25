// Whose worker is this, and does its PM session show what it asks (issue 2200)?
// What is drawn, and when it may be answered, is `WorkerAsks.test.tsx`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import type { PmRecord } from '../../../shared/pm';
import type { RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { resetPmRecordsForTest, setPmRecord } from './pm-records';
import { resetStartedForTest, setStartedBy } from './started-sessions';
import { pmOfWorker, startedByAnother } from './worker-asks';

const record = (cardId: string, workers: string[], state = 'running'): PmRecord =>
  ({
    cardId,
    past: [],
    job: {
      id: `job-${cardId}`,
      state,
      items: [{ id: '1', title: 'one', stage: 'Working', sessions: workers.map((w) => ({ cardId: w, name: w, purpose: 'work' })) }],
    },
  }) as unknown as PmRecord;
const row = (id: string, status = 'working'): RailSession =>
  ({ id, title: id, folder: `C:/p/${id}`, status, liveId: `live-${id}` }) as unknown as RailSession;
const request = (cardId: string): PermissionRequestDto =>
  ({ requestId: `r-${cardId}`, sessionId: `live-${cardId}`, cardId, tool: 'Bash', input: { command: 'ls' } });

const clear = (): void => {
  resetPmRecordsForTest();
  resetStartedForTest();
  sessionStore.setSessions([]);
  for (const r of [...sessionStore.getState().pendingPermissions]) sessionStore.removePendingPermission(r.requestId);
  for (const id of ['pm', 'pm2', 'w']) sessionStore.forgetPresentation(id);
};
beforeEach(() => {
  clear();
  sessionStore.setSessions([row('pm'), row('w', 'needs-permission')]);
  setPmRecord({ cardId: 'pm', record: record('pm', ['w']) });
});
afterEach(clear);

describe('pmOfWorker', () => {
  it('is the PM session of the running job, and shows only a request that is held', () => {
    expect(pmOfWorker('w')).toEqual({ cardId: 'pm', shows: false });
    sessionStore.addPendingPermission(request('w'));
    expect(pmOfWorker('w')).toEqual({ cardId: 'pm', shows: true });
    expect(pmOfWorker('pm')).toBeUndefined();
    expect(pmOfWorker('stranger')).toBeUndefined();
  });

  it.each(['ended', 'suspended', 'crashed-and-gone'])('a PM session that is %s shows nothing', (status) => {
    sessionStore.addPendingPermission(request('w'));
    sessionStore.setSessions([
      { ...row('pm', status), ...(status === 'crashed-and-gone' ? { liveId: undefined } : {}) },
      row('w', 'needs-permission'),
    ]);
    expect(pmOfWorker('w')).toEqual({ cardId: 'pm', shows: false });
    sessionStore.setSessions([row('w', 'needs-permission')]); // closed
    expect(pmOfWorker('w')).toEqual({ cardId: 'pm', shows: false });
  });

  it('it shows on the Session tab and on the Board, and on no other tab', () => {
    sessionStore.addPendingPermission(request('w'));
    for (const [view, shows] of [['pm-board', true], ['diff', false], ['history', false], ['feed', true]] as const) {
      sessionStore.setPresentation('pm', { view });
      expect(pmOfWorker('w'), view).toEqual({ cardId: 'pm', shows });
    }
  });

  it('a PM session that the user has never opened is not put up for it', () => {
    sessionStore.addPendingPermission(request('w'));
    sessionStore.setPresentation('pm', { unopened: true });
    expect(pmOfWorker('w')?.shows).toBe(false);
  });

  it('a finished job has no workers, and the running one of another PM session is found', () => {
    sessionStore.addPendingPermission(request('w'));
    setPmRecord({ cardId: 'pm', record: record('pm', ['w'], 'finished') });
    expect(pmOfWorker('w')).toBeUndefined();
    sessionStore.setSessions([row('pm'), row('pm2'), row('w', 'needs-permission')]);
    setPmRecord({ cardId: 'pm2', record: record('pm2', ['w']) });
    expect(pmOfWorker('w')).toEqual({ cardId: 'pm2', shows: true });
  });
});

describe('startedByAnother', () => {
  it('by the link of any session that starts one, or by the job record when the link is gone', () => {
    expect(startedByAnother('w')).toBe(true); // the record
    expect(startedByAnother('pm')).toBe(false);
    setStartedBy({ cardId: 'linked', startedBy: { cardId: 'orch', name: 'orch' } } as unknown as Parameters<typeof setStartedBy>[0]);
    expect(startedByAnother('linked')).toBe(true);
    // the job is over, and it is still a session that was started for it
    setPmRecord({ cardId: 'pm', record: record('pm', ['w'], 'finished') });
    expect(startedByAnother('w')).toBe(true);
  });
});
