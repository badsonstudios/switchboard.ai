// A folder's own settings for the AI that works in it: what its card says while
// nobody has decided about them. Codex and Claude have them
// (`main/providers/codex/folder-settings.ts`, `main/providers/claude-folder-settings.ts`).
//
// EVERY STRING HERE CAME OUT OF THE FOLDER, and is shown as plain text: main puts a sign
// for what one would not see, and the window shows it as text, never as markup. Nothing
// is cut on the way: settings too long to show are `unreadable`.

/** Something the settings would start, or connect to. Shown, never run. */
export interface FolderProgram {
  /** what the settings call it */
  name: string;
  /** the command with its environment and arguments, or an address; '' when the settings give none */
  command: string;
  /** everything else they set for it, as `key = value` */
  sets: string[];
}

/** They could not be read or understood, they are too large to show, or there are too many. */
export type FolderUnreadable = 'unread' | 'large' | 'many';

/** Settings that were left out of a session, because nobody has decided about them. */
export interface FolderSettingsAsk {
  /** the repository the answer is for, or the folder itself where there is none */
  folder: string;
  /** which repository, and which text: what the answer is kept under. Main's own. */
  key: string;
  digest: string;
  programs: FolderProgram[];
  /** what else they set, as `key = value`; what it may do without asking comes first */
  settings: string[];
  /** the files whose contents are not shown */
  files: string[];
  /** why they cannot be shown, and so cannot be used from here either */
  unreadable?: FolderUnreadable;
  /** what is different with Claude; absent for Codex */
  claude?: ClaudeFolderAsk;
}

export interface ClaudeFolderAsk {
  /**
   * Who keeps a yes. `cli`: Claude Code, as its own answer about the whole project.
   * `app`: this app, for exactly these settings.
   */
  kept: 'cli' | 'app';
  /**
   * What else is off in the session. `servers`: the user's own tool servers that run on
   * this computer. `project`: everything of the project, its CLAUDE.md, skills and agents too.
   */
  off: 'servers' | 'project';
}

/** The notice on a card. */
export interface FolderSettingsNotice extends FolderSettingsAsk {
  id: string;
  cardId: string;
  /** the AI's name, as the app shows it */
  ai: string;
}

/** One answer the user gave, for the list in Settings. */
export interface FolderSettingsDecision {
  key: string;
  /** the AI's name, as the app shows it */
  ai: string;
  folder: string;
  use: boolean;
  /**
   * It was taken back, and that could not be saved: this folder is asked about again
   * now, and the yes counts again once the app has started anew.
   */
  returns?: true;
}
