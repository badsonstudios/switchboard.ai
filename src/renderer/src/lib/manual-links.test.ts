// @vitest-environment jsdom
// Every link in the manual that names a section has that section (issue 2172).
// A dead one is silent: the click scrolls nowhere. `packaging.test.ts` checks
// the pages the links name; the ids here are the viewer's own (`slugify`).
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { slugify } from './document-render';

const DIR = path.join(process.cwd(), 'docs/manual');

/** The headings' ids and the links of one page, without what is inside a code block. */
function read(file: string): { ids: Set<string>; links: string[] } {
  const text = fs.readFileSync(path.join(DIR, file), 'utf8').replace(/^(```+|~~~+).*?^\1/gms, '');
  const ids = new Set<string>();
  const seen = new Map<string, number>();
  for (const [, heading] of text.matchAll(/^#{1,6} (.+)$/gm)) {
    const id = slugify(heading);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    ids.add(n === 0 ? id : `${id}-${n}`);
  }
  return { ids, links: [...text.matchAll(/\]\(([^)\s]+)[^)]*\)/g)].map((m) => m[1]) };
}

describe('links to a section of the manual', () => {
  it('each lands on a heading that is there', () => {
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.md') && f !== '_template.md');
    const pages = new Map(files.map((f) => [f, read(f)]));
    let checked = 0;
    const dead: string[] = [];
    for (const [file, { links }] of pages) {
      for (const link of links) {
        const [target, section] = link.split('#');
        const to = pages.get(target === '' ? file : target);
        // a web address, or a page that is not there (`packaging.test.ts`)
        if (!section || !to) continue;
        checked++;
        if (!to.ids.has(decodeURIComponent(section))) dead.push(`${file} -> ${link}`);
      }
    }
    // there are such links: finding none would pass everything
    expect(checked).toBeGreaterThan(50);
    expect(dead).toEqual([]);
  });
});
