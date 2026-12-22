// What the tree is drawn from (issue 2089): positions in the text, for exactly
// the files `JSON.parse` takes, and a fault with a place for the rest.
import { describe, expect, it } from 'vitest';
import {
  BAD,
  carryOpen,
  faultOf,
  indexJson,
  indexJsonLines,
  isContainer,
  openAll,
  openAround,
  openAtFirst,
  placeOf,
  rowOf,
  sameNode,
  treeRows,
  type JsonIndex,
} from './json-index';
import { runNow } from './sliced-work';

const json = (text: string, cut = false): JsonIndex => runNow(indexJson(text, cut));
const jsonl = (text: string, cut = false): JsonIndex => runNow(indexJsonLines(text, cut));
const BOM = String.fromCharCode(0xfeff);
const BACKSLASH = String.fromCharCode(92);

/** The rows of a tree with `open` open, as text: depth, name, and the value as written. */
function drawn(index: JsonIndex, open = openAll(index)): string[] {
  const rows = treeRows(index, open);
  return Array.from({ length: rows.count }, (_, r) => {
    const n = rows.node[r];
    const key = index.keyStart[n] >= 0 ? `${index.text.slice(index.keyStart[n], index.keyEnd[n])}: ` : '';
    const value = isContainer(index.kind[n]) ? `(${index.size[n]})` : index.text.slice(index.start[n], index.end[n]);
    return `${'  '.repeat(rows.depth[r])}${key}${value}`;
  });
}
const nodeOf = (index: JsonIndex, value: string): number => {
  const at = index.text.indexOf(value);
  for (let n = 0; n < index.count; n += 1) if (index.start[n] === at) return n;
  throw new Error(`no node at ${value}`);
};

describe('a JSON file', () => {
  it('is drawn as written: big and odd numbers, a repeated name, names that look like numbers, their order', () => {
    const index = json('{"id": 9007199254740993, "one": 1.0, "big": 1e400, "10": -0, "2": "a", "id": null}');
    expect(index.problem).toBeNull();
    expect(drawn(index)).toEqual([
      '(6)',
      '  "id": 9007199254740993',
      '  "one": 1.0',
      '  "big": 1e400',
      '  "10": -0',
      '  "2": "a"',
      '  "id": null',
    ]);
  });

  it('keeps escapes as they are written', () => {
    const text = `["a${BACKSLASH}n${BACKSLASH}u00e9${BACKSLASH}"b"]`;
    expect(drawn(json(text))[1]).toBe(`  ${text.slice(1, -1)}`);
  });

  it('may be one value, start with a BOM, and hold empty things', () => {
    expect(drawn(json('42'))).toEqual(['42']);
    expect(drawn(json(`${BOM}{"a":{},"b":[]}\r\n`))).toEqual(['(2)', '  "a": (0)', '  "b": (0)']);
  });

  it('that is empty is called empty', () => {
    for (const text of ['', ' \r\n\t', BOM]) expect(json(text).problem?.fault).toBe('empty');
  });

  const faults: [string, string, string][] = [
    ['{"a": 1', 'end', ''],
    ['{"a": "b', 'end', ''],
    ['{"a": 1 "b": 2}', 'comma', '"b"'],
    ['[1 2]', 'comma', '2]'],
    ['[1}', 'comma', '}'],
    ['{"a" 1}', 'colon', '1}'],
    ['{a: 1}', 'key', 'a:'],
    ["{'a': 1}", 'key', "'a'"],
    ['{"a": }', 'value', '}'],
    ['{"a": undefined}', 'value', 'undefined'],
    ['[1,,2]', 'value', ',2]'],
    ['[NaN]', 'value', 'NaN'],
    ['[01]', 'number', '01'],
    ['[1.]', 'number', '1.'],
    ['[.5]', 'value', '.5'],
    ['[+1]', 'value', '+1'],
    ['[0x1F]', 'number', '0x1F'],
    ['["a\nb"]', 'string', '"a'],
    ['["a\tb"]', 'control', '\tb'],
    [`["${BACKSLASH}x"]`, 'escape', `${BACKSLASH}x`],
    [`["${BACKSLASH}u00g0"]`, 'escape', `${BACKSLASH}u`],
    ['{} {}', 'extra', ' {}'],
    ['{} /* never', 'comment', '/*'],
  ];
  for (const [text, fault, at] of faults) {
    it(`${JSON.stringify(text)} is wrong: ${fault}`, () => {
      const { problem } = json(text);
      expect(problem?.fault).toBe(fault);
      expect(problem?.at).toBe(at === '' ? text.length : text.indexOf(at) + (at.startsWith(' ') ? 1 : 0));
    });
  }

  it('is accepted exactly when JSON.parse accepts it, comments and trailing commas apart', () => {
    // a fixed seed: a failure has to be the same failure tomorrow
    let seed = 20891221;
    const random = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const pieces = ['{', '}', '[', ']', ',', ':', '"a"', '"b":', '1', '-0.5e+3', '01', 'true', 'nul', ' ', '\n', '"', BACKSLASH, '{"k":[1,{}]}'];
    let good = 0;
    const differ: string[] = [];
    for (let i = 0; i < 30_000; i += 1) {
      const text = Array.from({ length: 1 + random(7) }, () => pieces[random(pieces.length)]).join('');
      const index = json(text);
      if (index.extras.trailingComma >= 0) continue;
      let parses = true;
      try {
        JSON.parse(text);
      } catch {
        parses = false;
      }
      if (parses) good += 1;
      if ((index.problem === null) !== parses) differ.push(text);
    }
    expect(differ).toEqual([]);
    expect(good).toBeGreaterThan(1_000);
  });

  it('may have comments and trailing commas, and says where the first is', () => {
    const text = '// tsconfig\n{\n  "a": [1, 2,], /* why */ "b": 3,\n}';
    const index = json(text);
    expect(index.problem).toBeNull();
    expect(drawn(index)).toEqual(['(2)', '  "a": (2)', '    1', '    2', '  "b": 3']);
    expect(index.extras).toEqual({ comment: 0, trailingComma: text.indexOf(',]') });
    expect(json('{"a": "// not one"}').extras).toEqual({ comment: -1, trailingComma: -1 });
  });

  it('a million levels deep is only a long list', () => {
    const deep = 1_000_000;
    const index = json('['.repeat(deep) + ']'.repeat(deep));
    expect(index.problem).toBeNull();
    const rows = treeRows(index, openAll(index));
    expect(rows.count).toBe(deep);
    expect(rows.depth[deep - 1]).toBe(deep - 1);
  });

  it('cut off anywhere at all is not called wrong', () => {
    const whole = '{"a": [1, -2.5e3, true], /* why */ "b\\u0041": {"c": null}, // so\n "d": "x\\n"} // end';
    for (let to = 1; to <= whole.length; to += 1) {
      expect([to, runNow(indexJson(whole.slice(0, to), true)).problem]).toEqual([to, null]);
    }
  });

  it('cut off by the size limit is not called wrong, and says which parts go on', () => {
    const whole = `{"list": [1, 234], "name": "abc", "x": {"y": true, "z": -1.5e3}, "e": "${BACKSLASH}u00e9"}`;
    for (let n = 1; n < whole.length; n += 1) {
      const index = json(whole.slice(0, n), true);
      expect(index.problem, whole.slice(0, n)).toBeNull();
      expect(index.unfinished[0]).toBe(1);
    }
    const index = json('{"a": [1, 23', true);
    expect(drawn(index)).toEqual(['(1)', '  "a": (2)', '    1', '    23']);
    expect([...index.unfinished]).toEqual([1, 1, 0, 1]);
    // what is wrong before the cut is still wrong
    expect(json('{"a" 1, "b', true).problem?.fault).toBe('colon');
  });
});

describe('a JSON Lines file', () => {
  it('is a list of lines, whatever ends them, and blank ones are passed over', () => {
    const index = jsonl(`${BOM}{"a":1}\r\n\r\n[2,3]\n  \n"x"\r7`);
    expect(drawn(index)).toEqual(['(1)', '  "a": 1', '(2)', '  2', '  3', '"x"', '7']);
    expect([...index.line]).toEqual([1, 3, 5, 6]);
    expect(drawn(index, openAtFirst(index))).toEqual(['(1)', '(2)', '"x"', '7']);
  });

  it('marks a line that is not JSON, and only that one', () => {
    const text = '{"a":1}\n{"a":{"b":2}, oops\n{"a":3}\n{"a":1,}\n// no\n';
    const index = jsonl(text);
    expect(index.problem).toBeNull();
    expect(drawn(index, openAtFirst(index))).toEqual(['(1)', '{"a":{"b":2}, oops', '(1)', '{"a":1,}', '// no']);
    const badOnes = [...index.kind].flatMap((k, n) => (k === BAD ? [n] : []));
    expect(badOnes.map((n) => faultOf(index, n))).toEqual([
      { fault: 'key', at: text.indexOf('oops') },
      { fault: 'key', at: text.indexOf(',}') + 1 },
      { fault: 'value', at: text.indexOf('//') },
    ]);
    expect(index.bad).toBe(3);
    expect(index.size[0]).toBe(5);
  });

  it('with nothing in it has no lines', () => {
    expect(jsonl('').size[0]).toBe(0);
    expect(jsonl('\n\n').size[0]).toBe(0);
  });

  it('cut off by the size limit does not mark the line it was cut in', () => {
    const index = jsonl('{"a":1}\n{"b":"cd', true);
    expect(index.bad).toBe(0);
    expect([...index.unfinished]).toEqual([0, 0, 0, 1, 1]);
  });
});

it('a place is counted in lines the way the editor counts them', () => {
  const text = 'a\r\nb\rc\nd';
  expect(placeOf(text, text.indexOf('d'))).toEqual({ line: 4, column: 1 });
  expect(placeOf(text, 0)).toEqual({ line: 1, column: 1 });
  expect(placeOf('ab', 1)).toEqual({ line: 1, column: 2 });
});

describe('the rows on show', () => {
  it('leave out what is shut, and find a node once what it is in is open', () => {
    const index = json('{"a": {"b": [10, 20]}, "c": 3}');
    const shut = openAtFirst(index);
    expect(drawn(index, shut)).toEqual(['(2)', '  "a": (1)', '  "c": 3']);
    const twenty = nodeOf(index, '20');
    expect(rowOf(treeRows(index, shut), twenty)).toBe(-1);
    const rows = treeRows(index, openAround(index, shut, twenty));
    expect(rowOf(rows, twenty)).toBe(4);
    expect(rows.position[4]).toBe(1);
  });
});

describe('a file written again', () => {
  const carried = (was: JsonIndex, names: string[], now: JsonIndex): string[] => {
    const open = openAtFirst(was);
    for (const name of names) open[nodeOf(was, name)] = 1;
    return drawn(now, runNow(carryOpen(was, open, now)));
  };

  it('keeps open what was open, by name, when things move and new ones come', () => {
    const was = json('{"a": {"x": [1]}, "b": {"y": 2}}');
    const now = json('{"new": {"n": 0}, "b": {"y": 2}, "a": {"w": 0, "x": [1, 5]}}');
    expect(carried(was, ['{"x"', '[1]'], now)).toEqual([
      '(3)',
      '  "new": (1)',
      '  "b": (1)',
      '  "a": (2)',
      '    "w": 0',
      '    "x": (2)',
      '      1',
      '      5',
    ]);
  });

  it('tells two of the same name apart', () => {
    const text = '{"a": {"x": 1}, "a": {"x": 2}}';
    expect(carried(json(text), ['{"x": 2'], json(`{"z": 0, ${text.slice(1)}`))).toEqual([
      '(3)',
      '  "z": 0',
      '  "a": (1)',
      '  "a": (1)',
      '    "x": 2',
    ]);
  });

  it('keeps a line open while lines are added after it', () => {
    const text = '{"a":1}\n{"b":2}\n';
    expect(carried(jsonl(text), ['{"b"'], jsonl(`${text}{"c":3}\n`))).toEqual(['(1)', '(1)', '  "b": 2', '(1)']);
  });

  it('is found among a great many of the same name, a different one first', () => {
    const many = Array.from({ length: 200_000 }, () => '"a":[0]').join(',');
    const was = json(`{${many}}`);
    const open = openAtFirst(was);
    open[was.count - 2] = 1;
    const now = json(`{"b":0,${many}}`);
    const out = runNow(carryOpen(was, open, now));
    expect(out[now.count - 2]).toBe(1);
    expect(out.reduce((sum, one) => sum + one, 0)).toBe(2);
  });

  it('that became another kind of thing starts shut', () => {
    expect(carried(json('{"a": {"x": 1}}'), ['{"x"'], json('{"a": [[1]]}'))).toEqual(['(1)', '  "a": (1)']);
  });

  it('has the same node, or the nearest one around where it was', () => {
    const was = json('{"a": {"x": [1, 2]}, "a": 5}');
    const now = json('{"b": 0, "a": {"x": [7, 8]}, "a": 6}');
    expect(sameNode(was, nodeOf(was, '2]'), now)).toBe(nodeOf(now, '8]'));
    expect(sameNode(was, nodeOf(was, '5'), now)).toBe(nodeOf(now, '6'));
    const less = json('{"a": {"x": [7]}}');
    expect(sameNode(was, nodeOf(was, '2]'), less)).toBe(nodeOf(less, '[7]'));
    expect(sameNode(was, nodeOf(was, '5'), less)).toBe(0);
  });
});
