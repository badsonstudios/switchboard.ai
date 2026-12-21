// What kind of file a path names, as far as a path can say (P2-E16-02, §5.30).
//
// The facts only. WHICH VIEW shows a file is the `editor-view` registry's
// (`extensibility/editor-views.tsx`, E43 step 2), and these are what its
// built-in views ask.
//
// THE EXTENSION IS A HINT, NOT THE TRUTH. Main sniffs the actual bytes and can
// answer `binary` for anything, whatever it is called — a `.txt` that is really
// a JPEG takes the card. These lists are what decides BEFORE the bytes arrive,
// and what catches the file that is text but should not be READ as text: an
// `.svg` is XML, and rendering its source is a worse answer than saying "this
// is an image".

/** Markdown, in the spellings that actually occur. */
export const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set(['md', 'markdown', 'mdown', 'mkd', 'mdx']);

/**
 * Extensions that are never opened as text.
 *
 * Grouped by why they are here rather than sorted, because the reason is the
 * only thing that makes the list maintainable. It does not need to be complete
 * — main's NUL sniff catches everything it misses — it needs to catch the files
 * whose bytes could plausibly LOOK like text while being useless as text. An
 * extension that is also a real text format is NOT here (`.key` is a PEM key as
 * often as a Keynote deck, `.obj` a 3D model): the sniff tells those apart.
 */
const EXTERNAL_EXTENSIONS = new Set([
  // §5.30 names this one: "Chromium's PDF viewer inside a packaged Electron app
  // is a rabbit hole, and users own a PDF reader"
  'pdf',
  // images. `svg` is text — that is exactly why it is here: showing an image's
  // XML is not showing the image, and §5.30 gives images their own body in v2.
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'icns', 'tif', 'tiff', 'avif', 'svg',
  // office and friends: zip containers with an XML filling
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'pages',
  // archives
  'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', '7z', 'rar', 'jar', 'war', 'iso', 'dmg',
  // executables and build output
  'exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'lib', 'pdb', 'class', 'pyc', 'pyo',
  'wasm', 'node', 'msi', 'app', 'apk', 'deb', 'rpm',
  // media
  'mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a', 'mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv',
  // fonts
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  // databases and other opaque state
  'sqlite', 'sqlite3', 'db', 'mdb', 'realm', 'pack', 'idx',
]);

/** The last path segment, whichever separator the platform wrote. */
export function baseName(filePath: string): string {
  const cleaned = filePath.replace(/[\\/]+$/, '');
  const cut = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return cut >= 0 ? cleaned.slice(cut + 1) : cleaned;
}

/** Everything before the last separator, or '' when there is none. */
export function directoryName(filePath: string): string {
  const cleaned = filePath.replace(/[\\/]+$/, '');
  const cut = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  return cut > 0 ? cleaned.slice(0, cut) : cut === 0 ? '/' : '';
}

/** The lower-cased extension without its dot. A dotfile has none. */
export function extensionOf(filePath: string): string {
  const name = baseName(filePath);
  const dot = name.lastIndexOf('.');
  // `dot > 0`, not `>= 0`: `.gitignore` is a file called ".gitignore" with no
  // extension, not a file with the extension "gitignore".
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Markdown, which has a rendered form. */
export function isMarkdownFile(filePath: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extensionOf(filePath));
}

/** A file whose NAME already says it is not one to read as text. */
export function isExternalFile(filePath: string): boolean {
  return EXTERNAL_EXTENSIONS.has(extensionOf(filePath));
}
