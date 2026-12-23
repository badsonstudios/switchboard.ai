// The first line of a job's final report (issue 2147): a finished job is
// announced by the PM session's ordinary "done" notice, and this is what that
// notice says instead of the usual words.
import { clipCodeUnits } from '../../shared/clip-text';
import type { FeedBlock } from '../feed/blocks';

const LINE_MAX = 200;

/** The first line with words in it of the last thing the session wrote, without its Markdown; undefined for none. */
export function reportLine(blocks: readonly Pick<FeedBlock, 'kind' | 'text'>[]): string | undefined {
  const last = blocks.findLast((b) => b.kind === 'assistant' && !!b.text?.trim());
  for (const raw of last?.text?.split('\n') ?? []) {
    const line = raw
      .replace(/^[\s#>*+-]+/, '')
      .replace(/\*\*|__|`/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (line === '') continue;
    const short = clipCodeUnits(line, LINE_MAX);
    return short === line ? line : `${short.trimEnd()}...`;
  }
  return undefined;
}
