import { describe, expect, it } from 'vitest';
import { OneMoreRead } from './one-more-read';

/** Reads that end when they are told to; each answers its own number. */
function reads() {
  const one = new OneMoreRead<number>();
  const running: Array<{ end(): void; fail(): void }> = [];
  let started = 0;
  const ask = (key = 'p'): Promise<number> =>
    one.ask(key, () => {
      const n = ++started;
      return new Promise((resolve, reject) => {
        running.push({ end: () => resolve(n), fail: () => reject(new Error(`read ${n}`)) });
      });
    });
  const settle = (): Promise<void> => new Promise((r) => setImmediate(r));
  return { ask, running, started: () => started, settle };
}

describe('OneMoreRead (issue 2376)', () => {
  it('requests during a read share exactly one more after it, and get ITS answer', async () => {
    const r = reads();
    const first = r.ask();
    const during = [r.ask(), r.ask(), r.ask()];
    expect(r.started()).toBe(1);
    r.running[0].end();
    expect(await first).toBe(1);
    await r.settle();
    expect(r.started()).toBe(2);
    r.running[1].end();
    expect(await Promise.all(during)).toEqual([2, 2, 2]);
    await r.settle();
    expect(r.started()).toBe(2);
  });

  it('a request during the one more gets another after that', async () => {
    const r = reads();
    void r.ask();
    void r.ask();
    r.running[0].end();
    await r.settle();
    const third = r.ask();
    r.running[1].end();
    await r.settle();
    expect(r.started()).toBe(3);
    r.running[2].end();
    expect(await third).toBe(3);
  });

  it('a request once all is over starts at once', async () => {
    const r = reads();
    const first = r.ask();
    r.running[0].end();
    await first;
    await r.settle();
    void r.ask();
    expect(r.started()).toBe(2);
  });

  it('a read that fails fails for its own callers only, and the next one still runs', async () => {
    const r = reads();
    const first = r.ask();
    const second = r.ask();
    r.running[0].fail();
    await expect(first).rejects.toThrow('read 1');
    await r.settle();
    r.running[1].end();
    expect(await second).toBe(2);
  });

  it('one key does not wait for another', () => {
    const r = reads();
    void r.ask('a');
    void r.ask('b');
    expect(r.started()).toBe(2);
  });
});
