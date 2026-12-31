import { describe, expect, it, vi } from 'vitest';
import type { AppServerAnswer } from './codex-app-server';
import { MODELS_TTL_MS, createCodexModelsReader, parseCodexModels } from './codex-models';

const model = (id: string, efforts: string[], more: object = {}) => ({
  id,
  model: id,
  hidden: false,
  supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort, description: '' })),
  ...more,
});

describe('the models of Codex, from `model/list` (issue 2344)', () => {
  it('reads the names and the effort levels, and leaves a hidden one out', () => {
    expect(parseCodexModels({ data: [model('big', ['low', 'high']), model('old', ['low'], { hidden: true }), model('plain', [])] })).toEqual([
      { value: 'big', efforts: ['low', 'high'] },
      { value: 'plain', efforts: [] },
    ]);
  });

  it('drops what it cannot read, and nothing readable is no list', () => {
    expect(parseCodexModels({ data: [null, 7, {}, { id: 3 }, { id: 'a', supportedReasoningEfforts: [null, {}, 'x', { reasoningEffort: 'low' }] }] })).toEqual([
      { value: 'a', efforts: ['low'] },
    ]);
    for (const bad of [{}, { data: 'x' }, { data: [] }]) expect(parseCodexModels(bad)).toBeUndefined();
  });

  it('several starts at once ask once, and the answer is kept for a minute', async () => {
    let now = 0;
    const ask = vi.fn((): Promise<AppServerAnswer> => Promise.resolve({ ok: true, result: { data: [model('big', ['low'])] } }));
    const read = createCodexModelsReader({ cliPath: () => 'codex', ask, now: () => now });
    await Promise.all([read(), read(), read()]);
    now = MODELS_TTL_MS - 1;
    expect(await read()).toHaveLength(1);
    expect(ask).toHaveBeenCalledTimes(1);
    now = MODELS_TTL_MS;
    await read();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('a failure is not kept: the user may just have signed in', async () => {
    const answers: AppServerAnswer[] = [{ ok: false, reason: 'no' }, { ok: true, result: { data: [model('big', [])] } }];
    const read = createCodexModelsReader({ cliPath: () => 'codex', ask: () => Promise.resolve(answers.shift()!), now: () => 0 });
    expect(await read()).toBeUndefined();
    expect(await read()).toEqual([{ value: 'big', efforts: [] }]);
    expect(await createCodexModelsReader({ cliPath: () => null })()).toBeUndefined();
  });
});
