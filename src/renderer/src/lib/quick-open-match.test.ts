import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { indexFiles, parseFileQuery, rankFiles, type FileHit } from './quick-open-match';
import { noteOpenedFile, recentUnder, resetRecentFiles } from './recent-files';

const FILES = [
  'src/Payments/PayoutHandler.cs',
  'src/Payments/PayoutHandlerTests.cs',
  'src/Payments/PaymentHandler.cs',
  'src/main/fs/ipc.ts',
  'src/main/git/git-service.ts',
  'src/renderer/InlinePreviewCard.tsx',
  'src/renderer/index.ts',
  'docs/manual/21-files.md',
  'tools/pack_android.py',
  'README.md',
];
const index = indexFiles(FILES);
const find = (query: string, recent: string[] = [], files = index): FileHit[] =>
  rankFiles(files, query, recent, 100).hits;
const best = (query: string): string | undefined => find(query)[0]?.path;
/** what is drawn bold */
const bold = (h: FileHit): string =>
  h.dirHits.map((i) => h.dir[i]).join('') + '|' + h.nameHits.map((i) => h.name[i]).join('');

describe('finding a file by part of its name', () => {
  it.each([
    // the issue's own example, which also reads as "pack_ANDroid.py" and does not win
    ['pyhand', 'src/Payments/PayoutHandler.cs'],
    ['PayoutHandler', 'src/Payments/PayoutHandler.cs'],
    ['handlertests', 'src/Payments/PayoutHandlerTests.cs'],
    ['ph.cs', 'src/Payments/PayoutHandler.cs'],
    // a whole name beats three humps that spell it
    ['ipc', 'src/main/fs/ipc.ts'],
    ['ipct', 'src/main/fs/ipc.ts'],
    // letters that only the folders and the name have together
    ['fsipc', 'src/main/fs/ipc.ts'],
    ['main/git', 'src/main/git/git-service.ts'],
    ['main\\git', 'src/main/git/git-service.ts'],
    ['21files', 'docs/manual/21-files.md'],
    ['readme', 'README.md'],
  ])('%s finds %s', (typed, path) => {
    expect(best(parseFileQuery(typed, 'C:\\p').text)).toBe(path);
  });

  it('drops what does not have the letters in that order', () => {
    expect(find('zzz')).toEqual([]);
    expect(find('dnah')).toEqual([]);
    expect(find('readmex')).toEqual([]);
  });

  it('marks the letters it matched, in the name and in the folder', () => {
    const [payout] = find('pyhand');
    expect(payout).toMatchObject({ name: 'PayoutHandler.cs', dir: 'src/Payments', dirHits: [] });
    // the H of Handler, not a later or an earlier h
    expect(payout.nameHits).toEqual([0, 2, 6, 7, 8, 9]);
    const [ipc] = find('fsipc');
    expect(bold(ipc)).toBe('fs|ipc');
    expect(ipc.dirHits).toEqual([9, 10]);
  });

  it('says how many matched, when it shows fewer', () => {
    const many = indexFiles(Array.from({ length: 30 }, (_, i) => `f${i}.ts`));
    const r = rankFiles(many, 'f', [], 10);
    expect(r.hits).toHaveLength(10);
    expect(r.total).toBe(30);
  });

  it('keeps its positions right beside a letter whose lower case is longer', () => {
    const [h] = find('stan', [], indexFiles([`${String.fromCharCode(0x130)}stanbul.txt`]));
    expect(h.nameHits).toEqual([1, 2, 3, 4]);
  });

  it('ranks fifty thousand files inside a keystroke', () => {
    const lots = indexFiles(
      Array.from({ length: 50_000 }, (_, i) => `src/module${i % 300}/feature-area/SomeComponentName${i}.tsx`)
    );
    const started = performance.now();
    const rounds = 5;
    for (let i = 0; i < rounds; i += 1) find('somecomp', [], lots);
    // generous on purpose: this is here to catch an accidental square, not to time it
    expect((performance.now() - started) / rounds).toBeLessThan(1500);
  });
});

describe('recently opened files', () => {
  beforeEach(() => {
    resetRecentFiles();
    (globalThis as { switchboard?: unknown }).switchboard = { platform: 'win32' };
  });
  afterEach(() => {
    delete (globalThis as { switchboard?: unknown }).switchboard;
  });

  it('come first when they match, and are the list before anything is typed', () => {
    const recent = ['src/Payments/PaymentHandler.cs', 'README.md'];
    expect(find('hand', recent)[0]).toMatchObject({ path: 'src/Payments/PaymentHandler.cs', recent: true });
    expect(find('hand', recent)[1].recent).toBe(false);
    expect(find('readme', recent)).toHaveLength(1);
    expect(find('', recent).map((h) => h.path)).toEqual([
      ...recent,
      ...index.map((f) => f.path).filter((p) => !recent.includes(p)),
    ]);
  });

  it('do not come before a file named in full, nor for letters scattered over their folders', () => {
    // `git` is in the path of this one, and in the name of the other
    expect(find('git', ['src/main/fs/ipc.ts', 'src/renderer/InlinePreviewCard.tsx'])[0].path).toBe(
      'src/main/git/git-service.ts'
    );
    const two = indexFiles(['a/index.test.ts', 'b/index.ts', 'c/index.ts']);
    const order = (recent: string[]): string[] => rankFiles(two, 'index.ts', recent, 9).hits.map((h) => h.path);
    expect(order(['a/index.test.ts'])).toEqual(['b/index.ts', 'c/index.ts', 'a/index.test.ts']);
    expect(order(['c/index.ts'])[0]).toBe('c/index.ts');
    // with a folder in the question, the folders are what was asked about
    expect(find('main/ipc', ['src/main/fs/ipc.ts'])[0].path).toBe('src/main/fs/ipc.ts');
  });

  it('are the ones in this folder that still exist, newest first, whatever the spelling', () => {
    noteOpenedFile('C:\\p\\README.md');
    noteOpenedFile('C:/p/src/main/fs/ipc.ts');
    noteOpenedFile('C:\\p\\deleted.md');
    noteOpenedFile('C:\\p2\\README.md');
    noteOpenedFile('c:\\P\\readme.md');
    expect(recentUnder('C:\\p', index)).toEqual(['README.md', 'src/main/fs/ipc.ts']);
    expect(recentUnder('C:\\other', index)).toEqual([]);
  });
});

describe('what was typed', () => {
  const at = (raw: string, folder = 'C:\\repo') => parseFileQuery(raw, folder);

  it.each([
    ['PayoutHandler.cs:20', { text: 'PayoutHandler.cs', line: 20 }],
    ['PayoutHandler.cs:20:7', { text: 'PayoutHandler.cs', line: 20, column: 7 }],
    ['Program.cs(12,25)', { text: 'Program.cs', line: 12, column: 25 }],
    // still typing the number
    ['a.cs:', { text: 'a.cs' }],
    ['a.cs:0', { text: 'a.cs' }],
    ['pay hand', { text: 'payhand' }],
    [':20', { text: '', line: 20 }],
    // a name Windows gives a copy, not line 2
    ['Copy (2)', { text: 'Copy(2)' }],
    // pasted whole
    ['C:\\Repo\\src\\a.ts:3', { text: 'src/a.ts', line: 3 }],
    ['./src/a.ts', { text: 'src/a.ts' }],
  ])('%s', (raw, want) => {
    expect(at(raw)).toEqual(want);
  });

  it('keeps the end of a very long path, which is the file', () => {
    const deep = `src/${'com/example/payments/'.repeat(8)}`;
    const files = indexFiles([`${deep}Abc.java`, `${deep}PayoutHandler.java`]);
    const { text, line } = at(`${deep}PayoutHandler.java:20`);
    expect(line).toBe(20);
    expect(rankFiles(files, text, [], 9).hits.map((h) => h.name)).toEqual(['PayoutHandler.java']);
  });

  it('cuts a pasted path down on a folder spelled with slashes too', () => {
    expect(at('/home/me/p/src/a.ts:3', '/home/me/p')).toEqual({ text: 'src/a.ts', line: 3 });
  });
});
