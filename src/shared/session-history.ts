// What the session-history picker shows (P2-E20-01, §5.33) — the wire shape,
// shared so main and the renderer cannot describe a row differently.
//
// Lives in `shared/` for the reason `SessionSummary` (#797) and `MentionPrompt`
// (#798) do: the preload bridge is typed off main's answer, and a type declared
// on only one side is a promise the wire does not keep.

/**
 * One past conversation, as a row in the picker.
 *
 * The DESCRIPTION is the whole point of this type — `listConversations` already
 * answers ids and mtimes, and an id is not something a person recognises.
 */
export interface ConversationRow {
  /** the conversation id — what `--resume` is given, and what identifies a row */
  nativeId: string;
  /**
   * The project folder this conversation belongs to.
   *
   * Read from the transcript's OWN `cwd` rather than reversed out of the
   * directory name: the directory is `slugForCwd`'s output, which replaces
   * every character that is not a letter or digit with `-` (#1487) and is
   * therefore not invertible — a
   * folder cannot be recovered from it, only compared against it. Reading the
   * file's own `cwd` is also what makes a conversation started outside
   * switchboard listable at all.
   */
  folder: string;
  /**
   * What the row SAYS — the CLI's own `ai-title` when the conversation has one,
   * else its first user prompt, else empty.
   *
   * MEASURED across the 200 most recently written transcripts on the owner's
   * machine (2026-09-16, `spike/findings/e20-836-transcript-head.md`):
   * `ai-title` present **192/200 within the window this actually reads**
   * (195/200 counting three that sit past it), a first user prompt 200/200, and
   * `summary` **0/200**. The in-window number is the one quoted here because it
   * is the one the behaviour rests on — the issue's 196/200 was a different
   * sample answering "anywhere in the file". Nothing may be built on `summary`:
   * it would render blank for every conversation on this machine.
   */
  description: string;
  /**
   * Which of those two the description came from, or `none`.
   *
   * Carried to the renderer rather than inferred there because the row is
   * styled by it: a first prompt is the user's own words and is shown as a
   * quotation, while a title is the CLI's summary of them. `none` is a real
   * state — a conversation whose head window held neither — and the row says so
   * in words instead of rendering an empty line.
   */
  descriptionFrom: 'title' | 'prompt' | 'none';
  /** transcript mtime: when this conversation was last written to */
  lastActiveMs: number;
  /**
   * A CARD ALREADY HOLDS THIS CONVERSATION, so picking it must not open a
   * second one into the same file.
   *
   * Measured 2026-08-15 and recorded in the Claude adapter: plain `--resume`
   * APPENDS to the transcript rather than forking it. Two cards resumed into
   * one conversation therefore both write to one file. Every existing guard
   * against that (#484's `claimed` list, #539's ceded ids) protects the
   * automatic repair path; a user-driven picker is a new door into the same
   * failure, so the row carries the answer and main refuses the pick as well.
   */
  claimed: boolean;
  /**
   * Where this conversation stands to the card that ASKED (#1550), when one did:
   *
   *  - `current` — the conversation the card is in now;
   *  - `left`    — the one it was in before its last history pick, which the
   *                list puts FIRST.
   *
   * Why `left` exists at all: the owner switched a card to an older
   * conversation and then could not find his way back. The row was there, but
   * it opened with the same `/start-ticket SK-95…` command as the conversation
   * from before his `/clear`, nothing said which one he had just been in, and he
   * picked the look-alike. A first prompt is not a name; the card's own memory
   * of where it just was is.
   */
  here?: 'current' | 'left';
  /**
   * The folder this conversation ran in is GONE (#1643) — a worktree removed
   * since, a deleted folder, an unplugged drive. The conversation itself is
   * still on disk and the CLI resumes it by id from any folder (measured,
   * `spike/findings/1638-transcripts-after-removal.md`), so the row stays
   * pickable: it asks where to reopen it instead of opening a card that
   * cannot start. Absent for every row whose folder is there.
   */
  folderGone?: true;
  /**
   * Where to offer reopening a `folderGone` row (#1643): the main folder of
   * the project the gone folder belonged to, when main can tell. Absent:
   * the user picks a folder.
   */
  reopenIn?: string;
  /**
   * The user pinned this conversation (issue 1657): the picker draws it in
   * its Pinned section, above the newest-first list. Absent for every row
   * that is not pinned.
   */
  pinned?: true;
  /** when it was pinned (epoch ms), so the Pinned section keeps its order */
  pinnedAt?: number;
  /**
   * Listed ONLY because it is pinned (issue 1748): found past the newest rows
   * the answer counts, or filed under another folder (`filedElsewhere`). The
   * picker's "Showing the N most recent" counts the rows WITHOUT this mark, so
   * the sentence stays true however old the pins are.
   */
  pinnedExtra?: true;
  /**
   * Pinned in the folder the list is about, but the CLI has since filed it
   * under ANOTHER folder (issue 1748): its agent moved into a worktree, and
   * the CLI moves the transcript with it. Listed here because a pin is a
   * promise that the row stays where the user put it; `folder` says where it
   * lives now, and the row says so. Only in the folder scope: All projects
   * lists it once, under its own folder.
   */
  filedElsewhere?: true;
}

/**
 * One pinned conversation (issue 1657), as main keeps it: the id and when it
 * was pinned. Stored per folder in the app's own workspace file; the
 * conversation's transcript is never touched.
 */
export interface PinnedConversation {
  nativeId: string;
  pinnedAt: number;
}

/** What `transcripts:pin` is asked: pin (or unpin) one conversation of a folder. */
export interface ConversationPinRequest {
  /** the folder the conversation belongs to (the row's own `folder`) */
  folder: string;
  nativeId: string;
  pinned: boolean;
}

/**
 * Bounds on the pins kept (issue 1657). A pin is a few dozen bytes, but the
 * list rides on every history answer, and the picker's Pinned section is meant
 * to be short: past this many in one folder, the oldest pin goes.
 */
export const MAX_PINS_PER_FOLDER = 50;
/** ...and past this many folders with pins, the folder pinned in least recently goes. */
export const MAX_PINNED_FOLDERS = 200;
/** The longest folder a pin is kept under: a path, not prose. */
export const MAX_PIN_FOLDER_CHARS = 1024;

/**
 * The picker's answer for one scope.
 *
 * `unknown` rather than an empty list when a directory could not be read or is
 * past `MAX_LISTED_CONVERSATIONS` — §5.33's rule, and `listConversations`' own:
 * a list that quietly omits the conversation you want is worse than one that
 * admits its limit. The renderer says which it was.
 */
export type ConversationHistory =
  | {
      status: 'ok';
      rows: ConversationRow[];
      /**
       * More conversations exist than were returned.
       *
       * Distinct from the `unknown` refusal above: that one declined to look,
       * this one looked and is handing back the newest `limit` of what it
       * found. EITHER scope can set it — a folder holding more conversations
       * than the limit truncates too, which `history.test.ts` pins.
       */
      truncated: boolean;
      /**
       * Some project directories were not read at all (issue 1748): the
       * all-projects scan skips a directory it cannot list or one past
       * `MAX_LISTED_CONVERSATIONS`, and stops at `MAX_HISTORY_DIRS`. Distinct
       * from `truncated`, which is also set when everything was read and there
       * were simply more rows than the cap: only this one may say "some
       * projects were skipped". Absent when none were.
       */
      projectsSkipped?: true;
    }
  | { status: 'unknown'; reason: string };

/** What the renderer asks for. `folder` is required for the `folder` scope and
 *  ignored for `all`. */
export interface ConversationHistoryRequest {
  scope: 'folder' | 'all';
  folder?: string;
  limit?: number;
  /** the card asking, so its own rows can say `here` (#1550); absent = no marks */
  cardId?: string;
}

/**
 * How many distinct folders one history answer checks for `folderGone`
 * (#1643): one stat each, and the list is capped at `MAX_HISTORY_ROWS` rows
 * anyway, so this is the same bound said for the stats.
 *
 * PINNED ROWS' FOLDERS ARE CHECKED ON TOP OF THIS (issue 1748): a pinned row
 * found past the cap is listed last, so in a list spanning more folders than
 * this its folder was never checked. They are bounded by the pins themselves.
 */
export const MAX_GONE_CHECKS = 300;

/**
 * The most rows a single answer carries.
 *
 * The all-projects scope crosses ~3,000 transcripts on the owner's machine and
 * every row costs a bounded head read, so the scan is capped at what a person
 * can plausibly search rather than at what the disk holds. Type-to-search
 * filters within the answer; it does not re-scan.
 */
export const MAX_HISTORY_ROWS = 300;
