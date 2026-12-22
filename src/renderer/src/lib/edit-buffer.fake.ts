// A stand-in for Monaco's text model, for tests that cannot load Monaco: lines,
// an undo stack, and Monaco's version rule (undoing to a text brings its version
// id back). `e2e/edit-files.spec.ts` drives the real one.
import type { BufferModel } from './edit-buffer';
import type { TextChange } from './line-breaks';

type Listener = (e: { changes: TextChange[]; isEolChange: boolean }) => void;
interface Step {
  before: string[];
  after: string[];
  from: number;
  to: number;
  /** as Monaco reports it, and its inverse */
  change: TextChange;
  inverse: TextChange;
  isEolChange: boolean;
}

export class FakeModel implements BufferModel {
  private lines: string[];
  private version = 1;
  private lastVersion = 1;
  private done: Step[] = [];
  private undone: Step[] = [];
  private listeners = new Set<Listener>();
  private eol: number;
  disposed = false;

  constructor(text: string) {
    this.lines = text.split(/\r\n|\n|\r/);
    this.eol = (text.match(/\r\n/g) ?? []).length * 2 > (text.match(/\n/g) ?? []).length ? 1 : 0;
  }
  getLinesContent(): string[] {
    return [...this.lines];
  }
  getAlternativeVersionId(): number {
    return this.version;
  }
  /** Replace a range, 1-based, as typing does. */
  edit(startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number, text: string): void {
    const before = this.lines;
    const head = before[startLineNumber - 1].slice(0, startColumn - 1);
    const tail = before[endLineNumber - 1].slice(endColumn - 1);
    const middle = (head + text + tail).split('\n');
    const removed = before
      .slice(startLineNumber - 1, endLineNumber)
      .map((l, i, all) => l.slice(i === 0 ? startColumn - 1 : 0, i === all.length - 1 ? endColumn - 1 : undefined))
      .join('\n');
    const after = [...before.slice(0, startLineNumber - 1), ...middle, ...before.slice(endLineNumber)];
    this.push({
      before,
      after,
      change: { range: { startLineNumber, endLineNumber }, text },
      inverse: {
        range: { startLineNumber, endLineNumber: startLineNumber + text.split('\n').length - 1 },
        text: removed,
      },
      isEolChange: false,
    });
  }
  pushEOL(eol: number): void {
    if (eol === this.eol) return; // Monaco does nothing either
    this.eol = eol;
    const change = { range: { startLineNumber: 1, endLineNumber: this.lines.length }, text: this.lines.join('\n') };
    this.push({ before: this.lines, after: this.lines, change, inverse: change, isEolChange: true });
  }
  private push(step: Omit<Step, 'from' | 'to'>): void {
    const from = this.version;
    this.version = ++this.lastVersion;
    this.lines = step.after;
    this.done.push({ ...step, from, to: this.version });
    this.undone = [];
    this.tell(step.change, step.isEolChange);
  }
  undo(): void {
    const step = this.done.pop();
    if (!step) return;
    this.undone.push(step);
    this.lines = step.before;
    this.version = step.from;
    this.tell(step.inverse, step.isEolChange);
  }
  redo(): void {
    const step = this.undone.pop();
    if (!step) return;
    this.done.push(step);
    this.lines = step.after;
    this.version = step.to;
    this.tell(step.change, step.isEolChange);
  }
  pushEditOperations(
    _before: null,
    edits: Array<{
      range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number };
      text: string;
    }>
  ): null {
    for (const { range, text } of edits) {
      const plain = text.split(/\r\n|\n|\r/).join('\n');
      this.edit(range.startLineNumber, range.startColumn, range.endLineNumber, range.endColumn, plain);
    }
    return null;
  }
  pushStackElement(): void {
    // every edit is a step of its own here
  }
  setValue(text: string): void {
    const change = { range: { startLineNumber: 1, endLineNumber: this.lines.length }, text };
    this.lines = text.split(/\r\n|\n|\r/);
    this.done = [];
    this.undone = [];
    this.version = ++this.lastVersion;
    this.tell(change, false);
  }
  onDidChangeContent(cb: Listener): { dispose(): void } {
    this.listeners.add(cb);
    return { dispose: () => void this.listeners.delete(cb) };
  }
  private tell(change: TextChange, isEolChange: boolean): void {
    for (const cb of [...this.listeners]) cb({ changes: [change], isEolChange });
  }
  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}
