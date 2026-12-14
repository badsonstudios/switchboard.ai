// Peek on a "same failure again and again" Events row (#1668): go to the last
// failure in the session's conversation.
//
// Reuses the conversation view's own jump-to-block port (`prompt-port.ts`,
// the one the history window's prompt list uses), so the Feed itself is not
// touched. The caller has just selected the session, and its view mounts and
// loads a beat later, so the jump is tried a few times, as the project card's
// worker jump does. It gives up quietly: a block that has scrolled out of the
// loaded conversation cannot be gone to, and the session is open either way.
import { promptPortFor } from './prompt-port';

const TRIES = 12;
const EVERY_MS = 120;

/** Returns the function that cancels the wait. */
export function peekFailureSoon(
  liveSessionId: string,
  seq: number,
  stillWanted: () => boolean = () => true
): () => void {
  let left = TRIES;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const attempt = (): void => {
    timer = null;
    if (!stillWanted()) return;
    if (promptPortFor(liveSessionId)?.jump(seq)) return;
    left -= 1;
    if (left > 0) timer = setTimeout(attempt, EVERY_MS);
  };
  attempt();
  return () => {
    if (timer) clearTimeout(timer);
  };
}
