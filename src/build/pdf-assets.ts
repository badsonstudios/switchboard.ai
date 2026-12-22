/**
 * The files pdf.js fetches by NAME at runtime (E43 step 4a, §5.37): the
 * character maps CJK documents need, the fonts it draws the standard fourteen
 * with, and the two image decoders. Vite cannot find them by following
 * imports, because pdf.js builds each address from a folder and a name, so they
 * go into the renderer under one folder with their names unchanged. Everything
 * is served from our own origin; nothing is fetched from anywhere else.
 *
 * The WebAssembly copies are left out: our content policy does not allow
 * compiling any, and `lib/pdf-document.ts` asks for the plain script versions.
 *
 * The licences go with them, pdf.js's own included.
 */
import { createReadStream, existsSync, readdirSync, readFileSync } from 'fs';
import path from 'path';
import type { Plugin } from 'vite';

/** The folder under the renderer's root. `lib/pdf-document.ts` spells it too. */
export const PDF_ASSET_DIR = 'pdfjs';

export interface PdfAsset {
  /** its path under `PDF_ASSET_DIR`, with forward slashes */
  readonly name: string;
  readonly file: string;
}

/** Every file to ship from the installed package. */
export function pdfAssets(packageDir: string): PdfAsset[] {
  const from = (dir: string, keep: (name: string) => boolean): PdfAsset[] =>
    readdirSync(path.join(packageDir, dir))
      .filter(keep)
      .sort()
      .map((name) => ({ name: `${dir}/${name}`, file: path.join(packageDir, dir, name) }));
  return [
    { name: 'LICENSE', file: path.join(packageDir, 'LICENSE') },
    ...from('cmaps', () => true),
    ...from('standard_fonts', () => true),
    ...from('wasm', (name) => name.endsWith('_nowasm_fallback.js') || /JBIG2|OPENJPEG/.test(name)),
  ];
}

/** The installed package's folder. */
export function pdfPackageDir(root: string): string {
  return path.join(root, 'node_modules', 'pdfjs-dist');
}

export function pdfAssetsPlugin(root: string): Plugin {
  const assets = pdfAssets(pdfPackageDir(root));
  return {
    name: 'switchboard:pdf-assets',
    generateBundle() {
      for (const { name, file } of assets) {
        this.emitFile({ type: 'asset', fileName: `${PDF_ASSET_DIR}/${name}`, source: readFileSync(file) });
      }
    },
    // `npm run dev` has no bundle: answer the same addresses from the package,
    // by exact name, so a request cannot reach any other file
    configureServer(server) {
      const byUrl = new Map(assets.map((a) => [`/${PDF_ASSET_DIR}/${a.name}`, a.file]));
      server.middlewares.use((req, res, next) => {
        const file = byUrl.get((req.url ?? '').split('?')[0]);
        if (!file || !existsSync(file)) return next();
        res.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
  };
}
