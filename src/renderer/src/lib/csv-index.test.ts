// What the table is drawn from (issue 2089).
import { describe, expect, it } from 'vitest';
import { cellAt, cellText, indexCsv, type CsvIndex } from './csv-index';
import { runNow } from './sliced-work';

const csv = (text: string, cut = false): CsvIndex => runNow(indexCsv(text, cut, false));
const tsv = (text: string): CsvIndex => runNow(indexCsv(text, false, true));
const BOM = String.fromCharCode(0xfeff);
const cells = (index: CsvIndex): string[][] =>
  Array.from({ length: index.rows }, (_, r) =>
    Array.from({ length: index.first[r + 1] - index.first[r] }, (_, c) => cellText(index, index.first[r] + c))
  );

describe('cells', () => {
  it('may hold separators, quotes and line breaks when they are quoted', () => {
    const index = csv('name,note\n"Smith, J","said ""hi"""\n"two\r\nlines",""\n');
    expect(cells(index)).toEqual([
      ['name', 'note'],
      ['Smith, J', 'said "hi"'],
      ['two\r\nlines', ''],
    ]);
    // the line each starts on, and a row after one of two lines
    expect([...csv('a,b\n"x\ny",1\nz,2').line]).toEqual([1, 2, 4]);
  });

  it('end the same under LF, CRLF and CR, with or without a last line break', () => {
    const want = [['a', 'b'], ['1', '2']];
    for (const text of ['a,b\n1,2', 'a,b\r\n1,2\r\n', 'a,b\r1,2\r', `${BOM}a,b\n1,2\n`]) expect(cells(csv(text))).toEqual(want);
  });

  it('are shown as written: spaces, zeros, formulas, addresses', () => {
    const row = ['007', ' 1.50 ', '=1+1', 'https://example.com', '1e400'];
    expect(cells(csv(`a,b,c,d,e\n${row.join(',')}`))[1]).toEqual(row);
  });

  it('may be missing or too many in a row, and an empty one is not a missing one', () => {
    const index = csv('a,b,c\n1\n1,2,3,4\n,,\n');
    expect(cells(index)).toEqual([['a', 'b', 'c'], ['1'], ['1', '2', '3', '4'], ['', '', '']]);
    expect(index.columns).toBe(4);
    expect(cellAt(index, 1, 1)).toBe(-1);
    expect(cellText(index, cellAt(index, 3, 2))).toBe('');
  });

  it('keep a quote that does not start them, and what follows a closing one', () => {
    expect(cells(csv('a,b\n5" pipe,"x"y\n'))[1]).toEqual(['5" pipe', 'xy']);
  });

  it('a quote that is never closed takes the rest, and its line is named', () => {
    const index = csv('a,b\n1,"oops\n2,3\n');
    expect(index.openQuote).toBe(2);
    expect(cells(index)[1]).toEqual(['1', 'oops\n2,3\n']);
    expect(csv('a,"b"').openQuote).toBe(0);
  });
});

describe('files', () => {
  it('that are empty have no rows', () => {
    for (const text of ['', BOM, '\r\n\n']) expect(csv(text)).toMatchObject({ rows: 0, columns: 0 });
  });

  it('may be one column, or only a header', () => {
    expect(cells(csv('name\nann\nbob\n'))).toEqual([['name'], ['ann'], ['bob']]);
    expect(cells(csv('id,name'))).toEqual([['id', 'name']]);
  });

  it('blank lines are not rows', () => {
    const index = csv('a,b\n\n1,2\r\n\r\n3,4\n');
    expect(cells(index)).toEqual([['a', 'b'], ['1', '2'], ['3', '4']]);
    expect([...index.line]).toEqual([1, 3, 5]);
  });

  it('cut off by the size limit lose the row they were cut in', () => {
    expect(cells(csv('a,b\n1,2\n3,"4', true))).toEqual([['a', 'b'], ['1', '2']]);
    expect(csv('a,b\n1,2\n3,"4', true).openQuote).toBe(0);
    expect(cells(csv('a,b\n1,2\n', true))).toHaveLength(2);
    expect(cells(csv('a,bcd', true))).toEqual([['a', 'bcd']]);
    // whole lines went with it: the quote that took them is named
    const stray = csv('a,b\n1,2\n3,"4\n5,6\n7,8', true);
    expect(cells(stray)).toEqual([['a', 'b'], ['1', '2']]);
    expect(stray.openQuote).toBe(3);
  });
});

describe('the separator', () => {
  const cases: [string, string, string][] = [
    ['commas', 'a,b\n1,2', ','],
    ['semicolons, with decimal commas', 'a;b\n1,5;2,5\n3,5;4,5', ';'],
    ['semicolons and decimal commas with no header', '1,5;2,5\n3,5;4,5', ';'],
    ['tabs in a .csv', 'a\tb\n1,0\t2', '\t'],
    ['pipes', 'a|b|c\n1|2|3', '|'],
    ['commas, a semicolon in one cell', 'a,b\n1;0,2\n3,4', ','],
    ['commas, semicolons only in quotes', '"a;b",c\n"1;2",3', ','],
    ['uneven rows: what cuts the header most', 'a,b,c\n1\n1,2;3', ','],
    ['a header and nothing else', 'a;b;c', ';'],
    ['one column', 'name\nann', ','],
  ];
  for (const [what, text, want] of cases) it(`${what}: ${JSON.stringify(want)}`, () => expect(csv(text).separator).toBe(want));

  it('is what a sep= line says, and that line is not a row', () => {
    const index = csv('sep=;\r\na,b;c\r\n1,2;3');
    expect(index.separator).toBe(';');
    expect(cells(index)).toEqual([['a,b', 'c'], ['1,2', '3']]);
    expect([...index.line]).toEqual([2, 3]);
  });

  it('is a tab in a .tsv, whatever is in it', () => {
    expect(cells(tsv('a,b\tc\n1;2\t3'))).toEqual([['a,b', 'c'], ['1;2', '3']]);
  });
});
