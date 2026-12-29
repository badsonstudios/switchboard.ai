// Issue 2343, for issue 2347. No turn, no Codex: what the app's own readers
// answer about a live session that has no conversation file, which is what a
// session on an ACP agent is. Run: node spike/probes/2343/run-no-transcript.mjs
import { renderContext, renderOutput } from '../../../src/main/bus/bus-tools';
import { SessionQueries } from '../../../src/main/sessions/queries';

const q = new SessionQueries({
  list: () => [
    { id: 's1', name: 'codex-work', folder: 'C:/scratch', providerId: 'codex', status: 'idle', exited: false } as never,
  ],
  transcriptFor: () => null,
  git: { diff: async () => ({ isRepo: false, text: '' }) } as never,
  aiNameFor: () => 'Codex',
});
const show = (label: string, v: unknown): void => console.log(`${label}:`, JSON.stringify(v));
const out = q.sessionOutput('codex-work', 20);
show('get_session_output', out);
if (out.ok) console.log('in words:', renderOutput(out.value));
for (const level of ['state', 'package', 'excerpt']) {
  const got = q.sessionContextFor('codex-work', level);
  show(`get_session_context ${level}`, got);
  if (got.ok) console.log('in words:', renderContext(got.value));
}
