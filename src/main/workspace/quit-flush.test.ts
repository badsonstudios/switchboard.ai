import { describe, it, expect } from 'vitest';
import { flushAtQuit, QuitFlushLog, QuitFlushStore } from './quit-flush';

type Said = { level: 'info' | 'warn'; msg: string; fields?: Record<string, unknown> };

function recorder(): { log: QuitFlushLog; said: Said[] } {
  const said: Said[] = [];
  return {
    said,
    log: {
      info: (msg, fields) => said.push({ level: 'info', msg, fields }),
      warn: (msg, fields) => said.push({ level: 'warn', msg, fields }),
    },
  };
}

const cards = [
  { id: 'card-a', nativeSessionId: 'conv-new' },
  { id: 'card-b' },
];

// #1664: the quit says which conversation every card was bound to, and
// whether that reached the disk
describe('flushAtQuit', () => {
  it('saves, and logs every card with its bound conversation', () => {
    const { log, said } = recorder();
    let saves = 0;
    const store: QuitFlushStore = { save: () => (saves++, true), listSessions: () => cards };
    expect(flushAtQuit(store, log, 'window-close')).toBe(true);
    expect(saves).toBe(1);
    expect(said).toEqual([
      {
        level: 'info',
        msg: 'workspace saved at quit',
        fields: {
          stage: 'window-close',
          cards: [
            { card: 'card-a', conversation: 'conv-new' },
            { card: 'card-b', conversation: null },
          ],
        },
      },
    ]);
  });

  it('a save that did not land is a warning, with the same cards', () => {
    const { log, said } = recorder();
    expect(flushAtQuit({ save: () => false, listSessions: () => cards }, log, 'app-quit')).toBe(false);
    expect(said).toHaveLength(1);
    expect(said[0].level).toBe('warn');
    expect(said[0].msg).toBe('workspace NOT saved at quit');
    expect(said[0].fields?.stage).toBe('app-quit');
    expect(said[0].fields?.cards).toHaveLength(2);
  });

  it('never throws: a save that throws is a warning naming the error', () => {
    const { log, said } = recorder();
    const store: QuitFlushStore = {
      save: () => {
        throw new Error('disk gone');
      },
      listSessions: () => {
        throw new Error('also gone');
      },
    };
    expect(flushAtQuit(store, log, 'session-end')).toBe(false);
    expect(said[0]).toMatchObject({ level: 'warn', fields: { stage: 'session-end', cards: [], error: 'Error: disk gone' } });
  });

  it('a log that throws does not take the quit down', () => {
    const store: QuitFlushStore = { save: () => true, listSessions: () => [] };
    const angry: QuitFlushLog = {
      info: () => {
        throw new Error('log closed');
      },
      warn: () => {
        throw new Error('log closed');
      },
    };
    expect(flushAtQuit(store, angry, 'app-quit')).toBe(true);
  });
});
