// What each file of a problem report may keep (issue 2378).
//
// The zip goes onto a PUBLIC ticket, so nothing is copied into it: every file
// is read as JSON and written again. `stand-ins.ts` owns the replacement words;
// this file says which FIELD gets which treatment.
//
// BOTH TABLES ARE ALLOW-LISTS. Numbers, true/false, times, versions and ids are
// kept wherever they are. A text is kept only under a field name listed here as
// a code word, and a field nobody listed comes out as "[left out: ...]". So a
// field added to the app later can make a report less useful, never less
// private: add it here when the report needs it.
//
//   • In a LOG line the field's NAME is always kept: names are written in our
//     own code, and "there was a `resource` here" helps the reader.
//   • In `workspace.json` even an unlisted NAME goes, because objects there are
//     also used as tables, and the key may be a folder or a project's name.
//
// THERE IS NO WAY BACK TO THE RAW BYTES. `rewrite` answers the new file or
// throws, and the caller leaves the file out when it throws.
import { BUILT_IN_STAGE_TEMPLATES } from '../../shared/pm';
import { isPerfInteraction } from '../../shared/perf';
import { COMMON_BRANCHES, isAbsolutePath, isOrdinary, StandIns, type MachineNames, type StandInKind } from './stand-ins';

type Rule =
  /** a word of our own code: kept when it has no space in it */
  | 'code'
  /** an error message or the like: kept, with private words replaced */
  | 'text'
  /** a folder a session or a project is in: learned, then replaced */
  | 'folder'
  | 'path'
  | 'branch'
  | 'address'
  | 'stage'
  | 'tool'
  | 'program'
  /** the user's or an AI's own words: only how long they were */
  | 'drop'
  /** an object or a list to look inside */
  | 'walk'
  | `name:${StandInKind}`;

const table = (lists: Partial<Record<Rule, string>>): Map<string, Rule> => {
  const out = new Map<string, Rule>();
  for (const [rule, names] of Object.entries(lists)) {
    for (const n of names.split(/\s+/)) if (n !== '') out.set(n, rule as Rule);
  }
  return out;
};

const LOG_FIELDS = table({
  code: `level subsystem action arch arrangement asset autonomy boundTo bounds by callerId caller capability capabilities
    cardId cardIds card cause changed channel choice cli code commit conversation current decision deliveryId did dispatchId
    displayId effort event failureKind field frameType gate held how id impact indicator installed jobId key kind kinds
    language latest liveId mode move nativeSessionId normalBounds notificationType now op option outcome passedOver paste
    placed platform point problem projectId provider providerId readerId reasonKey reasonType remembered requestId
    resetsAt resumedVia route ruleId rules scheme scope service sessionId sound source sourceId stage startId starter state
    status step tag technique templateId transport type version visibility via was what window windowKey workArea worker
    worktree from to actual`,
  text: `msg error err message reason detail stderr note hint said why settings line failure countersError sysEnumError notes
    problems`,
  folder: 'folder folders cwd root filedUnder workFolder',
  path: 'dir path file files backup binary projectsRoot target top lock aside entry program command page',
  branch: 'branch ref base into',
  address: 'url origin host',
  tool: 'tool',
  'name:session': 'title label author',
  'name:name': 'name displayName item itemId',
  'name:template': 'template templateName',
  walk: 'procs cards manifests manifest unknown children',
});

const WORKSPACE_FIELDS = table({
  code: `id accentColor color langBadge providerId preferredProviderId nativeSessionId conversation model effort first
    nativeSessionLineage cededNativeIds leftNativeId suspendedAt autonomy transport labelSource groupId sound by at reported
    cardId cardIds kind parkedAt arrivedAt displayFingerprint event session visibility type quietHours source contextPolicy
    workspacePolicy defaultTemplate mergePolicy mode workerMode boardLayout whenDone whenFailed state why resetsAt report
    startedAt finishedAt purpose youAt failed step rule choice taskLabelSize skippedVersion lastCheck pendingUpdateVersion
    service actions ruleIds nativeId pms pm orientation views activeView contentComponent tabComponent component activeGroup
    dir front lastIn maximized showing focusedCardId location ladder theme workingLook contextMeter sessionsPlacement
    notePlacement activityView sessionsListLook language railCollapsed plainOrder weekOk speakVoice quietStart quietEnd what
    feedVerbosity activeId mount viewTab appBadge cacheCountdown changesFoldGenerated closeRemovesWorktree
    conversationTextSize diffLayout dispatchRetire documentMeasure documentOutline editNoteAlways focusPolicy layoutMode
    leftOffMarker newSessionMode pasteFoldLines pinned pinnedAreaWidth pinnedCards presentationPolicy scmViewMode`,
  folder: 'folder workFolder filedUnder primaryPath commonDir hiddenWorktrees made worktreeOrder worktreeRoot',
  path: 'backup customPath copyFiles sharedDirs',
  branch: 'branch baseRef base into own',
  address: 'origin link pr ntfyServer',
  stage: 'stage stages',
  'name:session': 'title cardTitle keptByTitle',
  'name:label': 'taskLabel',
  'name:name': 'name',
  drop: `text instruction finish wrapUp command reason reportNote untold standing rolePrompt body setupCommand claudeExtraArgs
    briefingRef record head end hash unread products purposes`,
  walk: `version sessions identity layoutSlot conversationSettings repoMark usage input output cacheRead cacheCreate thinking cliCost
    modelUsage inputTokens outputTokens cacheReadInputTokens cacheCreationInputTokens webSearchRequests costUSD thinkingTokens
    totalCostUSD totalAPIDuration totalAPIDurationWithoutRetries totalToolDuration totalDuration totalLinesAdded totalLinesRemoved
    startTime hasUnknownModelCost acceptFromSiblings note waitingNote auto idleMinutes idleNoteStretch startedBy toldIdle keptNews
    conversations aiSwitches from to groups window bounds x y width height isMaximized arrangements layout grid root data size
    panels params workspaces kept tree children ui presentation slot home index keptClosed unopened railHidden railWidth railOrder
    pasteFoldMarks len lines pinsOnScreen siblingInbox notifications enabled osToasts sounds speak needsYouSound rules
    dispatchTemplates autoTrust autoLabels aiLabels waitingNotes idleNotes on minutes keepAwake repeatedFailure times
    promptSuggestions remoteControlAuto startedSessionsOn maxStartedSessions pmSettings stageTemplates atOnce worker light qa
    maxRounds slowDown percent pmRecords job also past project template noCi overrides start paused editedFrom items history tried
    built working needsYou starting ending after left no editor experimentalFork perfCapture updates autoCheck health poll push
    webhook suppressed historyRepairs projects projectGroups projectDefaults pinnedConversations pins pinnedAt upgrade counts
    jobsOpen read orderFrom groupOf starters cards floatingGroups popoutGroups position fromVersion was joining restore`,
});

const CAPTURE_FIELDS = table({
  code: 'kind version platform arch',
  text: 'cpuModel',
  walk: 'interactions longTasks keystrokes ctx',
});

/** Programs whose presence says nothing about whose computer it is. */
const COMMON_PROGRAMS = new Set(
  `svchost conhost cmd powershell pwsh openconsole windowsterminal node claude codex git git-remote-https bash sh ssh ssh-agent rg
  electron switchboard switchboard.ai msedge msedgewebview2 chrome firefox explorer runtimebroker dllhost taskhostw tasklist
  searchindexer searchhost searchprotocolhost msmpeng system registry csrss lsass services wininit winlogon dwm fontdrvhost
  smss spoolsv sihost ctfmon wmiprvse audiodg code dotnet python python3 npm npx java docker wsl wslhost wslservice vmmem
  systemd init launchd kthreadd zsh fish kworker xorg gnome-shell finder mds mdworker windowserver
  idle memory secure`.split(/\s+/)
);
/** Chromium's own names for its helper processes, as Electron reports them. */
const HELPER_PROCESS = /^(?:Network|Audio|Storage|Video Capture|Node|Proxy Resolver|Data Decoder|Tracing)(?: ?Utility)?(?: ?Service)?$/;

const UUIDS = /[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}/g;
const MODEL_ID = /^(?:claude|gpt|gemini|o\d)-[a-z0-9.-]{1,40}(?:\[1m\])?$/;
const PROVIDER_ID = /^(?:claude-code|codex|codex-acp|opencode|gemini)$/;
const BUILT_IN_STAGES = new Set(BUILT_IN_STAGE_TEMPLATES.flatMap((t) => [t.name, ...t.stages]));

/** Values that cannot hold a name, whatever field they are in. */
function isSafeShape(s: string): boolean {
  if (s === '' || s === 'true' || s === 'false') return true;
  // a computer on somebody's network reads like a version
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?$/.test(s)) return false;
  // numbers, times, versions, sizes, screen arrangements
  if (/^[-+]?[\d.,:|x@ -]+%?$/.test(s) && s.length <= 300) return true;
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-][\d:]+)$/.test(s)) return true;
  if (/^v\d+(?:\.\d+)+$/.test(s) || /^#[0-9a-fA-F]{3,8}$/.test(s) || /^(?=[a-f]*\d)[0-9a-f]{7,64}$/.test(s)) return true;
  // an id, or our own words around one: `stream:<id>:<id>`, `session-<id>`
  if (s.length > 400) return false;
  const rest = s.replace(UUIDS, '');
  return rest !== s && (/^[^A-Za-z]*$/.test(rest) || (/^[A-Za-z:.,_-]*$/.test(rest) && isOrdinary(rest)));
}

const leftOut = (n: number, what: string): string => `[left out: ${n} ${what}${n === 1 ? '' : 's'}]`;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One file as it was when the report was made. */
export interface Snapshot {
  /** its name in the zip */
  name: string;
  kind: 'log' | 'workspace' | 'capture';
  bytes: Buffer;
}

export class ReportWords {
  private readonly to: StandIns;
  private learning = false;
  /** Set when the names in `workspace.json` could not be learned. */
  private strict = false;
  private unlisted = new Map<string, string>();

  private constructor(machine: MachineNames) {
    this.to = new StandIns(machine);
  }

  /**
   * Learn the names in every file, before any is rewritten. `backup` is read
   * for its names only: with a damaged `workspace.json`, the copy beside it
   * still knows what the sessions are called.
   *
   * A file that cannot be learned from is not an error here; `rewrite` refuses
   * it in its own time. But without any list of the user's names an error
   * message cannot be searched, so then the messages stay out too.
   */
  static async learn(files: Snapshot[], machine: MachineNames, backup?: Buffer): Promise<ReportWords> {
    const words = new ReportWords(machine);
    words.learning = true;
    let had = false;
    let knew = false;
    for (const f of files.filter((x) => x.kind === 'workspace')) {
      had = true;
      knew = words.learnWorkspace(f.bytes) || knew;
    }
    if (backup) knew = words.learnWorkspace(backup) || knew;
    words.strict = (had || backup !== undefined) && !knew;
    for (const f of files.filter((x) => x.kind === 'log')) {
      await eachLine(f.bytes, (line) => {
        const r = parse(line);
        if (isObject(r)) words.record(r, LOG_FIELDS);
      });
    }
    words.learning = false;
    return words;
  }

  private learnWorkspace(bytes: Buffer): boolean {
    try {
      const state = parse(bytes.toString('utf8'));
      if (!isObject(state)) return false;
      // Projects first, so that a project's name wins over a session's that is
      // the same word: "project 1" says more.
      if (Array.isArray(state.projects)) {
        for (const p of state.projects) if (isObject(p) && typeof p.name === 'string') this.to.name('project', p.name);
      }
      this.workspaceValue(state, 'walk', '', '');
      return true;
    } catch {
      return false;
    }
  }

  /** The file for the zip. Throws when it cannot be made safe. */
  async rewrite(f: Snapshot): Promise<Buffer> {
    if (f.kind === 'workspace') {
      const state = parse(f.bytes.toString('utf8'));
      if (!isObject(state)) throw new Error('it could not be read as JSON');
      this.unlisted = new Map();
      return Buffer.from(JSON.stringify(this.workspaceValue(state, 'walk', '', ''), null, 1), 'utf8');
    }
    const fields = f.kind === 'log' ? LOG_FIELDS : CAPTURE_FIELDS;
    const out: string[] = [];
    await eachLine(f.bytes, (line) => out.push(this.line(line, fields)));
    return Buffer.from(out.length > 0 ? `${out.join('\n')}\n` : '', 'utf8');
  }

  /** One line of the log, for the ticket's text. */
  logLine(line: string): string {
    return this.line(line, LOG_FIELDS);
  }

  /** Free text of ours that may quote a path: why a file is missing. */
  text(s: string): string {
    return this.to.text(s);
  }

  private line(line: string, fields: Map<string, Rule>): string {
    const r = parse(line);
    // Half a line, or something that is not ours. What it says is unknown.
    if (!isObject(r)) return JSON.stringify({ leftOut: 'a line that could not be read' });
    return JSON.stringify(this.record(r, fields));
  }

  // ── a log line ────────────────────────────────────────────────────────

  private record(r: Record<string, unknown>, fields: Map<string, Rule>, parent = ''): Record<string, unknown> {
    const out: [string, unknown][] = [];
    for (const [key, value] of Object.entries(r)) {
      out.push([this.logKey(key, parent), this.logValue(value, key, fields, parent)]);
    }
    return Object.fromEntries(out);
  }

  private logKey(key: string, parent: string): string {
    if (this.learning) return key;
    if (parent === 'sysTop') return this.program(key);
    if (/^[A-Za-z_]\w{0,60}$/.test(key)) return parent === '' ? key : this.to.text(key);
    if (isSafeShape(key)) return key;
    return isAbsolutePath(key) ? this.to.path(key) : this.to.name('name', key);
  }

  private logValue(v: unknown, key: string, fields: Map<string, Rule>, parent: string): unknown {
    if (Array.isArray(v)) return v.map((x) => this.logValue(x, key, fields, parent));
    if (isObject(v)) return this.record(v, fields, key);
    if (typeof v !== 'string') return v;
    if (isSafeShape(v)) return v;
    if (key === 'name' && fields === CAPTURE_FIELDS) return isPerfInteraction(v) ? v : leftOut(v.length, 'character');
    if (key === 'name' && parent === 'procs') return this.string(v, 'program');
    // Ids and paths share `from`/`to`; a path is a path in whatever field.
    const rule = fields.get(key);
    if (rule !== undefined && rule !== 'folder' && rule !== 'text' && isAbsolutePath(v)) return this.string(v, 'path');
    return this.string(v, rule ?? 'drop');
  }

  // ── workspace.json ────────────────────────────────────────────────────

  private workspaceValue(v: unknown, rule: Rule, key: string, parent: string): unknown {
    if (rule === 'drop' && typeof v === 'object' && v !== null) {
      // A worktree's purpose is a title in all but name: learned, not shown.
      if (this.learning && isObject(v)) {
        for (const [k, x] of Object.entries(v)) {
          this.to.learnFolder(k);
          if (typeof x === 'string' && x.length <= 120) this.to.name('name', x);
        }
      }
      return leftOut(Object.keys(v).length, 'part');
    }
    if (Array.isArray(v)) return v.map((x) => this.workspaceValue(x, rule, key, parent));
    if (isObject(v)) {
      const out: [string, unknown][] = [];
      for (const [k, x] of Object.entries(v)) {
        const at = this.workspaceKey(k);
        out.push(at === null ? [this.unlistedKey(k), '[left out]'] : [at.name, this.workspaceValue(x, at.rule, at.field, key)]);
      }
      return Object.fromEntries(out);
    }
    if (typeof v !== 'string' || isSafeShape(v)) return v;
    if (key === 'reason' && v === 'quiet-hours') return v;
    if (key === 'name') return this.string(v, `name:${this.whoseName(parent)}`);
    if (key === 'title' && (parent === 'items' || parent === 'starting')) return this.string(v, 'name:item');
    // An item's id is whatever the PM called it.
    if ((key === 'id' || key === 'was') && parent === 'items') return this.string(v, 'name:item');
    return this.string(v, rule === 'walk' ? 'drop' : rule);
  }

  /** What to do with an object's key, or null for one nobody listed. */
  private workspaceKey(k: string): { name: string; field: string; rule: Rule } | null {
    const rule = WORKSPACE_FIELDS.get(k);
    if (rule !== undefined) return { name: k, field: k, rule };
    // `effort.<card>`, `feedVerbosity.<card>`: a setting kept per card
    const perCard = /^([A-Za-z]+)\.([0-9a-fA-F-]{36})$/.exec(k);
    if (perCard) {
      const own = WORKSPACE_FIELDS.get(perCard[1]);
      return own === undefined ? null : { name: k, field: perCard[1], rule: own };
    }
    // From here on the object is a table, and the key is data.
    if (isSafeShape(k) || MODEL_ID.test(k) || PROVIDER_ID.test(k)) return { name: k, field: '', rule: 'code' };
    const section = /^(project|pm|group):([0-9a-fA-F-]{36}):(.+)$/.exec(k);
    const folder = section ? section[3] : k;
    if (!isAbsolutePath(folder)) return null;
    if (this.learning) this.to.learnFolder(folder);
    return { name: (section ? `${section[1]}:${section[2]}:` : '') + this.to.path(folder), field: '', rule: 'code' };
  }

  private unlistedKey(k: string): string {
    let name = this.unlisted.get(k);
    if (name === undefined) this.unlisted.set(k, (name = `left out field ${this.unlisted.size + 1}`));
    return name;
  }

  private whoseName(parent: string): StandInKind {
    if (parent === 'project' || parent === 'projects') return 'project';
    if (parent === 'template' || parent === 'stageTemplates' || parent === 'dispatchTemplates') return 'template';
    return 'session';
  }

  // ── one value ─────────────────────────────────────────────────────────

  private program(name: string): string {
    const bare = name.replace(/\.exe$/i, '').toLowerCase().replace(/(?<=[a-z])[\d.]+$/, '');
    if (COMMON_PROGRAMS.has(bare) || HELPER_PROCESS.test(name)) return name;
    return this.to.name('program', name);
  }

  private string(v: string, rule: Rule): string {
    if (this.learning) return this.learnString(v, rule);
    switch (rule) {
      case 'code':
        if (MODEL_ID.test(v) || isOrdinary(v)) return v;
        return /^[\w.:,+#()@=-]{1,200}$/.test(v) ? this.to.text(v) : leftOut(v.length, 'character');
      case 'text':
        return this.strict || v.length > 20_000 ? leftOut(v.length, 'character') : this.to.text(v);
      case 'folder':
      case 'path':
        return this.to.path(v);
      case 'branch':
        return this.to.branch(v);
      case 'address':
        return this.address(v);
      case 'stage':
        return BUILT_IN_STAGES.has(v) ? v : this.to.name('stage', v);
      case 'tool':
        // An MCP tool is named after its server, and the user names the server.
        return /^mcp__(?!switchboard__)/.test(v) ? this.to.name('name', v) : this.string(v, 'code');
      case 'program':
        return this.program(v);
      case 'drop':
      case 'walk':
        return leftOut(v.length, 'character');
      default:
        if (BUILT_IN_STAGES.has(v) || v === 'Claude Code' || v === 'Codex') return v;
        return this.to.name(rule.slice('name:'.length) as StandInKind, v);
    }
  }

  private learnString(v: string, rule: Rule): string {
    if (rule === 'folder') this.to.learnFolder(v);
    else if (rule === 'branch') this.to.branch(v);
    else if (rule === 'address') this.address(v);
    else if (rule === 'stage' || rule.startsWith('name:')) {
      this.learning = false;
      this.string(v, rule);
      this.learning = true;
    }
    return v;
  }

  private address(v: string): string {
    const said = this.to.text(v);
    // A bare host has no shape to find it by.
    return said === v && !/^(?:[a-z]+:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(v) && !/^https?:\/\//i.test(v)
      ? this.to.name('address', v)
      : said;
  }
}

/** The branch this build came from, when it says nothing: a release or a common name. */
export function publicBranch(branch: string | null): string {
  if (branch === null) return 'unknown';
  return COMMON_BRANCHES.has(branch.toLowerCase()) || /^v?\d+(?:\.\d+)+$/.test(branch) ? branch : 'a development branch';
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Lines handled before the app gets a turn: the logs are up to 25 MB. */
const LINES_PER_TURN = 400;

async function eachLine(bytes: Buffer, use: (line: string) => void): Promise<void> {
  let n = 0;
  for (const line of bytes.toString('utf8').split('\n')) {
    if (line.trim() === '') continue;
    use(line);
    if (++n % LINES_PER_TURN === 0) await new Promise((resolve) => setImmediate(resolve));
  }
}
