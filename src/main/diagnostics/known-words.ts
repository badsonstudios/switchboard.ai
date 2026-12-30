// The words a problem report may keep (issue 2378).
//
// `stand-ins.ts` replaces names; these lists say what is NOT a name. None of
// them is made from anybody's files: they hold plain English, the words our own
// code writes into the log and into `workspace.json`, and the words of the tools
// the app runs.
//
// A word that is missing here costs a little use: it comes out as "name 3". A
// word that is here by mistake costs somebody's privacy. When in doubt, leave it
// out.
import os from 'os';
import { builtinModules } from 'module';

/**
 * Ordinary words. A name made ONLY of these ("app", "main window") is replaced
 * where it is clearly the name (its own field, in quotes, in a path) and not
 * in every sentence, or a project called "app" would turn the log to mush.
 * The same list says which parts of a relative path are safe to keep.
 */
export const ORDINARY: ReadonlySet<string> = new Set(
  `a about access account active add address agent agents ai all allow already an and answer any api app
  application apps are args ask at auth auto back background backup bad bar base bash batch beta bin blocked board
  body box branch browser bug build bus busy button by bytes cache call can cannot card cards changes chat check checkout
  child claude cli client close closed cmd code codex column command commands commit common config connection console
  content context conversation copy core could count cpu crash create csv current custom data date debug default delete
  demo desktop dev develop diff dir disk display do docs document done down draft edit editor electron empty end engine entry
  env error errors event events exe exit expected external failed false feature feed fetch field file files find
  first fix fo folder folders for found free from frame front full get git github go google gpu group grid half head
  heads heartbeat help hidden high home hook hooks host hotfix html http https icon id idle image in index info inbox input install
  internal into invalid ipc is issue issues it item items job jobs js json keep key kill label language last layout left
  level lib light limit line lines link list live load local lock log login logs loop low machine main make manager manual
  master max mcp medium memory menu merge message min missing mode model module modules mouse move my name native need
  needs net network new next nh no node none normal not note notes now npm npx null number object of off old on one only open
  opus or orchestrator order origin other out output page panel parse path paused pdf permission phone picture pid pin plain plan
  play plugin plugins pm png pointer popup port post powershell pr preview process program project projects prompt provider proxy
  prune pty public pull push python qa queue queued quiet quit read ready refs refused release remote remove rename renderer repo report
  request reset restart restore result resume review right role root row rule run running save saved schema screen script
  scripts search send server service session sessions set settings setup share shell show side site size skill skills
  slot sound source spawn split src stage start started starting state status stop stopped store stream string stuck
  switch switchboard sync system tab table tag task tasklist tasks temp template terminal test tests text than the theme then this
  ticket time title to todo token tool tools top tree true try turn type ui undefined unknown untitled up update usage use
  user users utf utility value version video view wait waiting warn warning was watch web webhook week when why window
  windows with work worker workers working workspace worktree worktrees write yes you your zip fable haiku sonnet
  mythos opencode gemini sandbox example hello world utils util shared assets dist packages package renderers
  transcripts transcript diagnostics dispatch pinned collapsed focused visible smart focus block joining restore todos always never asked removed core contribution
  contributions registered adapter lens palette theme feedback usage strip meter
  that this these those which who whose because while during until since though although but by been being be had have having
  does did doing done do will would could should may might must shall there here where whether if else so such some any every each both
  either neither nor its it them they their he she we us me our before between among against about above below behind through without within
  upon per via instead also only even still yet just more less many much few several another same different
  peer connected connecting disconnected existing exists stopped crashed restarted exited responded unexpectedly immediately
  abort am bisect cached drop pop prune rebase reset restore revert staged stash submodule submodules unstage`.split(/\s+/)
);

/** Path parts that say nothing about anybody. Compared in lower case. */
export const KNOWN_PARTS: ReadonlySet<string> = new Set(
  `.claude .codex .git .github .vscode .env .env.example .mcp.json .gitignore .config .local .cache claude.md claude.local.md
  agents.md memory memory.md settings.json settings.local.json .claude.json package.json package-lock.json tsconfig.json
  readme.md changelog.md progress.md workspace.json workspace.json.bak switchboard.log node_modules projects users home appdata
  roaming local locallow temp tmp programs program windows system32 bin lib usr etc opt var mnt private src test tests docs dist out
  build scripts assets public logs sessions pm-sessions subagents hooks commands skills agents plugins ide todos worktrees
  switchboard-worktrees switchboard desktop documents downloads library volumes application applications resources
  worktree config head index objects refs heads index.js index.ts index.html cmd.exe powershell.exe pwsh.exe bash.exe
  sh.exe git.exe node.exe claude.exe claude.cmd claude npm.cmd npx.cmd code.exe codex.exe electron.exe switchboard.exe rg.exe
  windowspowershell v1.0`
    .split(/\s+/)
    .concat(['program files', 'program files (x86)', 'application support', 'switchboard.ai.exe'])
);

/** File endings worth keeping: they say what kind of file it was. */
export const KNOWN_ENDINGS: ReadonlySet<string> = new Set(
  `ts tsx js jsx mjs cjs json jsonl md txt log html htm css scss py cs csproj sln cpp c h hpp rs go java kt swift rb php sql
  sh ps1 bat cmd exe dll node yml yaml toml xml ini cfg lock png jpg jpeg gif svg webp ico pdf doc docx xls xlsx ppt pptx csv
  zip gz tar bak tmp env map wasm vue svelte wav mp3 mp4 db sqlite`.split(/\s+/)
);

export const MIME_HEADS: ReadonlySet<string> = new Set(['text', 'image', 'application', 'audio', 'video', 'font', 'multipart']);
export const BRANCH_HEADS: ReadonlySet<string> = new Set(
  'origin upstream refs feature feat fix bugfix hotfix release chore docs worktree users dev heads remotes'.split(' ')
);
/** Branch names every repository has. */
export const COMMON_BRANCHES: ReadonlySet<string> = new Set(['main', 'master', 'develop', 'dev', 'trunk', 'head', 'detached', 'unknown']);

/**
 * The other words our own code, the CLI's switches and JavaScript itself use:
 * the closed lists behind the log's fields (`fetch-failed`, `needs-permission`,
 * `set_item_stage`), the names of those fields, `--mcp-config`, `export`.
 *
 * A value in a "code" field stays only when EVERY word in it is here or in
 * ORDINARY, so a value that was built from something the user typed cannot pass
 * for one of ours (a custom AI's id is made from its name).
 */
const CODE_WORDS: ReadonlySet<string> = new Set(
  `abort accelerator accent accept ack action actions activate activity actual added adopted adoption after again
  ais aix alive allowed also android answered answers anthropic append apply approvals arch area areas argv
  arrangement arrangements array arrived artifact aside asset assistant async attachment attention audio
  authenticate author autonomy available await awake badge battery betas bigint binary binding blackboard blocks
  boolean boot bound bounds branches break briefed briefing budget built bundle caller cancel cancelled
  capabilities capability capture cause ceded change changed channel char character chars checked children choice
  chrome ci claim claims class classic clean cleanup clear cleared clone codes codium color columns compact
  compaction component configure const continue control controls conversations cores cost countdown counters
  counts crashed creation credential critical cron ctrl ctx cursor cut cwd cygwin darwin dead decide decision
  defaults delivery deny depth descriptor destroyed detail diag dialog did died directory dirs dirty disabled
  disallowed discard dismiss dispatched displays double drawn drive drop duration each edited effort en enabled
  ended ending enter entered enum environment err esc even except exclude exec exists exited experimental export
  extends extra factor fail failure fake fallback fast filed finally fingerprint finish finished fit flag floating
  flush fold force forced forget fork forked format frames freebsd fresh fs function gate generated geometry glob
  gone grant grants green grep groups hand handle handler handoff handshake has hash headers health height held
  helper hint hints history hours how hub hunks identifier identity ids ignore ignored impact implements import
  include indicator inject inspect installed instance instanceof instruction interactions interrupt ipv kept
  keystrokes kind kinds known ko labels ladder lang latest leave legacy len let like limited lineage links linux
  listen literal location locked long look looks looping ls lsp made major manage managed manifest manifests map
  mark marker marks maximized mb measure mentions minimize minor minutes models monitor most mount moved ms msg
  multi netbsd news notebook notification notifications notify ntfy numstat obey obj offer offered ok oldest once
  oneshot op openbsd operator option options orientation os ours outcome outline over overlay overlong overrides
  owed own panels qprocess param parameter params parked passed past paste patch paths pattern pause pending percent perf
  permissions pick picked pins placed placement platform pms point policy poll popout porcelain position power
  preferred prefix preflight prefs prepare presentation primary private probe problem problems procs products
  promise property prototype prs pseudo publish purpose purposes pushover question quote rail raise raised rate rb
  reached reader readonly reason reconnect record records ref refocus refocused registry rejected reload
  remembered removes repair repairs repeated reply reported requests require required resets resize resolve
  resolved resource results resumed retire retries return reveal reviewer revoke room rotation rounds route rss
  rules said same scale schedule scheme scm scope secret self sent shortcut showing sibling siblings silent
  skipped slash slow socket sounds sources speak stages stamped standing starter starters stat statement static
  stats stderr stdin stdout step still stored stretch strict strings struct subject submit submitted submodule
  subsystem success suggest suggestion suggestions summaries summary sunos super suppressed suspended switches
  symbol syntax sys syscall tail target technique templates texts thinking throw timeout times toast toasts toggle
  tokens told too topic toplevel total transport trash tried trust turns typeof unavailable unconfirmed under
  unhandled unmake unopened unreachable unread unreadable unreported unsaved unshallow unstage unsure untold
  unwatch updates upgrade url usd utc values var verbose verbosity versions via viewable views visibility voice
  void wake wakeup what width win withdrawn without workspaces wrap written wx xhigh yield yours zed zero`.split(/\s+/)
);

/** Is `w` (one word, lower case) a word of ours, or plain English? */
export const isOurWord = (w: string): boolean => ORDINARY.has(w) || CODE_WORDS.has(w);

/** ENOENT, EADDRINUSE, ERR_INVALID_ARG_TYPE: what went wrong, never a name. */
const ERROR_CODES: ReadonlySet<string> = new Set([
  ...Object.keys(os.constants.errno),
  ...'EAI_AGAIN EAI_FAIL ENOTFOUND ENODATA ESERVFAIL EFTYPE UNKNOWN SIGTERM SIGKILL SIGINT SIGHUP SIGABRT SIGSEGV'.split(' '),
]);
export const isErrorCode = (s: string): boolean => ERROR_CODES.has(s) || /^ERR_[A-Z][A-Z0-9_]{2,60}$/.test(s);

const NODE_PARTS: ReadonlySet<string> = new Set([...builtinModules, 'internal']);
/** `node:internal/fs/promises:12:3`: the place in Node itself that a stack trace names. */
export const isNodeFrame = (s: string): boolean => NODE_PARTS.has(/^node:([a-z_0-9]+)/.exec(s)?.[1] ?? '');
