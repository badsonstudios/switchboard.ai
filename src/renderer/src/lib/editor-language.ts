// What language an open file is in, and what to call it (E43 step 2, §5.37).
//
// What the reader chose for this file, what they chose for its type, the built-in
// map, the shebang line, then plain text. ONE PLACE: the editor tokenizes by `id`
// and the status bar shows `name`. The choices themselves are kept in
// `language-memory.ts`; this file only knows what they mean.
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

/** Every id `diff-language` names, by name. A test keeps the two level. */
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
  flow9: 'Flow9',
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
  lexon: 'Lexon',
  liquid: 'Liquid',
  lua: 'Lua',
  m3: 'Modula-3',
  markdown: 'Markdown',
  mdx: 'MDX',
  mips: 'MIPS',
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
  redshift: 'Redshift',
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

/** One line of the language picker. */
export interface LanguageChoice extends EditorLanguage {
  /** what is stored: a Monaco id, or `json` and its like, which borrow one */
  readonly key: string;
}

/**
 * Everything the picker offers, plain text first and then by name. A table:
 * reading it loads no grammar.
 */
export const LANGUAGE_CHOICES: readonly LanguageChoice[] = [
  { key: PLAINTEXT, id: PLAINTEXT, name: '' },
  ...[
    ...Object.entries(LANGUAGE_NAMES).map(([id, name]) => ({ key: id, id, name })),
    ...Object.entries(NAME_BY_EXTENSION)
      // two extensions can share a name; the first is the key
      .filter(([, name], i, all) => all.findIndex((e) => e[1] === name) === i)
      .map(([extension, name]) => ({ key: extension, id: languageForPath(`x.${extension}`), name })),
  ].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
];

const BY_KEY: ReadonlyMap<string, LanguageChoice> = new Map(LANGUAGE_CHOICES.map((c) => [c.key, c]));
const BY_NAME: ReadonlyMap<string, LanguageChoice> = new Map(LANGUAGE_CHOICES.map((c) => [c.name, c]));

/** Is this the key of a language this build has? A stored one may be older or newer. */
export function isLanguageKey(key: unknown): key is string {
  return typeof key === 'string' && BY_KEY.has(key);
}

/** The picker's line for a language `detectLanguage` answered. */
export function choiceOf(language: EditorLanguage): LanguageChoice {
  return BY_NAME.get(language.name) ?? LANGUAGE_CHOICES[0];
}

/** Text by design: there is no language to ask the reader for. */
const PLAIN_EXTENSIONS: ReadonlySet<string> = new Set(['txt', 'text', 'log', 'csv', 'tsv', 'tab']);

/** Has this file an extension that means nothing to the app? */
export function isUnknownType(filePath: string): boolean {
  const extension = extensionOf(filePath);
  return extension !== '' && !PLAIN_EXTENSIONS.has(extension) && languageForPath(filePath) === PLAINTEXT;
}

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

/** The keys the reader chose, for this file and for its type. */
export interface ChosenLanguages {
  readonly file?: string;
  readonly type?: string;
}

/** The language of the file at `filePath` whose contents are `text`. */
export function detectLanguage(filePath: string, text: string, chosen: ChosenLanguages = {}): EditorLanguage {
  // a key this build does not know falls through, as if nothing had been chosen
  const choice = BY_KEY.get(chosen.file ?? '') ?? BY_KEY.get(chosen.type ?? '');
  if (choice) return { id: choice.id, name: choice.name };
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
