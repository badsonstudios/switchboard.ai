// Find over a JSON file's names and values (issue 2089), folded away or not.
//
// The TEXT is searched, once, and each match is given to the name or value it is
// in. One that is in neither, the `": "` between them say, is not something the
// tree shows, and does not count. Source finds those.
import { BAD, LINES, isContainer, type JsonIndex } from './json-index';
import type { Work } from './sliced-work';
import { Finds, type Found } from './use-data-find';

export function* searchJson(index: JsonIndex, term: RegExp): Work<Found<number>> {
  const finds = new Finds<number>();
  const { text, start, end, keyStart, keyEnd, kind } = index;
  const top = index.count > 0 && kind[0] === LINES ? 1 : 0;
  const begins = (n: number): number => (keyStart[n] >= 0 ? keyStart[n] : start[n]);
  let turn = 0;
  for (const found of text.matchAll(term)) {
    turn += 1;
    if (turn % 1024 === 0) yield;
    const from = found.index;
    const to = from + found[0].length;
    // the last node that begins at or before the match: they are in that order
    let low = top;
    let high = index.count - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (begins(mid) <= from) low = mid;
      else high = mid - 1;
    }
    if (low >= index.count || begins(low) > from) continue;
    const inName = keyStart[low] >= 0 && to <= keyEnd[low];
    const inValue = from >= start[low] && to <= end[low] && (kind[low] === BAD || !isContainer(kind[low]));
    if (!inName && !inValue) continue;
    const [a, b] = inName ? [keyStart[low], keyEnd[low]] : [start[low], end[low]];
    // the neighbourhood only: a value can be the whole 2 MB
    const near = Math.max(a, from - 200);
    if (!finds.add(low, text.slice(near, Math.min(b, to + 200)), from - near, to - from)) break;
  }
  return finds.done();
}
