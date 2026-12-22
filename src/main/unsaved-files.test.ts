// The closing question (E43 step 5): nothing closes over unsaved text unless
// it was saved, or the user said to lose it.
import { describe, it, expect, vi } from 'vitest';
import { handOver } from './update/hand-over';
import { holdClose, listed, UnsavedBox, UnsavedFiles } from './unsaved-files';

const SAVE = 0;
const DONT_SAVE = 1;
const CANCEL = 2;

/** one save on its way to the disk, until `land` */
function slowSave() {
  let landed = false;
  let land: () => void = () => undefined;
  const done = new Promise<void>((r) => {
    land = () => {
      landed = true;
      r();
    };
  });
  return { land, writes: { running: () => !landed, landed: () => done } };
}

function make(
  answer: number,
  over: { alive?: boolean; timeoutMs?: number; writes?: ReturnType<typeof slowSave>['writes'] } = {}
) {
  const boxes: UnsavedBox[] = [];
  const requests: number[] = [];
  const files = new UnsavedFiles({
    ask: (box) => {
      boxes.push(box);
      return boxes.length === 1 ? answer : 0;
    },
    requestSave: (id) => {
      requests.push(id);
      return over.alive ?? true;
    },
    log: { info: vi.fn(), warn: vi.fn() },
    timeoutMs: over.timeoutMs,
    writes: over.writes,
  });
  return { files, boxes, requests };
}

describe('UnsavedFiles', () => {
  it('asks nothing when everything is saved', async () => {
    const h = make(CANCEL);
    h.files.report([]);
    expect(h.files.any()).toBe(false);
    expect(await h.files.settle()).toBe(true);
    expect(h.boxes).toEqual([]);
  });

  it('names the files, and Escape means Cancel', async () => {
    const h = make(CANCEL);
    h.files.report(['/p/a.md', '/p/b.ts']);
    expect(await h.files.settle()).toBe(false);
    expect(h.boxes[0].buttons).toEqual(['Save', "Don't save", 'Cancel']);
    expect(h.boxes[0].cancelId).toBe(CANCEL);
    expect(h.boxes[0].detail).toContain('a.md');
    expect(h.boxes[0].detail).toContain('b.ts');
    expect(h.requests).toEqual([]);
    expect(h.files.any()).toBe(true);
  });

  it('Don’t save closes and saves nothing', async () => {
    const h = make(DONT_SAVE);
    h.files.report(['/p/a.md']);
    expect(await h.files.settle()).toBe(true);
    expect(h.requests).toEqual([]);
  });

  it('Save closes once the window says nothing is left', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md', '/p/b.ts']);
    const settled = h.files.settle();
    expect(h.requests).toEqual([1]);
    h.files.report([]);
    h.files.saved(1, []);
    expect(await settled).toBe(true);
    expect(h.boxes).toHaveLength(1);
  });

  it('a file that could not be saved keeps the app open, and is named', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md', '/p/b.ts']);
    const settled = h.files.settle();
    h.files.saved(1, ['/p/b.ts']);
    expect(await settled).toBe(false);
    expect(h.boxes[1].detail).toContain('b.ts');
    expect(h.boxes[1].detail).not.toContain('a.md');
  });

  it('no answer, and nobody to ask, both keep it open', async () => {
    for (const h of [make(SAVE, { timeoutMs: 5 }), make(SAVE, { alive: false })]) {
      h.files.report(['/p/a.md']);
      expect(await h.files.settle()).toBe(false);
    }
  });

  it('an answer to an older question is not an answer to this one', async () => {
    const h = make(SAVE, { timeoutMs: 20 });
    h.files.report(['/p/a.md']);
    const settled = h.files.settle();
    h.files.saved(99, []);
    expect(await settled).toBe(false);
  });

  it('closing twice while a save runs asks once', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const both = Promise.all([h.files.settle(), h.files.settle()]);
    h.files.report([]);
    h.files.saved(1, []);
    expect(await both).toEqual([true, true]);
    expect(h.boxes).toHaveLength(1);
  });

  it('a window lost while it was saving is not a save', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const settled = h.files.settle();
    h.files.windowLost();
    expect(await settled).toBe(false);
    expect(h.boxes[1].message).toContain('stopped working');
    expect(h.boxes[1].detail).toContain('a.md');
  });

  it('text typed while the rest was being saved is asked about too', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const settled = h.files.settle();
    h.files.report(['/p/b.md']);
    h.files.saved(1, []);
    await vi.waitFor(() => expect(h.requests).toEqual([1, 2]));
    expect(h.boxes[1].detail).toContain('b.md');
    h.files.report([]);
    h.files.saved(2, []);
    expect(await settled).toBe(true);
  });

  it('an answer that is not a list means nothing was saved', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const settled = h.files.settle();
    h.files.saved(1, undefined);
    expect(await settled).toBe(false);
  });

  it('a lost window has nothing left to save', async () => {
    const h = make(CANCEL);
    h.files.report(['/p/a.md']);
    h.files.windowLost();
    expect(await h.files.settle()).toBe(true);
  });

  it('ignores a report that is not a list of paths', () => {
    const h = make(CANCEL);
    h.files.report({ nope: 1 });
    expect(h.files.any()).toBe(false);
    h.files.report([1, '/p/a.md']);
    expect(h.files.any()).toBe(true);
  });
});

// The two ways out of the app, with the save held open. Neither may go on until
// it has landed, and neither may go on at all when it did not.
describe('nothing leaves before the saves have landed', () => {
  const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

  function leave(h: ReturnType<typeof make>) {
    const launch = vi.fn(() => true);
    const quit = vi.fn();
    const closeAgain = vi.fn<(agreed: boolean) => void>();
    return {
      launch,
      quit,
      closeAgain,
      update: () =>
        handOver('setup.exe', {
          confirmBusy: () => true,
          settleFiles: () => h.files.settle(),
          suppressed: () => false,
          flush: vi.fn(),
          launch,
          quit,
        }),
      close: () => holdClose(h.files, closeAgain),
    };
  }

  it('the installer is not started while a save is running, and is once it lands', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const out = leave(h);
    const done = out.update();
    await turn();
    expect(h.requests).toEqual([1]);
    expect(out.launch).not.toHaveBeenCalled();
    expect(out.quit).not.toHaveBeenCalled();
    h.files.report([]);
    h.files.saved(1, []);
    expect(await done).toBe('quit');
    expect(out.launch).toHaveBeenCalledOnce();
    expect(out.quit).toHaveBeenCalledOnce();
  });

  it('the window stays while a save is running, and closes once it lands', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const out = leave(h);
    expect(out.close()).toBe(true);
    await turn();
    expect(out.closeAgain).not.toHaveBeenCalled();
    h.files.report([]);
    h.files.saved(1, []);
    await vi.waitFor(() => expect(out.closeAgain).toHaveBeenCalledWith(true));
  });

  it.each([
    ['was refused', (h: ReturnType<typeof make>) => h.files.saved(1, ['/p/a.md'])],
    ['never answered', () => undefined],
    ['went with its window', (h: ReturnType<typeof make>) => h.files.windowLost()],
  ])('a save that %s stops both', async (_how, end) => {
    for (const way of ['update', 'close'] as const) {
      const h = make(SAVE, { timeoutMs: 30 });
      h.files.report(['/p/a.md']);
      const out = leave(h);
      const left = out[way]();
      end(h);
      if (way === 'update') expect(await left).toBe('declined');
      await vi.waitFor(() => expect(h.boxes).toHaveLength(2)); // it says so
      await turn();
      expect(out.launch).not.toHaveBeenCalled();
      expect(out.quit).not.toHaveBeenCalled();
      expect(out.closeAgain).not.toHaveBeenCalled();
    }
  });

  it('Don’t save still waits for a save that had already started', async () => {
    const save = slowSave();
    const h = make(DONT_SAVE, { writes: save.writes });
    h.files.report(['/p/a.md']);
    const out = leave(h);
    const done = out.update();
    await turn();
    expect(out.launch).not.toHaveBeenCalled();
    save.land();
    expect(await done).toBe('quit');
    expect(h.requests).toEqual([]);
  });

  it('a save whose tab is gone is waited for without a question', async () => {
    const save = slowSave();
    const h = make(CANCEL, { writes: save.writes });
    const out = leave(h);
    expect(out.close()).toBe(true);
    await turn();
    expect(out.closeAgain).not.toHaveBeenCalled();
    save.land();
    await vi.waitFor(() => expect(out.closeAgain).toHaveBeenCalledWith(true));
    expect(h.boxes).toEqual([]);
  });

  it('text typed between the answer and the close is asked about', async () => {
    const h = make(SAVE);
    h.files.report(['/p/a.md']);
    const out = leave(h);
    out.close();
    h.files.report([]);
    h.files.saved(1, []);
    await Promise.resolve();
    await h.files.settle();
    h.files.report(['/p/b.md']);
    await vi.waitFor(() => expect(out.closeAgain).toHaveBeenCalled());
    expect(out.closeAgain).toHaveBeenCalledWith(false);
  });

  it('nothing to save and nothing running: neither waits', async () => {
    const h = make(CANCEL);
    const out = leave(h);
    expect(out.close()).toBe(false);
    expect(await out.update()).toBe('quit');
  });
});

it('a long list is cut with a count', () => {
  const many = Array.from({ length: 14 }, (_, i) => `/p/f${i}.txt`);
  const lines = listed(many).split('\n');
  expect(lines).toHaveLength(11);
  expect(lines[10]).toBe('and 4 more');
});
