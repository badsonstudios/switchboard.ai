import { spawn } from 'child_process';

/**
 * Keep a file open from another process, as a virus scanner or a running program
 * does. WINDOWS ONLY: elsewhere an open file can still be read, renamed and written
 * over. `share`: what others may do with it meanwhile. With `None` a read of it fails
 * with `EBUSY`; with `Read` it can be read, and not replaced (`EPERM`).
 * Answers what lets go of it.
 */
export async function holdFile(file: string, share: 'None' | 'Read'): Promise<() => Promise<void>> {
  const holder = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$f=[System.IO.File]::Open('${file.replace(/'/g, "''")}','Open','Read','${share}'); [Console]::Out.WriteLine('locked'); [Console]::In.ReadLine() | Out-Null; $f.Close()`,
    ],
    { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
  );
  const exited = new Promise<void>((resolve) => holder.once('exit', () => resolve()));
  // a release written to a holder that already died is not an uncaught EPIPE
  holder.stdin.on('error', () => undefined);
  await new Promise<void>((resolve, reject) => {
    holder.stdout.on('data', (d: Buffer) => {
      if (d.toString().includes('locked')) resolve();
    });
    void exited.then(() => reject(new Error('the lock holder exited before it held the file')));
  });
  return async () => {
    holder.stdin.end('\n');
    await exited;
  };
}
