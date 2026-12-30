// Which sessions know a file (E43 step 6c, issue 2108): the ones to tell when the
// user has changed it. A session knows a file its own tools read or changed in the
// conversation it is in; what it learned some other way (a search, a shell command)
// names no file.
import path from 'path';
import type { FeedBlock } from '../feed/blocks';
import { toolFiles } from '../../shared/tool-files';
import type { FileKnower, FileWriter } from '../../shared/ipc/fs';

export interface RunningSession {
  readonly liveId: string;
  /** its card, and the name on it */
  readonly writer: FileWriter;
  /** the folder its conversation is in */
  readonly folder: string;
  /** a cleared conversation has none; a resumed one has the ones it was resumed with */
  readonly blocks: readonly FeedBlock[];
}

/** `real` and what `resolve` answers are `ReadScope`'s spelling. */
export function knowersOf(
  real: string,
  sessions: readonly RunningSession[],
  resolve: (file: string) => string | null
): FileKnower[] {
  const name = path.basename(real).toLowerCase();
  return sessions.flatMap((s) => {
    const tried = new Set<string>();
    const knows = s.blocks.some(
      ({ tool }) =>
        !tool?.failed &&
        toolFiles(tool).some((file) => {
          if (tried.has(file)) return false;
          tried.add(file);
          // the disk is asked only about a file that is called the same
          return path.basename(file).toLowerCase() === name && resolve(path.resolve(s.folder, file)) === real;
        })
    );
    if (!knows) return [];
    const inside = path.relative(resolve(s.folder) ?? s.folder, real);
    const outside = inside === '' || inside.startsWith('..') || path.isAbsolute(inside);
    const file = (outside ? real : inside).split(path.sep).join('/');
    return [{ liveId: s.liveId, card: s.writer.session, name: s.writer.name, file }];
  });
}
