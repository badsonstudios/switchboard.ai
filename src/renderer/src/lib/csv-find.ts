// Find over a table's cells (issue 2089), as they are shown and not as they are
// quoted in the file.
import { cellText, type CsvIndex } from './csv-index';
import type { Work } from './sliced-work';
import { Finds, type Found } from './use-data-find';

export interface CellPlace {
  readonly row: number;
  readonly column: number;
}

export function* searchCsv(index: CsvIndex, term: RegExp): Work<Found<CellPlace>> {
  const finds = new Finds<CellPlace>();
  for (let row = 0; row < index.rows; row += 1) {
    for (let cell = index.first[row]; cell < index.first[row + 1]; cell += 1) {
      if (cell % 512 === 0) yield;
      if (index.start[cell] === index.end[cell]) continue;
      const text = cellText(index, cell);
      for (const found of text.matchAll(term)) {
        const place = { row, column: cell - index.first[row] };
        if (!finds.add(place, text, found.index, found[0].length)) return finds.done();
      }
    }
  }
  return finds.done();
}
