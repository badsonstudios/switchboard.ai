// `products.md`, out of the project groups there were (issue 2260; DESIGN 5.40
// part H). The Operator (issue 2261) reads it and changes it when it is told to;
// Switchboard writes it this once, and never reads it.
//
// THE OPERATOR'S FOLDER is `operator` in the data folder. A file that is there is
// somebody's: ours goes beside it under another name, and nothing is replaced.
import fs from 'fs';
import path from 'path';
import type { ProjectRecord } from '../../shared/projects';

export const OPERATOR_FOLDER = 'operator';
export const PRODUCTS_FILE = 'products.md';

export function productsText(groups: readonly { name: string; projects: readonly Pick<ProjectRecord, 'name' | 'primaryPath'>[] }[]): string {
  return [
    '# Products',
    '',
    'Which projects make up one product: the name of the product, and its projects under it. You can change this file.',
    '',
    ...groups.flatMap((g) => [`## ${g.name}`, '', ...g.projects.map((p) => `- ${p.name.replace(/\s+/g, ' ').trim()} (${p.primaryPath})`), '']),
  ].join('\n');
}

/** Write it where nothing is, and answer where that was. A start that was stopped in the middle of this finds its own file. */
export function writeProducts(dataDir: string, text: string): string {
  const dir = path.join(dataDir, OPERATOR_FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(dir, n === 1 ? PRODUCTS_FILE : `products-${n}.md`);
    let there: string | undefined;
    try {
      // one that somebody has open throws, and is asked again: it may be our own
      there = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (there === text) return file;
    // the beginning of it: ours, half written. Whoever's it is, all of it is in the new one too
    if (there !== undefined && !text.startsWith(there)) continue;
    // straight to its name, so that there is nothing to rename or remove (`patience.ts`)
    fs.writeFileSync(file, text, { flush: true, flag: there === undefined ? 'wx' : 'w' });
    return file;
  }
}
