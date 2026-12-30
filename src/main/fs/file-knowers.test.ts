// Which sessions are told about a file the user changed (E43 step 6c).
import path from 'path';
import { describe, expect, it } from 'vitest';
import type { FeedBlock } from '../feed/blocks';
import { knowersOf, type RunningSession } from './file-knowers';

const ROOT = path.resolve('/p');
const REAL = path.join(ROOT, 'src', 'a.ts');
const block = (tool: Partial<NonNullable<FeedBlock['tool']>>): FeedBlock =>
  ({ kind: 'tool', tool: { name: 'Read', category: 'read', summary: '', ...tool } }) as unknown as FeedBlock;
const session = (blocks: FeedBlock[], folder = ROOT, id = 'l1'): RunningSession => ({
  liveId: id,
  writer: { session: `card-${id}`, name: `name-${id}` },
  folder,
  blocks,
});
const asIs = (f: string): string => f;

describe('knowersOf', () => {
  it('a session that read or changed it, and by the name it has in that session’s folder', () => {
    const told = knowersOf(
      REAL,
      [
        session([block({ filePath: REAL })]),
        session([block({ editPath: 'src/a.ts' })], ROOT, 'l2'),
        session([block({ filePath: path.join(ROOT, 'src', 'b.ts') })], ROOT, 'l3'),
        session([block({ filePath: REAL })], path.resolve('/elsewhere'), 'l4'),
      ],
      asIs
    );
    expect(told).toEqual([
      { liveId: 'l1', card: 'card-l1', name: 'name-l1', file: 'src/a.ts' },
      { liveId: 'l2', card: 'card-l2', name: 'name-l2', file: 'src/a.ts' },
      { liveId: 'l4', card: 'card-l4', name: 'name-l4', file: REAL.split(path.sep).join('/') },
    ]);
  });

  it('a session whose one call changed several files knows each of them (issue 2347)', () => {
    const others = ['b.ts', 'c.ts'].map((f) => path.join(ROOT, 'src', f));
    const patch = block({ category: 'edit', filePath: others[0], editPath: others[0], files: [others[0], REAL, others[1]] });
    expect(knowersOf(REAL, [session([patch])], asIs).map((k) => k.liveId)).toEqual(['l1']);
  });

  it('not one that failed to read it, or read another file of that name', () => {
    const other = path.join(ROOT, 'old', 'a.ts');
    const told = knowersOf(REAL, [session([block({ filePath: REAL, failed: true }), block({ filePath: other })])], asIs);
    expect(told).toEqual([]);
  });

  it('asks the disk about each file once, and only those with the same name', () => {
    const asked: string[] = [];
    const blocks = Array.from({ length: 1000 }, (_v, i) => block({ filePath: i % 2 ? REAL : path.join(ROOT, `${i}.ts`) }));
    knowersOf(path.join(ROOT, 'other', 'a.ts'), [session(blocks)], (f) => (asked.push(f), f));
    expect(asked).toEqual([REAL]);
  });
});
