// Two PMs of one project and one piece of work (issue 2352). Each PM has a board
// of its own and does not see the others', so switchboard looks for them: an item
// whose ticket, branch or worktree another PM of the project has at work is not
// started, and the refusal names that PM.
//
// AT WORK is an item that has not ended and has, or had, a session: until it has
// ended, what was done for it is still on its way somewhere.
import { commandIdOf, openJobs, type JobItem, type PmRecord } from '../../shared/pm';
import { pathKey } from '../../shared/projects';

/** What a start asks for. */
export interface Claim {
  /** the item, as it stands on the asking PM's board */
  item: Pick<JobItem, 'id' | 'was' | 'title' | 'link' | 'sessions'>;
  branch?: string;
  /** an existing worktree; never the project's main folder, which is nobody's */
  folder?: string;
}

export interface OtherPm {
  name: string;
  record: PmRecord;
}

const ticketOf = (item: Pick<JobItem, 'id' | 'was'>): string => commandIdOf(item).trim().replace(/^#/, '').toLowerCase();

/** One spelling for a ticket's address: what comes after `#`, and a last `/`, name the same ticket. */
function addressOf(link: string): string {
  try {
    const u = new URL(link);
    return `${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
  } catch {
    return link.trim().toLowerCase();
  }
}

/** Two addresses decide it. Without both, the ids do, and two PMs can mean different work by "1". */
function sameTicket(a: Claim['item'], b: Claim['item']): 'link' | 'id' | undefined {
  if (a.link && b.link) return addressOf(a.link) === addressOf(b.link) ? 'link' : undefined;
  return ticketOf(a) !== '' && ticketOf(a) === ticketOf(b) ? 'id' : undefined;
}

/**
 * Why this item is not started, or undefined. `key`: one spelling for a folder.
 * Two branches are compared like two paths: to git a branch is a file, so on
 * Windows and macOS `Fix/A` is `fix/a`.
 */
export function clashWith(others: readonly OtherPm[], claim: Claim, key: (folder: string) => string): string | undefined {
  const { item, branch } = claim;
  const folder = claim.folder === undefined ? undefined : key(claim.folder);
  // it has been worked on here already: what is left is to go on with it
  const begun = item.sessions.length > 0;
  const mine = folder !== undefined && item.sessions.some((s) => s.folder !== undefined && key(s.folder) === folder);
  for (const { name, record } of others) {
    for (const theirs of openJobs(record).flatMap((j) => j.items)) {
      if (theirs.ending || (!theirs.starting && theirs.sessions.length === 0)) continue;
      const who = `the PM "${name}" of this project`;
      const its = `its item "${theirs.id}" (${theirs.title})`;
      const leave = 'Leave it to that PM: set needs_you on your item, and tell the user, who decides which of you goes on with it';
      const same = begun ? undefined : sameTicket(item, theirs);
      if (same) {
        return (
          `${who} is at work on that ticket already, as ${its}. ${leave}` +
          (same === 'id'
            ? '. If yours is other work that only has the same id, end this item as cancelled, saying so, and add it again under another id'
            : '')
        );
      }
      const places = [...(theirs.starting ? [theirs.starting] : []), ...theirs.sessions];
      if (branch !== undefined && places.some((p) => p.branch !== undefined && pathKey(p.branch) === pathKey(branch))) {
        return `${who} has the branch "${branch}" at work, for ${its}. Take another branch if yours is other work. ${leave}`;
      }
      if (folder !== undefined && !mine && places.some((p) => p.folder !== undefined && key(p.folder) === folder)) {
        return `${who} has that worktree at work, for ${its}. Take another one if yours is other work. ${leave}`;
      }
    }
  }
  return undefined;
}
