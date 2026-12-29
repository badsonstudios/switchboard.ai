// No model turn, for issue 2343: does `systemPrompt` on session/new reach Codex?
// `node probe-d-system-prompt.mjs`
import { Adapter, SANDBOX } from './lib.mjs';

const MARK = 'PROBE-2155-INSTRUCTION';
const systemPrompt = { mode: 'append', content: [{ type: 'text', text: MARK }] };
await Promise.all(
  ['old', 'new'].map(async (which) => {
    const a = new Adapter(which, 'system-prompt');
    try {
      await a.init();
      await a.ask('session/new', { cwd: SANDBOX, mcpServers: [], systemPrompt });
      const start = a.appServer().split(String.fromCharCode(10)).find((l) => l.includes('"method":"thread/start"')) ?? '';
      console.log(`[${which}] thread/start developerInstructions: ${/"developerInstructions":"([^"]*)"/.exec(start)?.[1] ?? 'NOT SENT'}`);
      const bad = await a
        .ask('session/new', { cwd: SANDBOX, mcpServers: [], systemPrompt: { mode: 'replace', content: systemPrompt.content } })
        .then(() => 'accepted', (e) => `${e.message} ${JSON.stringify(e.rpc?.data ?? '')}`);
      console.log(`[${which}] mode "replace": ${bad}`);
    } finally {
      await a.close();
    }
  })
);
