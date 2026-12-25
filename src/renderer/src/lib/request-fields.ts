// Everything a held request says, uncut (issues 2203 and 2216).
//
// For the window that shows all of it. It knows no tool and drops nothing: a
// field nobody here has heard of is one more entry, and so is one deep inside.
import { fieldText } from './permission-batches';

export interface RequestField {
  /** where it stands in the request: `command`, `edits[0].old_string` */
  name: string;
  /** a text as it is, with its line breaks; anything else as JSON */
  text: string;
}

export function requestFields(value: unknown, name = ''): RequestField[] {
  if (typeof value === 'string' && value !== '') return [{ name, text: value }];
  if (value !== null && typeof value === 'object') {
    const inside: Array<[string, unknown]> = Array.isArray(value)
      ? value.map((v, i) => [`${name}[${i}]`, v])
      : Object.entries(value).map(([k, v]) => [name === '' ? k : `${name}.${k}`, v]);
    if (inside.length > 0) return inside.flatMap(([n, v]) => requestFields(v, n));
    // an empty list or object is something it says, except for the request itself
    if (name === '') return [];
  }
  return [{ name, text: fieldText(value) }];
}
