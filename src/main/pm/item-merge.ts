// `merge_item` (issue 2413): a PM merges an item's branch into the one it works on,
// in its own checkout. The merge is the app's own (`WorktreeFinisher.mergeItem`),
// which looks first for files Git ignores and would write over without a word.
//
// HERE: which folder and branch are the item's, and what the PM is told. Every
// refusal says what is so and what to do next; the PM reads nothing else.
import { lineOf, type Job, type JobItem, type JobPolicy } from '../../shared/pm';
import { MERGE_ITEM_TOOL, USER_ASKED_ARG, type ItemEndingKind } from '../../shared/pm-tools';
import type { FinishRefusal } from '../../shared/projects';
import type { ItemMerge, ItemMergeOutcome } from '../workspace/worktree-finish';

/** Where the work of this item is: the newest worker session that did it and has a place on record. Undefined: nobody wrote one down. */
export function placeOfWork(item: JobItem): { folder: string; branch?: string } | undefined {
  const work = item.sessions.filter((s) => s.purpose === 'work' && s.folder);
  const folder = work.at(-1)?.folder;
  if (folder === undefined) return undefined;
  // a retry is started in the worktree that is there, and names no branch
  const branch = work.filter((s) => s.folder === folder && s.branch).at(-1)?.branch;
  return { folder, ...(branch ? { branch } : {}) };
}

/** With a start command, its own workflow makes the pull request: that is one too. */
export const byPullRequest = (p: Pick<JobPolicy, 'mergePolicy'>): boolean => p.mergePolicy !== 'leave-branch';

/** What the PM passes once the user has said so. */
const whenAsked = (what: string): string => `Only when the user asked you to merge it here${what}, call ${MERGE_ITEM_TOOL} again with "${USER_ASKED_ARG}" set to true`;

/** The user no longer wanted it, so its branch goes nowhere by itself. */
export const cancelledWords = (id: string): string =>
  `item "${id}" has ended as cancelled, so its work is not merged. ${whenAsked(' all the same')}`;

/** Nothing on record says where the item's work is. */
export function noPlace(job: Job, item: JobItem): string {
  const own = item.sessions.some((s) => s.ownTree);
  return own
    ? `item "${item.id}" ran with a start command that made its own worktree, and switchboard does not know its branch. Tell the user: ` +
        'in the menu of that worktree they can choose to merge it locally'
    : `item "${item.id}" has no branch: no worker session has worked on it in a folder of its own` +
        (job.state === 'finished' || item.ending ? '. There is nothing to merge' : '. Start one with start_session first');
}

/** The names, for a sentence: one line each, and how many are not shown. */
function names(files: readonly string[] | undefined, more = 0): string {
  const list = (files ?? []).map((f) => lineOf(f, 300)).filter((f) => f !== '');
  return list.length === 0 ? '' : `\n${list.map((f) => `- ${f}`).join('\n')}${more > 0 ? `\n- and ${more} more` : ''}\n`;
}

/** What it answers when the branch is in. `ended`: how the item has ended, if it has. */
export function mergedWords(id: string, r: Extract<ItemMergeOutcome, { kind: 'merged' | 'nothing' }>, into: string, ended?: ItemEndingKind): string {
  const branch = lineOf(r.branch ?? '', 300);
  const at = r.sha ? `, at commit ${r.sha.slice(0, 12)},` : '';
  if (r.kind === 'nothing') {
    return (
      `There is nothing to merge: "${r.base}" has every commit of "${branch}"${at.replace(/,$/, '')} already. If you did not expect that, look whether the ` +
      `worker session of item ${id} committed its work. ${ended ? `The item has ended already (${ended}).` : 'If the work has landed, end the item with end_item.'}`
    );
  }
  const strays = names(r.files, r.more);
  return (
    `The branch "${branch}" of item ${id}${at} is merged into "${r.base}", in your folder ${into}. Nothing was pushed. ` +
    (ended
      ? `Check the result. The item has ended already (${ended}), so there is nothing more to do on the board.`
      : 'The item has not ended: check the result, then end it with end_item.') +
    (r.hooks?.length
      ? `\nGit has a hook here that "git merge" runs and this merge did not: ${r.hooks.join(', ')}. Look yourself at what it checks, or tell the user.`
      : '') +
    (strays
      ? `\nThese files came in under the old name of a folder that "${r.base}" has renamed. Move them if they belong in the new one:${strays.trimEnd()}`
      : '')
  );
}

type Refused = Extract<ItemMergeOutcome, { kind: 'refused' }>;

/** Its worktree is on a branch that is not the one it was made for. Which of the two is the work is not ours to guess. */
export function otherBranchWords(id: string, r: Extract<ItemMergeOutcome, { kind: 'other-branch' }>, folder: string): string {
  const [made, now] = [lineOf(r.made, 300), lineOf(r.branch ?? '', 300)];
  return (
    `the branch of item "${id}" is "${made}", and its worktree (${folder}) is on "${now}" now. Find out which of them has the work of the item. ` +
    `If it is "${made}", have that worktree put back on it. If it is "${now}", have that work put on "${made}" in the worktree. Then call ${MERGE_ITEM_TOOL} again. ` +
    'When you cannot tell, or the worktree is used for something else now, ask the user'
  );
}

/** For a reason that a worker session would see to, when the item has ended. */
const noWorker = (ended: ItemEndingKind): string =>
  `. The item has ended (${ended}), so no new worker session can be started for it: when none of its sessions is open any more, tell the user`;
const FOR_A_WORKER: readonly FinishRefusal[] = ['dirty', 'detached', 'conflicts'];

/** Why it was not merged, and what to do now. */
export function whyNot(id: string, r: Exclude<ItemMergeOutcome, { kind: 'merged' | 'nothing' }>, m: Pick<ItemMerge, 'folder' | 'into'>, ended?: ItemEndingKind): string {
  const other = r.kind === 'other-branch';
  const words = other ? otherBranchWords(id, r, m.folder) : notMergedWords(id, r, m);
  return words + (ended && (other || FOR_A_WORKER.includes(r.code)) ? noWorker(ended) : '');
}

/** The words for one reason. `into`: the PM's folder. */
export function notMergedWords(id: string, r: Refused, m: Pick<ItemMerge, 'folder' | 'into'>): string {
  const files = names(r.files, r.more);
  const target = lineOf(r.detail ?? '', 300);
  const branch = r.branch ? `"${lineOf(r.branch, 300)}"` : 'its branch';
  const said = target ? ` (${lineOf(r.detail ?? '', 400)})` : '';
  const some: Partial<Record<FinishRefusal, () => string>> = {
    'no-worktree': () =>
      `the worktree of item "${id}" (${m.folder}) is not there any more, and neither is a branch of it that switchboard knows. Tell the user`,
    'half-removed': () =>
      `the worktree of item "${id}" (${m.folder}) was only half removed. Tell the user: Remove worktree in its menu finishes that. Then call merge_item again`,
    'is-primary': () =>
      `item "${id}" was worked on in the project's main folder and has no branch of its own, so there is nothing to merge`,
    detached: () =>
      `the worktree of item "${id}" (${m.folder}) is on no branch. Have its worker session put its commits on a branch there, then call merge_item again`,
    'has-remote': () =>
      'this repository has a remote, and the merge policy of this job is a pull request. Finish the item with a pull request. ' +
      whenAsked(' instead'),
    'no-base': () =>
      `git has no branch that item "${id}" goes back to. Tell the user to set "New worktrees start from" in the project's settings`,
    'target-gone': () =>
      `item "${id}" belongs on the branch "${target}", and that one is not there any more: it was renamed or deleted. Ask the user where it goes now`,
    'target-unusable': () => `item "${id}" belongs on the branch "${target}", a name switchboard cannot give to git. Tell the user`,
    'primary-not-on-base': () => notHere(id, target, m.into),
    'target-not-out': () => notHere(id, target, m.into),
    'target-merging': () =>
      `a merge is under way in your own folder (${m.into}). Finish it, or have the user say what becomes of it, then call merge_item again`,
    'target-dirty': () => dirtyHere(m.into, files),
    'primary-dirty': () => dirtyHere(m.into, files),
    'primary-hidden': () =>
      `the merge changes files in your folder that are changed there too, and that git was told not to look at:${files}They belong to somebody. ` +
      'Tell the user which they are, and call merge_item again once they have dealt with them',
    'target-overwrites': () => inTheWay(id, m.into, files),
    'primary-overwrites': () => inTheWay(id, m.into, files),
    dirty: () =>
      files
        ? `the worktree of item "${id}" (${m.folder}) has work that is not committed:${files}Have its worker session commit it, or say why it ` +
          'does not belong to the item, then call merge_item again'
        : `git could not read what is changed in the worktree of item "${id}" (${m.folder}). Look there before you call merge_item again`,
    conflicts: () =>
      `${branch} and the branch it goes into have changed the same lines${files ? `:${files}` : '. '}The merge was taken back, and your folder is as it was. ` +
      `Have a worker session of the item merge your branch into ${branch} in its own worktree, solve the conflicts there and check the ` +
      'result. Then call merge_item again',
    'not-kept': () =>
      `if the merge failed, it could cost files that git does not look at, and switchboard could not make a copy of them first:${files}Tell the user which they are`,
    'kept-copy': () =>
      `the merge failed, and these files in your folder could not be put back as they were:${files}Copies are in ${target}. Tell the user ` +
      'now, and do nothing in your folder until they have looked',
    busy: () => 'something else is being done with that worktree or with your folder right now. Wait a little, then call merge_item again',
    'git-failed': () =>
      files
        ? `${lineOf(r.detail ?? '', 400)}. Your folder (${m.into}) is still in the middle of that merge, with conflicts in:${files}Tell the user`
        : `git could not do it${said}. Look at "git status" in your folder (${m.into}) before you try again, and tell the user if it goes on`,
  };
  return some[r.code]?.() ?? `it could not be done: ${r.code}${said}. Tell the user`;
}

const notHere = (id: string, target: string, into: string): string =>
  `item "${id}" belongs on the branch "${target}", and your folder (${into}) is not on that one. Do not switch branches by yourself: tell the user, ` +
  'who can put your folder on it, or say where the item goes now';

const dirtyHere = (into: string, files: string): string =>
  files
    ? `your own folder (${into}) has changes that are not committed:${files}They belong to somebody, so do not clear them away. Commit them if ` +
      'they are yours; else tell the user. Then call merge_item again'
    : `git could not read what is changed in your own folder (${into}). Look at "git status" there before you call merge_item again`;

const inTheWay = (id: string, into: string, files: string): string =>
  `item "${id}" brings files that your folder (${into}) has too, where git ignores them. Git would write over them without a word:${files}` +
  'They may be the only copy of something, such as local settings. Tell the user which they are, and call merge_item again once ' +
  'they have been moved or renamed. Do not merge it another way';
