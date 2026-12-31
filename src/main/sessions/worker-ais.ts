// The AIs a PM may start a worker session on (issue 2344): what one is called,
// whether it can be used now, and which models it offers.
//
// A PM ON CLAUDE asks nothing here about a worker on Claude: Claude is there, and
// not one such start waits for an answer about another AI. A PM on another AI
// (issue 2345) does ask about Claude, as about any other.
//
// NO TURN IS SPENT. "Installed and signed in" is what Settings > AIs shows, asked
// again when that answer is old; the models come from the AI's own list
// (`startOffers`) or from a session of it that is running.
import { CLAUDE_AI_ID, type AiListItem } from '../../shared/ais';
import { errorText } from '../../shared/error-text';
import type { StartOffer } from '../../shared/models';
import { cleanSenderName } from '../../shared/sibling-message';
import type { ProviderCapabilities } from '../extensibility/contributions';
import type { WorkerAi } from '../pm/prompts';

/** An answer to "is it signed in?" this new is taken as it is. */
export const CHECK_FRESH_MS = 60_000;

export interface WorkerAisDeps {
  /** what Settings > AIs lists (`AiCatalogService.list`) */
  items(): readonly AiListItem[];
  /** ask again whether they are installed and signed in: this one, or all of them */
  check(providerId?: string): Promise<unknown>;
  adapter(ai: string):
    | { displayName: string; capabilities?: Pick<ProviderCapabilities, 'startedModes' | 'instructionFiles' | 'startOffers'> }
    | undefined;
  /** live sessions on this AI */
  runningOn(ai: string): readonly string[];
  /** what a live session says its AI offers; null = it does not say */
  offersOf(liveId: string): Promise<StartOffer[] | null>;
  log: { warn(msg: string, data?: Record<string, unknown>): void };
  now?: () => number;
}

const CLAUDE_NAME = 'Claude Code';
const plain = (s: string): string => s.trim().toLowerCase();

/** Why this AI is for a PM in full-auto only: nobody has checked what its modes let through. */
export const noLimitsWords = (ai: string): string =>
  `Switchboard cannot limit what ${ai} does without asking, so only a PM in full-auto can start it`;

export class WorkerAis {
  constructor(private readonly deps: WorkerAisDeps) {}

  /** The id of an AI by what somebody calls it; undefined = none that is set up here. */
  idOf(said: string): string | undefined {
    const want = plain(said);
    if (want === 'claude' || want === CLAUDE_AI_ID || want === plain(CLAUDE_NAME)) return CLAUDE_AI_ID;
    const items = this.registered();
    // an id first: a name is the user's own words for an AI they added by hand
    return (
      items.find((i) => plain(i.id) === want) ??
      items.find((i) => plain(i.item.entry.id) === want) ??
      items.find((i) => plain(i.item.entry.name) === want || plain(this.deps.adapter(i.id)?.displayName ?? '') === want)
    )?.id;
  }

  /** What it is called where the user reads it; the id itself when nothing is known of it. */
  nameOf(ai: string): string {
    if (ai === CLAUDE_AI_ID) return CLAUDE_NAME;
    const name = this.itemOf(ai)?.entry.name ?? this.deps.adapter(ai)?.displayName ?? ai;
    return cleanSenderName(name);
  }

  /** What a worker session on it has to be told; undefined for Claude, and when it is not set up. */
  words(ai: string): WorkerAi | undefined {
    const adapter = ai === CLAUDE_AI_ID ? undefined : this.deps.adapter(ai);
    if (!adapter) return undefined;
    const reads = adapter.capabilities?.instructionFiles;
    return { name: this.nameOf(ai), ...(reads ? { reads } : {}), ...(this.limited(ai) ? {} : { mayAsk: true as const }) };
  }

  /** Does the app know what our modes are on it? (issue 2430) */
  limited(ai: string): boolean {
    return ai === CLAUDE_AI_ID || this.deps.adapter(ai)?.capabilities?.startedModes !== undefined;
  }

  /** Why no session can be started on it now, as a refusal a PM can read; undefined = it can. */
  async refusal(ai: string): Promise<string | undefined> {
    if (this.isFree(ai) && !this.stale(ai)) return undefined;
    await this.look(ai);
    const item = this.itemOf(ai);
    if (this.isFree(ai)) return undefined;
    const name = this.nameOf(ai);
    const why = !this.isRegistered(ai)
      ? `${name} is not set up here`
      : item?.detection?.installed === false
        ? `${name} is not installed on this computer`
        : `${name} is not signed in`;
    return `nothing was started: ${why}. ${await this.instead()}`;
  }

  /** The refusal of an AI nobody here knows. */
  async unknown(said: string): Promise<string> {
    return `nothing was started: "${cleanSenderName(said)}" is not an AI that is set up here. ${await this.instead()}`;
  }

  /** What it offers, each model with its effort levels; null = it could not be asked. */
  async offers(ai: string): Promise<StartOffer[] | null> {
    try {
      const own = this.deps.adapter(ai)?.capabilities?.startOffers;
      const said = own ? await own() : undefined;
      if (said && said.length > 0) return said;
      for (const liveId of this.deps.runningOn(ai).slice(0, 1)) {
        const got = await this.deps.offersOf(liveId);
        if (got && got.length > 0) return got;
      }
    } catch (err) {
      this.deps.log.warn('the models of an AI could not be read', { ai, error: errorText(err) });
    }
    return null;
  }

  // ── inside ───────────────────────────────────────────────────────────────

  private async instead(): Promise<string> {
    if (this.registered().some((i) => this.stale(i.id))) await this.look();
    const names = this.registered()
      .filter((i) => i.id !== CLAUDE_AI_ID && this.isFree(i.id))
      .map((i) => (this.limited(i.id) ? this.nameOf(i.id) : `${this.nameOf(i.id)} (only while you are in full-auto)`));
    // nothing here knows of Claude in a build that does not list it: it is not said to be missing
    const claude = !this.itemOf(CLAUDE_AI_ID) || this.isFree(CLAUDE_AI_ID) ? [CLAUDE_NAME] : [];
    return (
      `The AIs that can be used now: ${[...claude, ...names].join(', ') || 'none'}. Tell the user, who sets up an AI and signs in under ` +
      'Settings > AIs. Do not start the work on another AI than the one that was asked for unless the user says so'
    );
  }

  private async look(ai?: string): Promise<void> {
    try {
      await this.deps.check(ai);
    } catch (err) {
      this.deps.log.warn('could not look whether an AI is there', { ai, error: errorText(err) });
    }
  }

  private registered(): { id: string; item: AiListItem }[] {
    return this.deps.items().flatMap((item) => (item.registered && item.providerId ? [{ id: item.providerId, item }] : []));
  }

  private itemOf(ai: string): AiListItem | undefined {
    return this.deps.items().find((i) => i.providerId === ai);
  }

  private isRegistered(ai: string): boolean {
    return this.itemOf(ai)?.registered === true && this.deps.adapter(ai) !== undefined;
  }

  /**
   * Nothing speaks against it. An answer that says `unknown` does not: an AI added
   * by hand can never say, and one that was too slow to answer may well be there.
   * The session itself says so when it is not.
   */
  private isFree(ai: string): boolean {
    const d = this.itemOf(ai)?.detection;
    return this.isRegistered(ai) && d?.installed !== false && d?.login !== 'logged-out';
  }

  private stale(ai: string): boolean {
    const d = this.itemOf(ai)?.detection;
    return !d || (this.deps.now ?? Date.now)() - d.probedAt > CHECK_FRESH_MS;
  }
}
