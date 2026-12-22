// A piece of a data file, as text (issue 2089): never markup, never a link, and
// with what is being searched for marked in it.
import React from 'react';

/** The most of one value that is put on the page. Source has all of it. */
export const MAX_SHOWN = 1_000;

export function DataText(props: { text: string; term: RegExp | null; most?: number }): React.JSX.Element {
  const { term } = props;
  const text = props.text.slice(0, props.most ?? MAX_SHOWN);
  if (!term) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const found of text.matchAll(term)) {
    if (found[0].length === 0) break;
    parts.push(text.slice(from, found.index), <mark key={found.index}>{found[0]}</mark>);
    from = found.index + found[0].length;
  }
  parts.push(text.slice(from));
  return <>{parts.map((part, i) => (typeof part === 'string' ? <React.Fragment key={`t${i}`}>{part}</React.Fragment> : part))}</>;
}
