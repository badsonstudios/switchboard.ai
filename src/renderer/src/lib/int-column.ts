/**
 * A list of whole numbers that grows: one column of a file's index (issue 2089).
 *
 * `room` is how many are expected at most. Growing copies, every column of an
 * index grows at the same moment, and that is a pause; memory that is asked for
 * and not touched costs next to nothing.
 */
export class IntColumn {
  data: Int32Array;
  length = 0;

  constructor(room: number) {
    this.data = new Int32Array(Math.max(16, room));
  }

  push(value: number): void {
    if (this.length === this.data.length) {
      const wider = new Int32Array(this.length * 2);
      wider.set(this.data);
      this.data = wider;
    }
    this.data[this.length] = value;
    this.length += 1;
  }

  /** What is in it, without the room that was not needed when that is most of it. */
  done(): Int32Array {
    return this.length * 2 < this.data.length ? this.data.slice(0, this.length) : this.data.subarray(0, this.length);
  }
}
