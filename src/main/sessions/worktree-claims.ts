// Which worktrees each card's session says it made (issue 1884), off the
// neutral `worktree-made` events, and the worktrees `start_session` builds for
// it (`StartedSessions.onBuildClaim`; taken back when the build made nothing,
// issue 1901).
//
// Kept per CARD, not per live process: the box says "made by X" for as long
// as X's card is open, and a session that stopped is still the one that made
// it. Dropped with the card (`forget`). Not persisted: after a restart the box
// falls back to how long since it was worked in, which is true, rather than a
// maker nobody can check any more.
//
// Main does not match a claim to a worktree. The window does, against the
// project's own worktree list (`shared/worktree-maker`), which it already has
// and keeps current; a claim here is only what the session said, and when.
import { clipCodeUnits } from '../../shared/clip-text';
import { CLAIMS_PER_CARD_MAX, CLAIM_FIELD_MAX, type WorktreeClaim } from '../../shared/worktree-maker';

export class WorktreeClaims {
  private readonly byCard = new Map<string, WorktreeClaim[]>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /**
   * One more claim for a card; answers the card's whole list (oldest first).
   * A claim naming the same folder or branch again replaces the older one
   * (made, removed and made again: the newest time is the true one).
   */
  add(cardId: string, made: { path?: string; branch?: string; cwd?: string }): WorktreeClaim[] {
    const clip = (v: string | undefined): string | undefined =>
      typeof v === 'string' && v.trim() !== '' ? clipCodeUnits(v.trim(), CLAIM_FIELD_MAX) : undefined;
    const path = clip(made.path);
    const branch = clip(made.branch);
    if (!path && !branch) return this.forCard(cardId);
    const cwd = clip(made.cwd);
    const claim: WorktreeClaim = {
      at: this.now(),
      ...(path ? { path } : {}),
      ...(path && cwd ? { cwd } : {}),
      ...(branch && !path ? { branch } : {}),
    };
    const same = (c: WorktreeClaim): boolean =>
      claim.path !== undefined ? c.path === claim.path && c.cwd === claim.cwd : c.branch === claim.branch;
    const list = (this.byCard.get(cardId) ?? []).filter((c) => !same(c));
    list.push(claim);
    while (list.length > CLAIMS_PER_CARD_MAX) list.shift();
    this.byCard.set(cardId, list);
    return [...list];
  }

  forCard(cardId: string): WorktreeClaim[] {
    return [...(this.byCard.get(cardId) ?? [])];
  }

  /** Every card with claims: what a window that loads late pulls. */
  all(): Record<string, WorktreeClaim[]> {
    const out: Record<string, WorktreeClaim[]> = {};
    for (const [cardId, list] of this.byCard) out[cardId] = [...list];
    return out;
  }

  /**
   * A worktree the card claimed by its BRANCH was never made after all
   * (issue 1901: a `start_session` build that failed, or was discarded).
   * Answers the card's new list, or null when it had no such claim.
   */
  dropBranch(cardId: string, branch: string): WorktreeClaim[] | null {
    const list = this.byCard.get(cardId);
    const name = clipCodeUnits(branch.trim(), CLAIM_FIELD_MAX);
    if (!list || !list.some((c) => c.branch === name)) return null;
    const kept = list.filter((c) => c.branch !== name);
    if (kept.length > 0) this.byCard.set(cardId, kept);
    else this.byCard.delete(cardId);
    return [...kept];
  }

  /** The card is closed (card ids are reused): true when it had any. */
  forget(cardId: string): boolean {
    return this.byCard.delete(cardId);
  }
}
