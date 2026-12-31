// What the cards say about a folder's own settings that were left out of their
// session (`shared/folder-ai-settings.ts`): one notice per card, for the session
// that runs on it now.
//
// IN MEMORY ONLY. Every start looks at its folder afresh, so a notice is said again
// for as long as nobody has decided. What the user decides is kept by `answers`.
//
// THE USER ANSWERS, AND NOBODY ELSE: the window's two buttons end in `decide`, over a
// channel only the window has. No tool of the bus leads here.
import { randomUUID } from 'crypto';
import type { FolderSettingsAsk, FolderSettingsNotice } from '../../shared/folder-ai-settings';

export class FolderSettingsNotices {
  private readonly byCard = new Map<string, FolderSettingsNotice>();

  constructor(
    private readonly answers: { decide(ask: FolderSettingsAsk, use: boolean): boolean },
    private readonly changed: (list: FolderSettingsNotice[]) => void
  ) {}

  /** A session started on this card. Without an `ask` there is nothing to say, and what was said goes. */
  started(cardId: string, ai: string, ask: FolderSettingsAsk | undefined): void {
    const had = this.byCard.delete(cardId);
    if (ask) this.byCard.set(cardId, { ...ask, id: randomUUID(), cardId, ai });
    if (had || ask) this.changed(this.list());
  }

  list(): FolderSettingsNotice[] {
    return [...this.byCard.values()];
  }

  /**
   * The user pressed a button. The answer is for what MAIN has under this id, and so
   * for the text the notice was about, whatever the folder holds by now. True when
   * the settings are used from the next start on.
   */
  decide(id: string, use: boolean): boolean {
    const notice = this.list().find((n) => n.id === id);
    if (!notice) return false;
    const kept = this.answers.decide(notice, use);
    if (use && !kept) return false;
    // one question, asked on every card of the repository: answered on all of them.
    // One about settings nobody could read is only put away, here. A yes that Claude Code
    // keeps is for the project, whatever its settings say.
    const forAll = use && notice.claude?.kept === 'cli';
    for (const n of this.list()) {
      if (n.id === id || (kept && n.key === notice.key && (forAll || n.digest === notice.digest))) this.byCard.delete(n.cardId);
    }
    this.changed(this.list());
    return use;
  }
}
