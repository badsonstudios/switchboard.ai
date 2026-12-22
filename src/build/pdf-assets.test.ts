import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { pdfAssets, pdfPackageDir } from './pdf-assets';

const dir = pdfPackageDir(process.cwd());

describe('the files shipped beside pdf.js (issue 2088)', () => {
  const names = pdfAssets(dir).map((a) => a.name);

  it('are the character maps, the fonts, the two decoders and the licences', () => {
    expect(names).toContain('LICENSE');
    expect(names).toContain('cmaps/UniJIS-UTF16-H.bcmap');
    expect(names).toContain('standard_fonts/LiberationSans-Regular.ttf');
    expect(names).toContain('standard_fonts/LICENSE_LIBERATION');
    expect(names).toContain('wasm/openjpeg_nowasm_fallback.js');
    expect(names).toContain('wasm/jbig2_nowasm_fallback.js');
    expect(names).toContain('wasm/LICENSE_OPENJPEG');
  });

  it('leave out WebAssembly and the script sandbox', () => {
    expect(names.filter((n) => /[.]wasm$|quickjs/i.test(n))).toEqual([]);
  });

  // The option that turned script evaluation off is gone because the evaluator
  // is. If an upgrade brings one back, this says so before it ships.
  it.each(['build/pdf.mjs', 'build/pdf.worker.mjs'])('%s cannot turn text into code', (name) => {
    const code = readFileSync(path.join(dir, name), 'utf8');
    expect(code).not.toMatch(/\bnew Function\s*\(/);
    expect(code).not.toMatch(/(?<![\w.$])eval\s*\(/);
  });
});
