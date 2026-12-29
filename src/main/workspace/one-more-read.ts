// One read at a time per key, and one more after it (issue 2376).
//
// A request that comes while a read is running cannot use that read's answer:
// it may have looked before the change the request is about. It does not need a
// read of its own beside it either. So all requests that come during a read
// share ONE read that starts when it has ended.
//
// There is no limit here: `read` has to END. Every call in it that can hang has a
// limit of its own. One for the whole of it would also count the time its git
// stands in line, and on a slow computer it would never be allowed to finish.
export class OneMoreRead<T> {
  private readonly reads = new Map<string, { now: Promise<unknown>; next?: Promise<T> }>();

  ask(key: string, read: () => Promise<T>): Promise<T> {
    const running = this.reads.get(key);
    if (running) return (running.next ??= running.now.then(() => this.start(key, read)));
    return this.start(key, read);
  }

  private start(key: string, read: () => Promise<T>): Promise<T> {
    const answer = read();
    const entry: { now: Promise<unknown>; next?: Promise<T> } = {
      // a read that fails is over like any other: the one after it still runs
      now: answer.then(
        () => undefined,
        () => undefined
      ),
    };
    this.reads.set(key, entry);
    void entry.now.then(() => {
      if (!entry.next) this.reads.delete(key);
    });
    return answer;
  }
}
