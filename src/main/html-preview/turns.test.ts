import { expect, it } from 'vitest';
import { turns } from './turns';

it('runs so many at a time, in order, and gives a turn back whatever happens', async () => {
  const inTurn = turns(2);
  const began: number[] = [];
  const end: (() => void)[] = [];
  const all = [0, 1, 2, 3].map((n) =>
    inTurn(async () => {
      began.push(n);
      await new Promise<void>((resolve) => (end[n] = resolve));
      if (n === 0) throw new Error('no');
      return n;
    }).catch(() => 'failed')
  );
  const soon = (): Promise<void> => new Promise((r) => setTimeout(r));
  await soon();
  expect(began).toEqual([0, 1]);
  end[0]();
  await soon();
  expect(began).toEqual([0, 1, 2]);
  end[1]();
  end[2]();
  await soon();
  end[3]();
  expect(await Promise.all(all)).toEqual(['failed', 1, 2, 3]);
  expect(await inTurn(async () => 'free')).toBe('free');
});
