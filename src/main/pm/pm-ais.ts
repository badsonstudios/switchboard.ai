// Can this AI be a PM's (issue 2345)? One place in main for all who ask: a new PM,
// its first message, a switch, and "Make this a PM". The rule itself is
// `shared/pm-ai.ts`, which the window reads too, to grey the ones that cannot.
//
// What is known can be out of date: somebody signs in outside the app. So a no
// that could have been put right is looked at again before it is given (`refusal`).
import { CLAUDE_AI_ID, type AiListItem } from '../../shared/ais';
import { errorText } from '../../shared/error-text';
import type { PmAnswer } from '../../shared/pm';
import { noPmWords, whyNoPm, type PmAiNo } from '../../shared/pm-ai';

export interface PmAisDeps {
  /** what Settings > AIs lists (`AiCatalogService.list`) */
  items(): readonly AiListItem[];
  /** ask again whether it is installed and signed in */
  check(ai: string): Promise<unknown>;
  nameOf(ai: string): string;
  /** the AI new sessions start on */
  defaultAi(): string;
  log: { warn(msg: string, data?: Record<string, unknown>): void };
}

export type PmAiRefusal = Extract<PmAnswer, { ok: false }>;

export class PmAis {
  constructor(private readonly deps: PmAisDeps) {}

  /** As far as it is known now. An answer that cannot be read is no refusal. */
  why(ai: string): PmAiNo | undefined {
    try {
      return whyNoPm(this.deps.items().find((i) => i.providerId === ai));
    } catch (err) {
      this.deps.log.warn('pm: reading whether an AI can be a PM threw', { ai, error: errorText(err) });
      return undefined;
    }
  }

  /** The same, after another look where that can change the answer. Never rejects. */
  async refusal(ai: string): Promise<PmAiRefusal | undefined> {
    let no = this.why(ai);
    if (no === 'signed-out' || no === 'not-installed') {
      try {
        await this.deps.check(ai);
      } catch (err) {
        this.deps.log.warn('pm: could not look whether an AI is there', { ai, error: errorText(err) });
      }
      no = this.why(ai);
    }
    return no && this.answer(ai, no);
  }

  answer(ai: string, no: PmAiNo): PmAiRefusal {
    const name = this.deps.nameOf(ai);
    return { ok: false, reason: 'other-ai', message: noPmWords(no, name), ai: { no, name } };
  }

  /**
   * The AI a new PM is made on: the user's own default. Only when that one can never
   * be a PM is it Claude; one that has to be signed in to first is still their choice,
   * and the PM's page says what is missing.
   */
  forNew(): string {
    const ai = this.deps.defaultAi();
    const no = this.why(ai);
    return no === 'no-reopen' || no === 'not-set-up' ? CLAUDE_AI_ID : ai;
  }
}
