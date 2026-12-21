// What language an open file is in, and what to call it (E43 step 2, §5.37).
//
// The extension, then the shebang line, then plain text. ONE PLACE: the editor
// tokenizes by `id`, the status bar shows `name`, and a picker (step 9) would
// override what `detectLanguage` answers rather than add a second answer.
//
// `id` and `name` are not one-to-one: Monaco has no JSON or TOML tokenizer, so
// those borrow a neighbour's (`diff-language.ts`), and a status bar that called
// package.json "JavaScript" would be wrong.
import { languageForPath, PLAINTEXT } from './diff-language';
import { baseName, extensionOf } from './document-kind';

export interface EditorLanguage {
  /** the Monaco language id */
  readonly id: string;
  /** the name as people write it. Proper nouns, so not translated; '' for plain text */
  readonly name: string;
}

/** Every id `diff-language` can produce, by name. A test keeps the two level. */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  abap: 'ABAP',
  aes: 'Sophia',
  apex: 'Apex',
  azcli: 'Azure CLI',
  bat: 'Batch',
  bicep: 'Bicep',
  c: 'C',
  cameligo: 'CameLIGO',
  clojure: 'Clojure',
  coffeescript: 'CoffeeScript',
  cpp: 'C++',
  csharp: 'C#',
  csp: 'CSP',
  css: 'CSS',
  cypher: 'Cypher',
  dart: 'Dart',
  dockerfile: 'Dockerfile',
  ecl: 'ECL',
  elixir: 'Elixir',
  freemarker2: 'FreeMarker',
  fsharp: 'F#',
  go: 'Go',
  graphql: 'GraphQL',
  handlebars: 'Handlebars',
  hcl: 'HCL',
  html: 'HTML',
  ini: 'INI',
  java: 'Java',
  javascript: 'JavaScript',
  julia: 'Julia',
  kotlin: 'Kotlin',
  less: 'Less',
  liquid: 'Liquid',
  lua: 'Lua',
  m3: 'Modula-3',
  markdown: 'Markdown',
  mdx: 'MDX',
  msdax: 'DAX',
  mysql: 'MySQL',
  'objective-c': 'Objective-C',
  pascal: 'Pascal',
  pascaligo: 'PascaLIGO',
  perl: 'Perl',
  pgsql: 'PostgreSQL',
  php: 'PHP',
  pla: 'PLA',
  postiats: 'ATS',
  powerquery: 'Power Query',
  powershell: 'PowerShell',
  proto: 'Protocol Buffers',
  pug: 'Pug',
  python: 'Python',
  qsharp: 'Q#',
  r: 'R',
  razor: 'Razor',
  redis: 'Redis',
  restructuredtext: 'reStructuredText',
  ruby: 'Ruby',
  rust: 'Rust',
  sb: 'Small Basic',
  scala: 'Scala',
  scheme: 'Scheme',
  scss: 'SCSS',
  shell: 'Shell',
  sol: 'Solidity',
  sparql: 'SPARQL',
  sql: 'SQL',
  st: 'Structured Text',
  swift: 'Swift',
  systemverilog: 'SystemVerilog',
  tcl: 'Tcl',
  twig: 'Twig',
  typescript: 'TypeScript',
  typespec: 'TypeSpec',
  vb: 'Visual Basic',
  verilog: 'Verilog',
  wgsl: 'WGSL',
  xml: 'XML',
  yaml: 'YAML',
};

/** Extensions coloured by a neighbour's grammar, under their own name. */
const NAME_BY_EXTENSION: Readonly<Record<string, string>> = {
  json: 'JSON',
  webmanifest: 'JSON',
  jsonc: 'JSON with Comments',
  json5: 'JSON5',
  jsonl: 'JSON Lines',
  ndjson: 'JSON Lines',
  toml: 'TOML',
  vue: 'Vue',
};

/** ...and the dotfiles that are JSON with no extension to say so. */
const JSON_FILENAMES: ReadonlySet<string> = new Set(['.babelrc', '.eslintrc', '.prettierrc']);

/** The interpreter a shebang names -> its Monaco id. Versions are cut off first. */
const BY_INTERPRETER: Readonly<Record<string, string>> = {
  python: 'python',
  pypy: 'python',
  uv: 'python',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ksh: 'shell',
  dash: 'shell',
  ash: 'shell',
  node: 'javascript',
  nodejs: 'javascript',
  bun: 'typescript',
  deno: 'typescript',
  tsx: 'typescript',
  'ts-node': 'typescript',
  pwsh: 'powershell',
  powershell: 'powershell',
  ruby: 'ruby',
  perl: 'perl',
  php: 'php',
  lua: 'lua',
  luajit: 'lua',
  rscript: 'r',
  tclsh: 'tcl',
  wish: 'tcl',
  elixir: 'elixir',
  julia: 'julia',
  groovy: 'java',
};

/** The Monaco id a `#!` first line names, or undefined. */
export function languageForShebang(text: string): string | undefined {
  if (!text.startsWith('#!')) return undefined;
  const end = text.search(/[\r\n]/);
  // a first line longer than this is not a shebang anybody runs
  const line = text.slice(2, Math.min(end < 0 ? text.length : end, 256)).trim();
  const words = line.split(/\s+/);
  const program = (word: string): string => baseName(word).toLowerCase();
  let at = 0;
  if (program(words[0] ?? '') === 'env') {
    // `env -S python3 -u`, `env NAME=1 node`: past the flags and assignments
    at = 1;
    while (at < words.length && (words[at].startsWith('-') || words[at].includes('='))) at += 1;
  }
  const name = program(words[at] ?? '').replace(/\.exe$/, '');
  // `python3.12` -> `python`; the bare name first, for one that ends in a digit
  return BY_INTERPRETER[name] ?? BY_INTERPRETER[name.replace(/[\d.]+$/, '')];
}

/** The language of the file at `filePath` whose contents are `text`. */
export function detectLanguage(filePath: string, text: string): EditorLanguage {
  const byPath = languageForPath(filePath);
  if (byPath !== PLAINTEXT) {
    const borrowed = JSON_FILENAMES.has(baseName(filePath).toLowerCase())
      ? 'JSON'
      : NAME_BY_EXTENSION[extensionOf(filePath)];
    return { id: byPath, name: borrowed ?? LANGUAGE_NAMES[byPath] ?? byPath };
  }
  const byShebang = languageForShebang(text);
  if (byShebang) return { id: byShebang, name: LANGUAGE_NAMES[byShebang] ?? byShebang };
  return { id: PLAINTEXT, name: '' };
}
