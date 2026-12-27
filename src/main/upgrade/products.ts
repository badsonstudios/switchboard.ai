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

const same = (file: string, text: string): boolean => {
  try {
    return fs.readFileSync(file, 'utf8') === text;
  } catch {
    return false;
  }
};

/** Write it where nothing is, and answer where that was. A start that was stopped after this finds its own file. */
export function writeProducts(dataDir: string, text: string): string {
  const dir = path.join(dataDir, OPERATOR_FOLDER);
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(dir, n === 1 ? PRODUCTS_FILE : `products-${n}.md`);
    const tmp = `${file}.tmp`;
    if (same(file, text)) {
      fs.rmSync(tmp, { force: true });
      return file;
    }
    if (fs.existsSync(file)) continue;
    fs.writeFileSync(tmp, text, { flush: true });
    // refuses a name that is taken, which a rename would not
    try {
      fs.linkSync(tmp, file);
    } catch (err) {
      // a disk without links: nobody else writes here, and the name was free a moment ago
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return file;
  }
}
