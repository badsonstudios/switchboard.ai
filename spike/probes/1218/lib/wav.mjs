// Minimal WAV helpers for the issue 1218 probes. No dependencies.
import { readFileSync, writeFileSync } from 'node:fs';

/** Write mono float samples (-1..1) as 16-bit PCM WAV. */
export function writeWavFloat(path, samples, sampleRate) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), 44 + i * 2);
  }
  writeFileSync(path, buf);
}

/** Duration in seconds of a PCM WAV file, read from its header chunks. */
export function wavSeconds(path) {
  const b = readFileSync(path);
  let off = 12;
  let byteRate = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(off + 16);
    if (id === 'data') {
      // Some writers stream with a placeholder size; fall back to the bytes present.
      const dataBytes = size > 0 && size < 0xffffffff ? Math.min(size, b.length - off - 8) : b.length - off - 8;
      return byteRate ? dataBytes / byteRate : 0;
    }
    off += 8 + size + (size % 2);
  }
  return 0;
}
