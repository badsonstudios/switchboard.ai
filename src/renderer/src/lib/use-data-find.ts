// Ctrl+F in a view that is drawn from an index and not from a page (issue 2089):
// the table and the tree have most of a file off screen, or folded away, so the
// index is searched and the view goes to what was found.
import React from 'react';
import type { EditorViewContext, EditorViewFind, FindQuery } from '../extensibility/contributions';
import { MATCH_CAP, matcher, type DocumentMatch, type DocumentSearchResult } from './document-find';
import { sliced, type Work } from './sliced-work';

export interface Found<Hit> extends DocumentSearchResult {
  readonly hits: readonly Hit[];
}

/** Text kept either side of a match for the results list. */
const AROUND = 200;

/** Collects matches up to the cap. */
export class Finds<Hit> {
  private readonly matches: DocumentMatch[] = [];
  private readonly hits: Hit[] = [];
  private truncated = false;

  /** False when there is no room for this one, and the search is over. */
  add(hit: Hit, text: string, offset: number, length: number): boolean {
    if (this.hits.length >= MATCH_CAP) {
      this.truncated = true;
      return false;
    }
    const from = Math.max(0, offset - AROUND);
    this.matches.push({ text: text.slice(from, offset + length + AROUND), offset: offset - from, length });
    this.hits.push(hit);
    return true;
  }
  done(): Found<Hit> {
    return { matches: this.matches, hits: this.hits, truncated: this.truncated };
  }
}

/** @returns what to mark in the parts on screen, while something is searched for */
export function useDataFind<Source extends object, Hit>(options: {
  setFind: EditorViewContext['setFind'];
  /** null while there is nothing of the view's own on screen */
  source: Source | null;
  search: (source: Source, term: RegExp) => Work<Found<Hit>>;
  /** make this the current one, and bring it into view */
  reveal: (hit: Hit) => void;
}): RegExp | null {
  const { setFind, source } = options;
  const [term, setTerm] = React.useState<RegExp | null>(null);
  const now = React.useRef({ ...options, term });
  now.current = { ...options, term };

  React.useEffect(() => {
    if (!source) return;
    let running: AbortController | undefined;
    let hits: readonly Hit[] = [];
    // The file was written again under an open find bar. The bar searches it for
    // the same thing and goes to the first match, as after typing; but nobody
    // asked to be moved, so that one time the view stays where it is.
    let stay = now.current.term;
    const find: EditorViewFind = {
      search: async (query: FindQuery) => {
        running?.abort();
        const mine = (running = new AbortController());
        hits = [];
        const re = matcher(query.term, query);
        if (String(re) !== String(stay)) stay = null;
        const found = re && (await sliced(now.current.search(source, re), mine.signal));
        if (!found) return { matches: [], truncated: re !== null };
        hits = found.hits;
        if (hits.length === 0) stay = null;
        setTerm(re);
        return found;
      },
      reveal: (index) => {
        const hit = hits[index];
        if (hit === undefined) return false;
        if (stay) stay = null;
        else now.current.reveal(hit);
        return true;
      },
      clear: () => {
        running?.abort();
        hits = [];
        stay = null;
        setTerm(null);
      },
    };
    setFind(find);
    return () => {
      running?.abort();
      setFind(null);
    };
  }, [source, setFind]);

  return term;
}
